import { Lock } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { supabase, errMsg } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { can, WO_STATUS, NEEDS_SPK, EST_STATUS, WO_STAGE, WO_STAGES, SHOWS_STAGE } from '../lib/roles'
import { num, rupiah, tanggal, tanggalJam, today, toLocalInput, fromLocalInput } from '../lib/format'
import { WO_SELECT } from '../lib/wo'
import { PageHead, Loading, ErrorBox, Field, Modal, NumberInput, SpkBadge, StatusBadge, useToast, confirmDialog } from '../components/ui'
import { InsuranceFields, insuranceFrom, resolveInsurance } from '../components/VehicleForm'
import { JasaModal, JASA_SELECT, deleteJasa } from '../components/JasaModals'
import { StockOutModal, StockOutEditModal, CategoryTag, cancelStockOut } from '../components/StockModals'
import { NotaLink, hasNota } from '../components/NotaLink'
import { PayBadge } from '../lib/finance'

const FLOW = ['antri', 'dikerjakan', 'menunggu_sparepart', 'selesai', 'diambil']

export default function WorkOrderDetail() {
  const { id } = useParams()
  const { role, branch } = useAuth()
  const toast = useToast()
  const [w, setW] = useState(null)
  const [error, setError] = useState('')
  const [spkOpen, setSpkOpen] = useState(false)
  const [notesOpen, setNotesOpen] = useState(false)
  const [datesOpen, setDatesOpen] = useState(false) // true = ubah tanggal, 'diambil' = tandai diambil + tanggal keluar
  const [arriveOpen, setArriveOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [related, setRelated] = useState({ parent: null, children: [] })
  const [invoices, setInvoices] = useState([])
  const nav = useNavigate()

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('work_orders')
      .select(`${WO_SELECT}, work_order_items(*), estimates!estimates_work_order_id_fkey(id, number, revision, status, total, is_latest, is_additional, notes, created_at)`)
      .eq('id', id).single()
    if (error) return setError(errMsg(error))
    setW(data)
    const [p, c] = await Promise.all([
      data.parent_work_order_id
        ? supabase.from('work_orders').select('id, number, status, has_spk').eq('id', data.parent_work_order_id).maybeSingle()
        : Promise.resolve({ data: null }),
      supabase.from('work_orders').select('id, number, status, has_spk, spk_number, complaint').eq('parent_work_order_id', data.id).order('entered_at'),
    ])
    setRelated({ parent: p.data, children: c.data || [] })
    const [iw, ow] = await Promise.all([
      supabase.from('invoice_work_orders').select('invoice:invoices(id, number, status, kind, external_billing, total, pay_status, due_date)').eq('work_order_id', data.id),
      supabase.from('invoices').select('id, number, status, kind, external_billing, total, pay_status, due_date').eq('work_order_id', data.id).eq('kind', 'own_risk'),
    ])
    const all = [...(iw.data || []).map((x) => x.invoice).filter(Boolean), ...(ow.data || [])]
    setInvoices(all.filter((x, i) => all.findIndex((y) => y.id === x.id) === i))
  }, [id])
  useEffect(() => { load() }, [load])

  if (!w) return error ? <ErrorBox error={error} /> : <Loading />

  const editWo = can(role, 'editWorkOrders')
  const seePrice = can(role, 'viewSellPrice') // Gudang melihat isi pekerjaan tanpa harga
  const editSpk = can(role, 'editSpk')
  const items = (w.work_order_items || []).sort((a, b) => a.sort_order - b.sort_order)
  const ests = (w.estimates || []).filter((e) => e.is_latest)
    .sort((a, b) => Number(a.is_additional) - Number(b.is_additional) || a.created_at.localeCompare(b.created_at))
  // Kelompokkan baris work order per estimasi asal (utama, tambahan 1, tambahan 2, ...)
  const groups = groupItems(items, ests)
  const closed = w.status === 'diambil' || w.status === 'batal'
  const activeInv = invoices.filter((x) => x.status !== 'batal')
  const invoiced = activeInv.some((x) => x.status === 'terbit' && x.kind !== 'own_risk')

  async function makeInvoice() {
    setBusy(true); setError('')
    // Ikutkan work order lain kendaraan ini yang juga siap ditagih (mis. pengerjaan tambahan) dengan penagihan yang sama
    // Hanya work order induk dan unit tambahannya. Work order lain di nopol ini (mis. kunjungan lama)
    // tidak ikut otomatis, tapi tetap bisa dipilih di draf invoice.
    const { data: bill } = await supabase.rpc('billable_work_orders', { p_vehicle: w.vehicle_id })
    const others = (bill || []).filter((b) => b.work_order_id !== w.id && (b.insurer_id || null) === (w.insurer_id || null))
    let ids = [w.id]
    if (others.length) {
      const root = w.parent_work_order_id || w.id
      const { data: fam } = await supabase.from('work_orders').select('id, parent_work_order_id').in('id', others.map((b) => b.work_order_id))
      ids = ids.concat((fam || []).filter((x) => x.id === root || x.parent_work_order_id === root).map((x) => x.id))
    }
    const { data, error } = await supabase.rpc('create_invoice_draft', { p_work_orders: ids })
    setBusy(false)
    if (error) return setError(errMsg(error))
    toast(ids.length > 1 ? `Draf invoice dibuat (${ids.length} SPK digabung)` : 'Draf invoice dibuat')
    nav('/invoice/' + data)
  }

  async function setStatus(status) {
    if (w.awaiting_unit && !['antri', 'batal'].includes(status)) {
      setError('Unit belum masuk bengkel. Tekan "Unit sudah datang" dulu.')
      if (editWo) setArriveOpen(true)
      return
    }
    if (NEEDS_SPK.includes(status) && !w.has_spk) {
      setError('Kendaraan belum SPK. Isi No. SPK dulu sebelum mulai dikerjakan.')
      if (editSpk) setSpkOpen(true)
      return
    }
    if (status === 'batal' && !(await confirmDialog('Batalkan work order ini?', { title: 'Batalkan work order', ok: 'Batalkan work order', cancel: 'Kembali', danger: true }))) return
    // Diambil: tanggal & jam keluar bisa diatur (default sekarang)
    if (status === 'diambil') { setError(''); setDatesOpen('diambil'); return }
    setBusy(true); setError('')
    const { error } = await supabase.from('work_orders').update({ status }).eq('id', w.id)
    setBusy(false)
    if (error) return setError(errMsg(error))
    toast('Status: ' + WO_STATUS[status])
    load()
  }

  // Tahapan di dalam Dikerjakan. Saat Menunggu Sparepart tahap tetap bisa dicatat (status tidak berubah).
  async function setStage(stage) {
    setBusy(true); setError('')
    const { error } = await supabase.from('work_orders').update({ work_stage: stage }).eq('id', w.id)
    setBusy(false)
    if (error) return setError(errMsg(error))
    toast('Tahap: ' + WO_STAGE[stage])
    load()
  }

  // Batalkan tanda "sudah datang" (mis. salah tekan): hanya selama masih Antri
  async function markNotArrived() {
    if (!(await confirmDialog('Tandai unit ini belum masuk bengkel? Unit pindah ke kolom "Menunggu Unit" di papan antrian.', { title: 'Unit belum datang', ok: 'Tandai belum datang' }))) return
    setBusy(true); setError('')
    const { error } = await supabase.from('work_orders').update({ awaiting_unit: true }).eq('id', w.id)
    setBusy(false)
    if (error) return setError(errMsg(error))
    toast('Ditandai: unit belum datang')
    load()
  }

  async function openSpkFile() {
    const { data, error } = await supabase.storage.from('spk').createSignedUrl(w.spk_file_path, 300)
    if (error) return setError(errMsg(error))
    window.open(data.signedUrl, '_blank', 'noopener')
  }

  const seeCostNote = can(role, 'viewReports') && w.status !== 'batal'

  const subtotalAll = items.reduce((s, i) => s + Number(i.line_total), 0)
  const total = Math.max(subtotalAll - Number(w.discount_total || 0), 0)

  return (
    <div>
      <PageHead title={<><span className="plate plate-lg">{w.vehicle?.plate_number}</span> <SpkBadge hasSpk={w.has_spk} />{w.awaiting_unit && <span className="badge badge-out">Unit belum masuk</span>}{w.is_additional && <span className="badge badge-extra">Pengerjaan tambahan</span>}</>}
        sub={`${w.number} · ${[w.vehicle?.brand, w.vehicle?.model, w.vehicle?.color].filter(Boolean).join(' ')}`}>
        <StatusBadge status={w.status} labels={WO_STATUS} />
      </PageHead>
      <ErrorBox error={error} />
      {w.awaiting_unit && w.status !== 'batal' && (
        <div className="alert alert-out row gap wrap">
          <span className="grow">Unit <b>belum masuk bengkel</b>{w.has_spk ? ' (SPK sudah ada)' : ''}. Pengerjaan baru bisa dimulai setelah unit datang{w.has_spk ? '' : ' dan No. SPK diisi'}.</span>
          {editWo && <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => setArriveOpen(true)}>Unit sudah datang</button>}
        </div>
      )}
      {w.is_additional && (
        <div className="alert alert-extra">
          Unit <b>pengerjaan tambahan</b>{related.parent && <> dari work order <Link to={`/work-order/${related.parent.id}`}>{related.parent.number}</Link></>}. No. SPK unit ini terpisah dari work order asal.
        </div>
      )}
      {related.children.length > 0 && (
        <div className="alert alert-extra">
          Kendaraan ini punya {related.children.length} unit pengerjaan tambahan:{' '}
          {related.children.map((c, i) => (
            <span key={c.id}>{i > 0 && ', '}<Link to={`/work-order/${c.id}`}>{c.number}</Link> ({c.has_spk ? 'SPK ' + c.spk_number : 'Belum SPK'} · {WO_STATUS[c.status]})</span>
          ))}
        </div>
      )}

      {/* STATUS */}
      <div className="card">
        <h3 className="section-title">Status pengerjaan</h3>
        <div className="stepper">
          {FLOW.map((s) => {
            const noUnit = w.awaiting_unit && s !== 'antri'
            const locked = noUnit || (NEEDS_SPK.includes(s) && !w.has_spk)
            return (
              <button key={s} className={'step' + (w.status === s ? ' current' : '') + (locked ? ' locked' : '')}
                disabled={!editWo || busy || w.status === s || w.status === 'batal'} onClick={() => setStatus(s)}
                title={noUnit ? 'Unit belum datang' : locked ? 'Isi No. SPK dulu' : ''}>
                {locked && <Lock size={14} strokeWidth={1.75} aria-hidden />}{WO_STATUS[s]}
              </button>
            )
          })}
        </div>
        {SHOWS_STAGE.includes(w.status) && (
          <div className="stage-sub">
            <h4>Tahap pengerjaan{w.status === 'menunggu_sparepart' && <span className="muted"> (berhenti, menunggu sparepart)</span>}</h4>
            <div className="stepper stage-steps">
              {WO_STAGES.map((st, i) => {
                const cur = WO_STAGES.indexOf(w.work_stage)
                return (
                  <button key={st} className={'step' + (i === cur ? ' current' : i < cur ? ' done' : '')}
                    disabled={!editWo || busy || i === cur} onClick={() => setStage(st)}>
                    <span className="no">{i + 1}</span>{WO_STAGE[st]}
                  </button>
                )
              })}
              <button className="step" disabled={!editWo || busy} onClick={() => setStatus('selesai')}
                title="Ubah status jadi Selesai">
                <span className="no">{WO_STAGES.length + 1}</span>Selesai/Siap Diambil
              </button>
            </div>
            {w.work_stage_at && <p className="small muted">Tahap {WO_STAGE[w.work_stage]} dimulai {tanggalJam(w.work_stage_at)}.</p>}
          </div>
        )}
        {!w.has_spk && <p className="small warn-text">Kendaraan belum SPK: boleh antri, tetapi belum bisa dikerjakan sampai No. SPK diisi.</p>}
        {w.progress_at && <p className="small muted">Progress terakhir diubah {tanggalJam(w.progress_at)}.</p>}
        {editWo && !w.awaiting_unit && w.status === 'antri' && <button className="btn btn-link" disabled={busy} onClick={markNotArrived}>Unit ternyata belum datang?</button>}
        {w.status === 'batal' && <p className="small muted">Work order ini dibatalkan.</p>}
        {editWo && !closed && <button className="btn btn-link danger" onClick={() => setStatus('batal')}>Batalkan work order</button>}
      </div>

      <div className="grid-2 cols-cards">
        {/* SPK */}
        <div className={'card spk-card ' + (w.has_spk ? 'is-spk' : 'no-spk')}>
          <div className="section-head tight">
            <h3 className="section-title">SPK</h3>
            {editSpk && w.status !== 'batal' && <button className="btn btn-sm" onClick={() => setSpkOpen(true)}>{w.has_spk ? 'Ubah' : 'Isi No. SPK'}</button>}
          </div>
          {w.has_spk ? (
            <dl className="dl">
              <dt>No. SPK</dt><dd><b>{w.spk_number}</b></dd>
              <dt>Tanggal</dt><dd>{tanggal(w.spk_date)}</dd>
              <dt>Pemberi</dt><dd>{w.spk_issuer === 'asuransi' ? 'Asuransi' : 'Pelanggan'}{w.spk_issuer_name ? ' · ' + w.spk_issuer_name : ''}</dd>
              {w.claim_number && <><dt>No. Klaim</dt><dd>{w.claim_number}</dd></>}
              {w.spk_file_path && <><dt>File</dt><dd><button className="btn btn-link" onClick={openSpkFile}>Lihat file SPK</button></dd></>}
            </dl>
          ) : <p className="muted">Belum ada SPK.</p>}
        </div>

        {/* INFO */}
        <div className="card">
          <div className="section-head tight">
            <h3 className="section-title">Data kendaraan masuk</h3>
            {editWo && <button className="btn btn-sm" onClick={() => setNotesOpen(true)}>Ubah</button>}
          </div>
          <dl className="dl">
            <dt>Pelanggan</dt><dd>{w.customer?.name || '–'} {w.customer?.phone && <span className="muted">· {w.customer.phone}</span>}</dd>
            <dt>Asuransi</dt><dd>{w.insurer?.name || 'Tidak (bayar sendiri)'}</dd>
            {w.insurer && <><dt>Tertanggung</dt><dd>{w.insured_name || '–'}</dd></>}
            <dt>KM masuk</dt><dd>{w.km_in ? num(w.km_in) : '–'}</dd>
            <dt>No. PO</dt><dd>{w.po_number || '–'}</dd>
            <dt>Keluhan</dt><dd className="pre">{w.complaint || '–'}</dd>
            <dt>Catatan kerja</dt><dd className="pre">{w.work_notes || '–'}</dd>
          </dl>
          <Link className="small" to={`/kendaraan/${w.vehicle?.id}`}>Riwayat kendaraan →</Link>
        </div>
      </div>

      {(activeInv.length > 0 || (['selesai', 'diambil'].includes(w.status) && can(role, 'editInvoices'))) && (
        <div className="card">
          <div className="section-head tight">
            <h3 className="section-title">Invoice</h3>
            {!activeInv.some((x) => x.kind !== 'own_risk') && ['selesai', 'diambil'].includes(w.status) && can(role, 'editInvoices') &&
              <button className="btn btn-primary btn-sm" disabled={busy} onClick={makeInvoice}>Buat invoice</button>}
          </div>
          {!activeInv.length ? <p className="muted">Belum ditagih.</p> : (
            <div className="list">
              {activeInv.map((x) => (
                <Link key={x.id} to={'/invoice/' + x.id} className="list-row">
                  <div className="grow">
                    <strong>{x.number || (x.status === 'draf' ? 'Draf invoice' : 'Tagihan lewat sistem asuransi')}</strong>
                    <span className="muted small"> · {x.kind === 'own_risk' ? 'Own risk' : x.kind === 'asuransi' ? 'Tagihan asuransi' : 'Invoice'}</span>
                  </div>
                  <span className="nowrap">{rupiah(x.total)}</span>
                  {x.status === 'draf' ? <span className="badge badge-st-draf">Draf</span> : <PayBadge doc={x} />}
                </Link>
              ))}
            </div>
          )}
          {invoiced && <p className="small muted">Work order ini sudah masuk invoice terbit, jadi pekerjaannya terkunci. Pekerjaan yang masih kurang cukup dibuat lewat <b>+ Pengerjaan tambahan</b> dan ditagih di invoice baru, tanpa membatalkan invoice ini.</p>}
        </div>
      )}

      <div className="card">
        <div className="section-head tight">
          <h3 className="section-title">Estimasi & pekerjaan</h3>
          <div className="row gap wrap">
          {/* Pengerjaan tambahan tetap bisa setelah Selesai / Diambil / diinvoice: jadi unit work order baru, invoice lama tidak berubah */}
          {can(role, 'editEstimates') && w.status !== 'batal' && ests.length > 0 &&
            <Link className="btn btn-sm" to={`/estimasi/baru?parent=${w.is_additional && w.parent_work_order_id ? w.parent_work_order_id : w.id}`}>+ Pengerjaan tambahan (unit baru)</Link>}
          {can(role, 'editEstimates') && !closed && w.status !== 'selesai' && !ests.length &&
            <Link className="btn btn-sm" to={`/estimasi/baru?wo=${w.id}`}>+ Buat estimasi</Link>}
          </div>
        </div>
        <p className="small muted">Harga jual di estimasi dipakai untuk tagihan (invoice) dan omzet. Modalnya dari harga beli <b>Barang dari gudang</b> di bawah.
          {seeCostNote && <> Sparepart atau jasa yang batal dihapus lewat <b>revisi estimasi</b>, supaya tagihan dan omzet ikut berubah. Biaya jasa (modal) diisi di <b>Biaya jasa</b> di bawah.</>}</p>
        {!groups.length ? <p className="muted">Belum ada estimasi untuk work order ini.</p> : groups.map((g) => (
          <div key={g.key} className="wo-group">
            <div className="wo-group-head">
              <div className="grow">
                <strong>{g.label}</strong>{' '}
                {g.est && <Link className="small" to={`/estimasi/${g.est.id}`}>{g.est.number}{g.est.revision > 0 && ` · Rev ${g.est.revision}`}</Link>}
              </div>
              {g.est && <StatusBadge status={g.est.status} labels={EST_STATUS} />}
            </div>
            {g.est?.is_additional && g.est.notes && <div className="wo-group-note"><b>Catatan pengerjaan tambahan:</b> {g.est.notes}</div>}
            {g.est && g.est.status === 'draf' && <p className="small warn-text">Estimasi ini masih draf, belum dimasukkan ke work order.</p>}
            {g.items.length > 0 && (
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>Keterangan</th><th className="r">Qty</th>{seePrice && <><th className="r">Harga</th><th className="r">Disc</th><th className="r">Jumlah</th></>}</tr></thead>
                  <tbody>
                    {g.items.map((i) => (
                      <tr key={i.id}>
                        <td><span className={'tag tag-' + i.item_type}>{i.item_type === 'sparepart' ? 'Part' : 'Jasa'}</span> {i.description}</td>
                        <td className="r">{num(i.qty)} {i.unit || ''}</td>
                        {seePrice && <>
                          <td className="r">{rupiah(i.unit_price)}</td>
                          <td className="r">{Number(i.discount_percent) ? num(i.discount_percent) + '%' : '–'}</td><td className="r">{rupiah(i.line_total)}</td>
                        </>}
                      </tr>
                    ))}
                    {seePrice && <tr className="sub"><td colSpan={4} className="r">Subtotal</td><td className="r"><b>{rupiah(g.items.reduce((s, i) => s + Number(i.line_total), 0))}</b></td></tr>}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ))}
        {items.length > 0 && seePrice && (
          <div className="totals">
            {Number(w.discount_total) > 0 && <div><span>Subtotal</span><span>{rupiah(subtotalAll)}</span></div>}
            {Number(w.discount_total) > 0 && <div><span>Diskon estimasi</span><span>− {rupiah(w.discount_total)}</span></div>}
            <div className="grand"><span>Total estimasi</span><span>{rupiah(total)}</span></div>
            <span className="muted small r">dasar tagihan · belum termasuk PPN</span>
          </div>
        )}
      </div>

      <WoJasa w={w} />
      <WoStock w={w} />

      <div className="card">
        <div className="section-head tight">
          <h3 className="section-title">Waktu</h3>
          {editWo && w.status !== 'batal' && <button className="btn btn-sm" onClick={() => setDatesOpen(true)}>Ubah tanggal</button>}
        </div>
        <dl className="dl">
          <dt>Masuk</dt><dd>{w.awaiting_unit ? <span className="muted">Belum masuk (dicatat {tanggalJam(w.entered_at)})</span> : tanggalJam(w.entered_at)}</dd>
          <dt>Mulai dikerjakan</dt><dd>{tanggalJam(w.started_at)}</dd>
          <dt>Selesai</dt><dd>{tanggalJam(w.finished_at)}</dd>
          <dt>Keluar (diambil)</dt><dd>{tanggalJam(w.picked_up_at)}</dd>
        </dl>
      </div>

      {arriveOpen && <ArriveModal w={w} onClose={() => setArriveOpen(false)} onSaved={() => { setArriveOpen(false); setError(''); toast('Unit sudah masuk, masuk antrian'); load() }} />}
      {spkOpen && <SpkModal w={w} onClose={() => setSpkOpen(false)} onSaved={() => { setSpkOpen(false); setError(''); toast('SPK disimpan'); load() }} />}
      {notesOpen && <NotesModal w={w} invoiced={invoiced} onClose={() => setNotesOpen(false)} onSaved={() => { setNotesOpen(false); load() }} />}
      {datesOpen && <DatesModal w={w} invoiced={invoiced} toStatus={datesOpen === true ? null : datesOpen} onClose={() => setDatesOpen(false)}
        onSaved={() => { toast(datesOpen === true ? 'Tanggal disimpan' : 'Status: ' + WO_STATUS[datesOpen]); setDatesOpen(false); load() }} />}
    </div>
  )
}

// Unit yang dicatat lebih dulu (mis. SPK sudah terbit) akhirnya datang: catat tanggal & jam masuknya.
function ArriveModal({ w, onClose, onSaved }) {
  const [at, setAt] = useState(() => toLocalInput(new Date()))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function save(e) {
    e.preventDefault()
    setBusy(true); setError('')
    const { error } = await supabase.from('work_orders').update({ awaiting_unit: false, entered_at: fromLocalInput(at) || new Date().toISOString() }).eq('id', w.id)
    setBusy(false)
    if (error) return setError(errMsg(error))
    onSaved()
  }
  return (
    <Modal title="Unit sudah datang" onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Batal</button><button className="btn btn-primary" form="arrive-form" disabled={busy}>{busy ? 'Menyimpan…' : 'Simpan, masuk antrian'}</button></>}>
      <form id="arrive-form" onSubmit={save}>
        <ErrorBox error={error} />
        <p className="muted small">Kendaraan {w.vehicle?.plate_number} masuk bengkel dan pindah ke kolom Antri. Tanggal & jam terisi waktu sekarang, ubah bila perlu.</p>
        <Field label="Tanggal & jam masuk" required>
          <input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} required />
        </Field>
      </form>
    </Modal>
  )
}

// Tanggal masuk / mulai / selesai / keluar bisa diatur manual (mis. input susulan).
// Tanggal selesai menentukan periode omzet di laporan.
// toStatus = 'diambil': sekaligus menandai kendaraan diambil dengan tanggal keluar yang dipilih.
function DatesModal({ w, toStatus, invoiced, onClose, onSaved }) {
  const status = toStatus || w.status
  const now = toLocalInput(new Date())
  const [f, setF] = useState({
    entered_at: toLocalInput(w.entered_at), started_at: toLocalInput(w.started_at),
    finished_at: toLocalInput(w.finished_at) || (toStatus ? now : ''),
    picked_up_at: toLocalInput(w.picked_up_at) || (toStatus === 'diambil' ? now : ''),
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const done = ['selesai', 'diambil'].includes(status)
  const fields = [
    ['entered_at', 'Tanggal & jam masuk', !toStatus],
    ['started_at', 'Mulai dikerjakan', !toStatus && (!!w.started_at || ['dikerjakan', 'menunggu_sparepart', 'selesai', 'diambil'].includes(status))],
    ['finished_at', 'Tanggal & jam selesai', done],
    ['picked_up_at', 'Tanggal & jam keluar (diambil)', status === 'diambil'],
  ].filter((x) => x[2])

  async function save(e) {
    e.preventDefault()
    const order = fields.map(([k, l]) => [l, f[k]]).filter(([, v]) => v)
    for (let i = 1; i < order.length; i++) {
      if (order[i][1] < order[i - 1][1]) return setError(`${order[i][0]} tidak boleh sebelum ${order[i - 1][0].toLowerCase()}.`)
    }
    if (toStatus && f.finished_at && f.finished_at < toLocalInput(w.entered_at)) return setError('Tanggal & jam selesai tidak boleh sebelum tanggal masuk.')
    setBusy(true); setError('')
    const patch = toStatus ? { status: toStatus } : {}
    // Hanya tanggal yang diubah yang dikirim (tanggal selesai terkunci setelah invoice terbit)
    for (const [k] of fields) if (f[k] !== toLocalInput(w[k])) patch[k] = fromLocalInput(f[k])
    if (!Object.keys(patch).length) { setBusy(false); return onSaved() }
    const { error } = await supabase.from('work_orders').update(patch).eq('id', w.id)
    setBusy(false)
    if (error) return setError(errMsg(error))
    onSaved()
  }
  return (
    <Modal title={toStatus ? 'Tandai ' + WO_STATUS[toStatus] : 'Ubah tanggal work order'} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Batal</button><button className="btn btn-primary" form="dates-form" disabled={busy}>{busy ? 'Menyimpan…' : toStatus ? 'Simpan & tandai ' + WO_STATUS[toStatus] : 'Simpan'}</button></>}>
      <form id="dates-form" onSubmit={save}>
        <ErrorBox error={error} />
        {toStatus === 'diambil' && <p className="muted small">Kendaraan {w.vehicle?.plate_number} keluar dari bengkel. Tanggal & jam terisi waktu sekarang, ubah bila perlu.</p>}
        {fields.map(([k, label]) => (
          <Field key={k} label={label} required={k === 'entered_at' || (k === 'finished_at' && done) || (k === 'picked_up_at' && status === 'diambil')}
            hint={k === 'finished_at' ? (invoiced && w.finished_at ? 'Terkunci karena sudah masuk invoice terbit.' : 'Menentukan bulan omzet kendaraan ini di laporan.') : null}>
            <input type="datetime-local" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} disabled={k === 'finished_at' && invoiced && Boolean(w.finished_at)}
              required={k === 'entered_at' || (k === 'finished_at' && done) || (k === 'picked_up_at' && status === 'diambil')} />
          </Field>
        ))}
      </form>
    </Modal>
  )
}

function SpkModal({ w, onClose, onSaved }) {
  const [f, setF] = useState({
    number: w.spk_number || '',
    date: w.spk_date || today(),
    issuer: w.spk_issuer || (w.insurer ? 'asuransi' : 'pelanggan'),
    issuerName: w.spk_issuer_name || (w.insurer?.name || w.customer?.name || ''),
    claim: w.claim_number || '',
  })
  const [file, setFile] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save(e) {
    e.preventDefault()
    setBusy(true); setError('')
    try {
      let path = null
      if (file) {
        const safe = file.name.replace(/[^\w.-]/g, '_')
        path = `${w.id}/${Date.now()}-${safe}`
        const { error } = await supabase.storage.from('spk').upload(path, file, { contentType: file.type })
        if (error) throw error
      }
      const { error } = await supabase.rpc('set_spk', {
        p_work_order_id: w.id, p_spk_number: f.number, p_spk_date: f.date || null,
        p_issuer: f.issuer, p_issuer_name: f.issuerName, p_file_path: path, p_claim_number: f.claim,
      })
      if (error) throw error
      onSaved()
    } catch (err) { setError(errMsg(err)) }
    setBusy(false)
  }

  return (
    <Modal title="SPK" onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Batal</button><button className="btn btn-primary" form="spk-form" disabled={busy}>{busy ? 'Menyimpan…' : 'Simpan SPK'}</button></>}>
      <form id="spk-form" onSubmit={save}>
        <ErrorBox error={error} />
        <Field label="No. SPK" required><input value={f.number} onChange={(e) => setF({ ...f, number: e.target.value })} required={!w.has_spk} autoFocus /></Field>
        <div className="grid-2">
          <Field label="Tanggal SPK"><input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
          <Field label="Diterbitkan oleh">
            <select value={f.issuer} onChange={(e) => setF({ ...f, issuer: e.target.value })}>
              <option value="pelanggan">Pelanggan</option>
              <option value="asuransi">Asuransi</option>
            </select>
          </Field>
        </div>
        <Field label={f.issuer === 'asuransi' ? 'Nama asuransi' : 'Nama pemberi SPK'}><input value={f.issuerName} onChange={(e) => setF({ ...f, issuerName: e.target.value })} /></Field>
        {f.issuer === 'asuransi' && <Field label="No. Klaim"><input value={f.claim} onChange={(e) => setF({ ...f, claim: e.target.value })} /></Field>}
        <Field label="Foto / PDF SPK (opsional)" hint={w.spk_file_path ? 'Sudah ada file. Unggah lagi untuk mengganti.' : ''}>
          <input type="file" accept="image/*,application/pdf" onChange={(e) => setFile(e.target.files?.[0] || null)} />
        </Field>
      </form>
    </Modal>
  )
}

function NotesModal({ w, invoiced, onClose, onSaved }) {
  const [f, setF] = useState({ km_in: w.km_in ?? '', complaint: w.complaint || '', work_notes: w.work_notes || '', po_number: w.po_number || '', ...insuranceFrom(w) })
  const [error, setError] = useState('')
  async function save(e) {
    e.preventDefault()
    try {
      // Asuransi terkunci setelah invoice terbit: tidak dikirim
      const ins = invoiced ? {} : await resolveInsurance(f)
      const { error } = await supabase.from('work_orders').update({
        km_in: f.km_in === '' ? null : Number(f.km_in), complaint: f.complaint || null, work_notes: f.work_notes || null, po_number: f.po_number || null,
        ...ins,
      }).eq('id', w.id)
      if (error) throw error
    } catch (err) { return setError(errMsg(err)) }
    onSaved()
  }
  return (
    <Modal title="Ubah data work order" onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Batal</button><button className="btn btn-primary" form="notes-form">Simpan</button></>}>
      <form id="notes-form" onSubmit={save}>
        <ErrorBox error={error} />
        <InsuranceFields value={f} onChange={(x) => setF({ ...f, ...x })} ownerName={w.customer?.name} disabled={invoiced} />
        {invoiced && <p className="small muted">Asuransi dan tertanggung terkunci karena work order ini sudah masuk invoice terbit.</p>}
        <div className="grid-2">
          <Field label="KM masuk"><NumberInput value={f.km_in} onChange={(x) => setF({ ...f, km_in: x })} step={1} /></Field>
          <Field label="No. PO"><input value={f.po_number} onChange={(e) => setF({ ...f, po_number: e.target.value })} /></Field>
        </div>
        <Field label="Keluhan pelanggan"><textarea rows={3} value={f.complaint} onChange={(e) => setF({ ...f, complaint: e.target.value })} /></Field>
        <Field label="Catatan pengerjaan"><textarea rows={4} value={f.work_notes} onChange={(e) => setF({ ...f, work_notes: e.target.value })} /></Field>
      </form>
    </Modal>
  )
}

function groupItems(items, ests) {
  const groups = []
  let n = 0
  for (const e of ests) {
    const label = e.is_additional ? 'Estimasi pengerjaan tambahan' : (++n > 1 ? `Estimasi ${n}` : 'Estimasi')
    groups.push({ key: e.number, label, est: e, items: items.filter((i) => i.source_estimate_number === e.number) })
  }
  const known = new Set(ests.map((e) => e.number))
  const rest = items.filter((i) => !i.source_estimate_number || !known.has(i.source_estimate_number))
  if (rest.length) groups.push({ key: '_lain', label: 'Tambahan di work order', est: null, items: rest })
  return groups
}

// Biaya jasa yang diinput untuk nopol ini (mis. upah / borongan): dihitung sebagai modal, bukan omzet.
function WoJasa({ w }) {
  const { role, branch } = useAuth()
  const toast = useToast()
  const [rows, setRows] = useState(null)
  const [modal, setModal] = useState(null) // { entry? }
  const see = can(role, 'viewJasaOmzet')
  const load = useCallback(async () => {
    const { data } = await supabase.from('wo_jasa').select(JASA_SELECT).eq('work_order_id', w.id).order('created_at')
    setRows(data || [])
  }, [w.id])
  useEffect(() => { if (see) load() }, [load, see])
  if (!see) return null

  const edit = can(role, 'editJasaOmzet') && w.status !== 'batal'
  const total = (rows || []).reduce((s, r) => s + Number(r.amount), 0)
  async function remove(r) { if (await deleteJasa(r, toast)) load() }

  return (
    <div className="card">
      <div className="section-head tight">
        <h3 className="section-title">Biaya jasa (modal)</h3>
        {edit && <button className="btn btn-primary btn-sm" onClick={() => setModal({})}>+ Biaya jasa</button>}
      </div>
      <p className="small muted">Biaya jasa untuk kendaraan ini (mis. upah mekanik atau borongan). Dihitung sebagai modal di laporan laba, bukan omzet. Omzet jasa tetap dari estimasi. Tidak masuk tagihan (invoice).</p>
      {!rows ? <Loading /> : !rows.length ? <p className="muted">Belum ada biaya jasa untuk nopol ini.</p> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Jasa</th><th className="r">Qty</th><th className="r">Harga</th><th className="r">Jumlah</th>{edit && <th />}</tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{r.description}<div className="small muted">{[tanggal(r.created_at), r.creator_name, r.notes].filter(Boolean).join(' · ')}</div></td>
                  <td className="r">{num(r.qty)}</td>
                  <td className="r nowrap">{rupiah(r.unit_price)}</td>
                  <td className="r nowrap">{rupiah(r.amount)}</td>
                  {edit && <td className="r nowrap">
                    <button className="btn btn-sm" onClick={() => setModal({ entry: r })}>Ubah</button>
                    <button className="btn btn-sm btn-danger-o" onClick={() => remove(r)}>Hapus</button>
                  </td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows?.length > 0 && <div className="totals"><div className="grand"><span>Total biaya jasa</span><span>{rupiah(total)}</span></div></div>}
      {modal && (
        <JasaModal entry={modal.entry} branchId={branch.id}
          wo={modal.entry ? undefined : { work_order_id: w.id, number: w.number, plate_number: w.vehicle?.plate_number, status: w.status, customer_name: w.customer?.name }}
          onClose={() => setModal(null)} onSaved={() => { setModal(null); load() }} />
      )}
    </div>
  )
}

// Sparepart & material yang dikeluarkan Gudang ke work order ini (harga belinya = modal di laporan laba).
function WoStock({ w }) {
  const { role, branch } = useAuth()
  const toast = useToast()
  const [rows, setRows] = useState(null)
  const [out, setOut] = useState(false)
  const [editMove, setEditMove] = useState(null)
  const see = can(role, 'viewStock')
  const load = useCallback(async () => {
    const { data } = await supabase.rpc('wo_stock_issues', { p_wo: w.id })
    setRows(data || [])
  }, [w.id])
  useEffect(() => { if (see) load() }, [load, see])
  if (!see) return null

  const edit = can(role, 'moveStock') && w.status !== 'batal'
  const canCancel = can(role, 'cancelStockOut')
  const seeBuy = can(role, 'viewBuyPrice') // Admin tidak melihat harga beli, jadi tabel ini tampil tanpa harga
  const showNota = hasNota(rows || [])
  const active = (rows || []).filter((r) => !r.cancelled_at)
  const noBuy = (r) => r.unit_buy_price === null || r.unit_buy_price === undefined
  const modalOf = (r) => Math.round(Number(r.qty) * Number(r.unit_buy_price || 0)) // dibulatkan per baris, sama dengan rincian nopol di laporan
  const modal = (cat) => active.filter((r) => !cat || r.category === cat).reduce((s, r) => s + modalOf(r), 0)
  const emptyBuy = active.filter(noBuy).length
  async function cancel(r) { if (await cancelStockOut(r, toast)) load() }

  return (
    <div className="card">
      <div className="section-head tight">
        <h3 className="section-title">Barang dari gudang</h3>
        {edit && <button className="btn btn-primary btn-sm" onClick={() => setOut(true)}>− Keluarkan barang ke nopol ini</button>}
      </div>
      <p className="small muted">Sparepart & material yang dicatat keluar dari gudang untuk kendaraan ini.{seeBuy && ' Harga belinya dihitung sebagai modal di laporan laba. Omzet tetap dari harga di estimasi.'}</p>
      {!rows ? <Loading /> : !rows.length ? <p className="muted">Belum ada barang gudang yang keluar ke nopol ini.</p> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Tanggal</th><th>Barang</th>{showNota && <th>No. nota</th>}<th>Batch</th><th className="r">Qty</th>{seeBuy && <><th className="r">Harga beli</th><th className="r">Modal</th></>}{edit && <th />}</tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.movement_id} className={r.cancelled_at ? 'inactive' : ''}>
                  <td className="nowrap">{tanggal(r.created_at)}</td>
                  <td><CategoryTag category={r.category} /> {r.item_name}{r.cancelled_at && <> <span className="badge badge-st-batal">Dibatalkan</span></>}</td>
                  {showNota && <td className="nowrap"><NotaLink purchaseId={r.purchase_id} no={r.nota_no} /></td>}
                  <td className="nowrap small">{r.batch_code || '–'}</td>
                  <td className="r nowrap">{num(r.qty)} {r.unit}</td>
                  {seeBuy && <>
                    <td className="r nowrap">{noBuy(r) ? <span className="warn-text small">Belum diisi</span> : rupiah(r.unit_buy_price)}</td>
                    <td className="r nowrap">{noBuy(r) ? '–' : rupiah(modalOf(r))}</td>
                  </>}
                  {edit && <td className="r nowrap">{!r.cancelled_at && <>
                    <button className="btn btn-sm" onClick={() => setEditMove(r)}>Ubah</button>
                    {canCancel && <button className="btn btn-sm" onClick={() => cancel(r)}>Batalkan</button>}
                  </>}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {active.length > 0 && seeBuy && (
        <div className="totals">
          <div><span>Sparepart</span><span>{rupiah(modal('sparepart'))}</span></div>
          <div><span>Material</span><span>{rupiah(modal('material'))}</span></div>
          <div className="grand"><span>Total modal barang</span><span>{rupiah(modal())}</span></div>
          {emptyBuy > 0 && <span className="warn-text small r">{emptyBuy} barang belum ada harga belinya, modalnya dihitung Rp 0.</span>}
        </div>
      )}
      {out && (
        <StockOutModal branchId={branch.id}
          wo={{ work_order_id: w.id, number: w.number, plate_number: w.vehicle?.plate_number, status: w.status, customer_name: w.customer?.name }}
          onClose={() => setOut(false)} onSaved={() => { setOut(false); load() }} />
      )}
      {editMove && (
        <StockOutEditModal moveId={editMove.movement_id} branchId={branch.id}
          onClose={() => setEditMove(null)} onSaved={() => { setEditMove(null); load() }} />
      )}
    </div>
  )
}
