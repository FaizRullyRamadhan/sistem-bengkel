import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { supabase, errMsg } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { can } from '../lib/roles'
import { num, rupiah, tanggal } from '../lib/format'
import { PayBadge, bankLabel } from '../lib/finance'
import { terbilang } from '../lib/terbilang'
import { PageHead, Field, ErrorBox, Loading, Modal, NumberInput, useToast, confirmDialog } from '../components/ui'
import { INV_KIND, invoiceTitle } from './Invoices'
import { InvoicePayments } from '../components/InvoicePayments'
import InvoicePreview from '../components/InvoicePreview'
import { useLetterheads, defaultLetterhead, LetterheadOptions } from '../lib/letterhead'

export const INVOICE_SELECT = `*, vehicle:vehicles(id, plate_number, brand, model),
  bank:bank_accounts(*), signer:invoice_signers(*),
  invoice_work_orders(*, wo:work_orders(id, number, spk_number, is_additional, status, claim_number, po_number))`

// Ambil invoice beserta pasangannya (tagihan asuransi <-> own risk). Pasangan diambil terpisah karena
// Supabase tidak bisa menggabungkan tabel invoice dengan dirinya sendiri dalam satu permintaan.
export async function fetchInvoice(id) {
  const res = await supabase.from('invoices').select(INVOICE_SELECT).eq('id', id).single()
  if (res.error || !res.data?.related_invoice_id) return res
  const { data: related } = await supabase.from('invoices')
    .select('id, number, kind, total, status, external_billing, bill_to_name').eq('id', res.data.related_invoice_id).maybeSingle()
  return { ...res, data: { ...res.data, related } }
}

const TEXT_FIELDS = ['bill_to_name', 'vehicle_desc', 'repair_description', 'estimate_ref', 'note', 'external_ref', 'other_label', 'notes']

export default function InvoiceEdit() {
  const { id } = useParams()
  const { role, branch } = useAuth()
  const nav = useNavigate()
  const toast = useToast()
  const [inv, setInv] = useState(null)
  const [f, setF] = useState(null)
  const [woSel, setWoSel] = useState([])
  const [billable, setBillable] = useState([])
  const [banks, setBanks] = useState([])
  const [signers, setSigners] = useState([])
  const [fieldDefs, setFieldDefs] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [cancelOpen, setCancelOpen] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [nextNo, setNextNo] = useState('') // nomor otomatis berikutnya; kosong = tidak tersedia
  const kops = useLetterheads(branch.id)

  const load = useCallback(async () => {
    const { data, error } = await fetchInvoice(id)
    if (error) return setError(errMsg(error))
    setInv(data)
    setF({
      ...Object.fromEntries(TEXT_FIELDS.map((k) => [k, data[k] || ''])),
      own_risk_amount: Number(data.own_risk_amount), other_amount: Number(data.other_amount), use_ppn: data.use_ppn,
      external_billing: data.external_billing, invoice_date: data.invoice_date, payment_term: data.payment_term,
      top_days: data.top_days ?? '', bank_account_id: data.bank_account_id || '', signer_id: data.signer_id || '', letterhead_id: data.letterhead_id || '', number: data.custom_number || null,
      extra_fields: data.extra_fields || {}, extra_show: data.extra_show || [],
    })
    setWoSel((data.invoice_work_orders || []).map((x) => x.work_order_id))
    setDirty(false)
    if (data.status === 'draf' && data.kind !== 'own_risk') {
      const { data: b } = await supabase.rpc('billable_work_orders', { p_vehicle: data.vehicle_id })
      setBillable(b || [])
    }
  }, [id])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    supabase.from('bank_accounts').select('*').eq('branch_id', branch.id).eq('is_active', true).order('sort_order').then(({ data }) => setBanks(data || []))
    supabase.from('invoice_signers').select('*').eq('branch_id', branch.id).eq('is_active', true).order('sort_order').then(({ data }) => setSigners(data || []))
    supabase.from('invoice_field_defs').select('*').eq('branch_id', branch.id).order('sort_order').then(({ data }) => setFieldDefs(data || []))
  }, [branch.id])

  // Nomor berikutnya mengikuti kop & tanggal yang sedang dipilih. Dibaca ulang tiap kali invoice dimuat.
  const kopId = f?.letterhead_id || defaultLetterhead(kops)?.id || null
  const numberDate = f?.invoice_date
  const wantsNumber = inv?.status === 'draf' && kops !== null && Boolean(numberDate)
  useEffect(() => {
    if (!wantsNumber) return
    let live = true
    supabase.rpc('next_invoice_no', { p_branch: inv.branch_id, p_date: numberDate, p_letterhead: kopId })
      .then(({ data, error }) => { if (live) setNextNo(error ? '' : data || '') })
    return () => { live = false }
  }, [wantsNumber, inv, numberDate, kopId])

  const up = (patch) => { setF((x) => ({ ...x, ...patch })); setDirty(true) }

  // Pratinjau total (dihitung ulang di database saat disimpan)
  const preview = useMemo(() => {
    if (!inv || !f) return null
    const amounts = {}
    for (const x of inv.invoice_work_orders || []) amounts[x.work_order_id] = Number(x.amount)
    for (const b of billable) amounts[b.work_order_id] = Number(b.amount)
    const base = inv.kind === 'own_risk' ? 0 : woSel.reduce((s, w) => s + (amounts[w] || 0), 0)
    const or = Number(f.own_risk_amount || 0)
    const dpp = inv.kind === 'own_risk' ? or + Number(f.other_amount || 0)
      : Math.max(base - (inv.kind === 'asuransi' ? or : 0), 0) + Number(f.other_amount || 0)
    const ppn = f.use_ppn ? Math.round(dpp * Number(inv.status === 'draf' ? branch.ppn_rate : inv.ppn_rate) / 100) : 0
    return { base, dpp, ppn, total: dpp + ppn, amounts }
  }, [inv, f, woSel, billable, branch.ppn_rate])

  if (error && !inv) return <ErrorBox error={error} />
  if (!inv || !f) return <Loading />

  const isDraft = inv.status === 'draf'
  const edit = can(role, 'editInvoices') && inv.status !== 'batal'
  // Tagihan lewat sistem asuransi tidak diberi nomor; nomornya untuk invoice own risk (kalau ada)
  const hasNumber = !f.external_billing || Number(f.own_risk_amount) > 0
  // f.number null = tidak diganti, jadi nomor otomatis
  const typedNo = f.number?.trim() && f.number.trim() !== nextNo ? f.number.trim() : null
  const woChanged = isDraft && JSON.stringify([...woSel].sort()) !== JSON.stringify((inv.invoice_work_orders || []).map((x) => x.work_order_id).sort())

  async function save(quiet) {
    setBusy(true); setError('')
    try {
      if (woChanged) {
        const { error } = await supabase.rpc('set_invoice_work_orders', { p_id: inv.id, p_work_orders: woSel })
        if (error) throw error
      }
      const { number: _number, ...fields } = f
      const p = { ...fields, top_days: f.top_days === '' ? null : Number(f.top_days) }
      if (!isDraft) for (const k of ['own_risk_amount', 'other_amount', 'payment_term', 'invoice_date', 'top_days', 'external_billing', 'other_label']) delete p[k]
      const { error } = await supabase.rpc('save_invoice', { p_id: inv.id, p })
      if (error) throw error
      if (kopId && kopId !== inv.letterhead_id) {
        const r = await supabase.rpc('set_invoice_letterhead', { p_id: inv.id, p_letterhead: kopId })
        if (r.error) throw r.error
      }
      // setelah tanggal & kop tersimpan, karena pola nomornya mengikuti keduanya
      let customNo = hasNumber ? typedNo : null
      if (isDraft && customNo !== (inv.custom_number || null)) {
        const r = await supabase.rpc('set_invoice_number', { p_id: inv.id, p_number: customNo })
        if (r.error) throw r.error
        customNo = r.data || null // sudah dirapikan, mis. awi/26/inv/13 -> AWI/26/INV/0013
      }
      if (!quiet) toast('Invoice disimpan')
      await load()
      setBusy(false)
      return { customNo }
    } catch (err) {
      setError(errMsg(err)); setBusy(false)
      window.scrollTo({ top: 0, behavior: 'smooth' }) // pesannya tampil di atas halaman
      return false
    }
  }

  async function issue() {
    const saved = await save(true)
    if (!saved) return
    const no = hasNumber && (saved.customNo || nextNo)
    const msg = (no ? `Nomor invoice: ${no}. ` : '') + (inv.kind === 'asuransi' && Number(f.own_risk_amount) > 0
      ? `Terbitkan tagihan asuransi dan invoice own risk ${rupiah(f.own_risk_amount)}? Setelah terbit, nomor dan nilai tagihan dikunci.`
      : 'Terbitkan invoice ini? Setelah terbit, nomor dan nilai tagihan dikunci.')
    if (!(await confirmDialog(msg, { title: 'Terbitkan invoice', ok: 'Terbitkan' }))) return
    setBusy(true)
    const { error } = await supabase.rpc('issue_invoice', { p_id: inv.id })
    setBusy(false)
    if (error) { setError(errMsg(error)); window.scrollTo({ top: 0, behavior: 'smooth' }); return }
    toast('Invoice terbit')
    load()
  }

  async function removeDraft() {
    if (!(await confirmDialog('Hapus draf invoice ini? Work order-nya kembali ke daftar siap ditagih.', { title: 'Hapus draf', ok: 'Hapus draf', danger: true }))) return
    const { error } = await supabase.rpc('delete_invoice_draft', { p_id: inv.id })
    if (error) return setError(errMsg(error))
    toast('Draf dihapus')
    nav('/invoice?tab=siap', { replace: true })
  }

  async function print() {
    if (edit && dirty && !(await save(true))) return
    setPreviewOpen(true)
  }

  const toggleShow = (k, on) => up({ extra_show: on ? [...new Set([...f.extra_show, k])] : f.extra_show.filter((x) => x !== k) })
  const allWos = [
    ...(inv.invoice_work_orders || []).map((x) => ({ id: x.work_order_id, number: x.wo?.number, spk: x.wo?.spk_number, extra: x.wo?.is_additional, amount: Number(x.amount) })),
    ...billable.map((b) => ({ id: b.work_order_id, number: b.number, spk: b.spk_number, extra: b.is_additional, amount: Number(b.amount), insurer: b.insurer_id })),
  ]

  return (
    <div>
      <p className="small"><Link to="/invoice">← Invoice</Link></p>
      <PageHead
        title={<>{invoiceTitle(inv)} {inv.kind !== 'normal' && <span className={'badge badge-kind-' + inv.kind}>{INV_KIND[inv.kind]}</span>}</>}
        sub={`${inv.plate_number || ''} · ${inv.bill_to_name || ''}${inv.issued_at ? ' · terbit ' + tanggal(inv.issued_at) : ''}`}>
        {inv.status === 'draf' ? <span className="badge badge-st-draf">Draf</span> : <PayBadge doc={inv} />}
      </PageHead>
      <ErrorBox error={error} />
      {inv.status === 'batal' && <div className="alert alert-error">Invoice dibatalkan {tanggal(inv.cancelled_at)}. Alasan: {inv.cancel_reason}</div>}
      {inv.related && (
        <div className="alert alert-info">
          {inv.kind === 'own_risk' ? 'Invoice own risk ini pasangan dari tagihan asuransi ' : 'Pasangan invoice own risk: '}
          <Link to={'/invoice/' + inv.related.id}>{invoiceTitle(inv.related)}</Link> ({rupiah(inv.related.total)}{inv.related.status === 'batal' ? ', batal' : ''})
        </div>
      )}
      {inv.external_billing && inv.status !== 'draf' && (
        <div className="alert alert-info">Tagihan ini dikirim lewat sistem asuransi, jadi tidak diberi nomor invoice bengkel. Tetap tercatat sebagai omzet dan piutang ke asuransi.</div>
      )}

      {inv.kind !== 'own_risk' && (
        <div className="card">
          <h3 className="section-title">SPK yang ditagih</h3>
          {isDraft && edit ? (
            <div className="list">
              {allWos.map((w) => (
                <label key={w.id} className="list-row">
                  <input type="checkbox" style={{ width: 'auto' }} checked={woSel.includes(w.id)}
                    onChange={(e) => { setWoSel(e.target.checked ? [...woSel, w.id] : woSel.filter((x) => x !== w.id)); setDirty(true) }} />
                  <div className="grow">
                    <Link to={'/work-order/' + w.id}>{w.number}</Link> {w.extra && <span className="badge badge-extra">Tambahan</span>}
                    <div className="small muted">SPK {w.spk || '–'}</div>
                  </div>
                  <span className="nowrap">{rupiah(w.amount)}</span>
                </label>
              ))}
            </div>
          ) : (
            <div className="list">
              {(inv.invoice_work_orders || []).map((x) => (
                <div key={x.work_order_id} className="list-row">
                  <div className="grow"><Link to={'/work-order/' + x.work_order_id}>{x.wo?.number}</Link> · Biaya Perbaikan SPK {x.spk_number}</div>
                  <span className="nowrap">{rupiah(x.amount)}</span>
                </div>
              ))}
            </div>
          )}
          {isDraft && <p className="small muted">Work order lain untuk kendaraan ini yang sudah Selesai dan belum ditagih ikut tampil di sini.</p>}
        </div>
      )}

      <div className="grid-2 cols-cards">
        <div className="card">
          <h3 className="section-title">Isi invoice</h3>
          {isDraft && nextNo && hasNumber && (
            <Field label={f.external_billing ? 'Nomor invoice own risk' : 'Nomor invoice'}
              hint={typedNo ? `Diisi sendiri. Kosongkan untuk kembali ke nomor otomatis ${nextNo}.`
                : 'Terisi otomatis dengan nomor berikutnya, boleh diganti.'
                  + (inv.kind === 'asuransi' && !f.external_billing && Number(f.own_risk_amount) > 0 ? ' Invoice own risk memakai nomor setelahnya.' : '')}>
              <input value={f.number ?? nextNo} maxLength={60} autoComplete="off" disabled={!edit}
                onChange={(e) => up({ number: e.target.value })} onBlur={() => { if (!typedNo) setF((x) => ({ ...x, number: null })) }} />
            </Field>
          )}
          <Field label="Telah diterima dari"><input value={f.bill_to_name} onChange={(e) => up({ bill_to_name: e.target.value })} disabled={!edit} /></Field>
          <Field label="Jenis kendaraan"><input value={f.vehicle_desc} onChange={(e) => up({ vehicle_desc: e.target.value })} disabled={!edit} /></Field>
          <Field label="Biaya perbaikan (uraian)"><input value={f.repair_description} onChange={(e) => up({ repair_description: e.target.value })} disabled={!edit} /></Field>
          <Field label="Sesuai estimasi No. / Tanggal"><input value={f.estimate_ref} onChange={(e) => up({ estimate_ref: e.target.value })} disabled={!edit} /></Field>
          {inv.kind === 'asuransi' && (
            <>
              <Field label="Own risk (Rp)" hint="Ditagihkan terpisah ke pemilik kendaraan lewat invoice own risk; tagihan asuransi dikurangi sebesar ini.">
                <NumberInput value={f.own_risk_amount} onChange={(v) => up({ own_risk_amount: v })} disabled={!edit || !isDraft} />
              </Field>
              <label className="check">
                <input type="checkbox" checked={f.external_billing} onChange={(e) => up({ external_billing: e.target.checked })} disabled={!edit || !isDraft} />
                Tagihan ke asuransi lewat sistem asuransi (tidak diberi nomor & tidak perlu dicetak)
              </label>
              {f.external_billing && <Field label="No. invoice di sistem asuransi (opsional)"><input value={f.external_ref} onChange={(e) => up({ external_ref: e.target.value })} disabled={!edit} /></Field>}
            </>
          )}
          <div className="grid-2">
            <Field label="Lain-lain (keterangan)"><input value={f.other_label} onChange={(e) => up({ other_label: e.target.value })} disabled={!edit || !isDraft} placeholder="Mis. biaya derek" /></Field>
            <Field label="Lain-lain (Rp)"><NumberInput value={f.other_amount} onChange={(v) => up({ other_amount: v })} disabled={!edit || !isDraft} /></Field>
          </div>
          <label className="check">
            <input type="checkbox" checked={f.use_ppn} onChange={(e) => up({ use_ppn: e.target.checked })} disabled={!edit} />
            Dengan PPN {num(isDraft ? branch.ppn_rate : inv.ppn_rate)}% (ditambahkan di atas subtotal)
          </label>
        </div>

        <div className="card">
          <h3 className="section-title">Pembayaran & tampilan</h3>
          <div className="grid-2">
            <Field label="Tanggal invoice"><input type="date" value={f.invoice_date} onChange={(e) => up({ invoice_date: e.target.value })} disabled={!edit || !isDraft} /></Field>
            <Field label="Pembayaran">
              <select value={f.payment_term} onChange={(e) => up({ payment_term: e.target.value })} disabled={!edit || !isDraft}>
                <option value="tunai">Tunai</option>
                <option value="tempo">Tempo</option>
              </select>
            </Field>
            {f.payment_term === 'tempo' && (
              <Field label="TOP (hari kerja)" hint={isDraft ? 'Senin–Sabtu, Minggu dilewati' : 'Jatuh tempo ' + tanggal(inv.due_date)}>
                <NumberInput value={f.top_days} onChange={(v) => up({ top_days: v })} step="1" disabled={!edit || !isDraft} />
              </Field>
            )}
          </div>
          <Field label="Note di invoice"><input value={f.note} onChange={(e) => up({ note: e.target.value })} disabled={!edit} placeholder="TOP 30 Hari Kerja" /></Field>
          <Field label="Rekening tujuan" hint={!banks.length ? 'Belum ada rekening. Tambahkan di menu Pengaturan Invoice.' : null}>
            <select value={f.bank_account_id} onChange={(e) => up({ bank_account_id: e.target.value })} disabled={!edit}>
              <option value="">— tanpa rekening —</option>
              {banks.map((b) => <option key={b.id} value={b.id}>{bankLabel(b)}{b.is_default ? ' (utama)' : ''}</option>)}
            </select>
          </Field>
          {kops && kops.filter((l) => l.is_active || l.id === f.letterhead_id).length > 1 && (
            <Field label="Kop surat" hint={inv.number ? 'Sudah terbit dengan nomor kop ini, tidak bisa diganti' : 'Kode & urutan nomor invoice mengikuti kop'}>
              <select value={f.letterhead_id || defaultLetterhead(kops)?.id || ''} onChange={(e) => up({ letterhead_id: e.target.value })} disabled={!edit || Boolean(inv.number)}>
                <LetterheadOptions rows={kops} value={f.letterhead_id} />
              </select>
            </Field>
          )}
          <Field label="Penandatangan" hint={!signers.length ? 'Belum ada penandatangan. Tambahkan di menu Pengaturan Invoice.' : 'Bisa diganti lagi saat cetak'}>
            <select value={f.signer_id} onChange={(e) => up({ signer_id: e.target.value })} disabled={!edit}>
              <option value="">—</option>
              {signers.map((s) => <option key={s.id} value={s.id}>{s.name}{s.title ? ' · ' + s.title : ''}</option>)}
            </select>
          </Field>
          <div className="field">
            <span className="field-label">Kolom tambahan (centang yang tampil)</span>
            {fieldDefs.map((d) => (
              <div key={d.id} className="row gap extra-field">
                <input type="checkbox" style={{ width: 'auto' }} checked={f.extra_show.includes(d.field_key)} onChange={(e) => toggleShow(d.field_key, e.target.checked)} disabled={!edit} aria-label={'Tampilkan ' + d.label} />
                <span className="extra-label">{d.label}</span>
                <input className="grow" value={f.extra_fields[d.field_key] || ''} disabled={!edit}
                  onChange={(e) => up({ extra_fields: { ...f.extra_fields, [d.field_key]: e.target.value } })} aria-label={d.label} />
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="card">
        <div className="totals">
          {inv.kind !== 'own_risk' && <div><span>Biaya perbaikan ({woSel.length} SPK)</span><span>{rupiah(preview.base)}</span></div>}
          {inv.kind === 'asuransi' && Number(f.own_risk_amount) > 0 && <div><span>Own risk (ditagih ke pemilik)</span><span>− {rupiah(f.own_risk_amount)}</span></div>}
          {inv.kind === 'own_risk' && <div><span>Own risk</span><span>{rupiah(f.own_risk_amount)}</span></div>}
          {Number(f.other_amount) > 0 && <div><span>{f.other_label || 'Lain-lain'}</span><span>{rupiah(f.other_amount)}</span></div>}
          {f.use_ppn && <div><span>Subtotal</span><span>{rupiah(preview.dpp)}</span></div>}
          {f.use_ppn && <div><span>PPN</span><span>{rupiah(preview.ppn)}</span></div>}
          <div className="grand"><span>Total</span><span>{rupiah(preview.total)}</span></div>
          <span className="muted small">{terbilang(preview.total)}</span>
        </div>
      </div>

      {inv.status === 'terbit' && <InvoicePayments inv={inv} onChanged={load} />}

      <div className="action-bar">
        {(!inv.external_billing || inv.status === 'draf') && <button className="btn" onClick={print} disabled={busy}>{isDraft ? 'Pratinjau cetak' : 'Cetak / PDF'}</button>}
        {inv.external_billing && inv.status !== 'draf' && <button className="btn" onClick={print} disabled={busy}>Cetak (opsional)</button>}
        {edit && <button className="btn" onClick={() => save()} disabled={busy || !dirty}>{busy ? 'Menyimpan…' : 'Simpan'}</button>}
        {edit && isDraft && <button className="btn btn-primary" onClick={issue} disabled={busy}>Terbitkan invoice</button>}
        {edit && isDraft && <button className="btn btn-danger-o" onClick={removeDraft} disabled={busy}>Hapus draf</button>}
        {edit && inv.status === 'terbit' && <button className="btn btn-danger-o" onClick={() => setCancelOpen(true)}>Batalkan invoice</button>}
      </div>
      {previewOpen && <InvoicePreview id={inv.id} draftNo={typedNo || nextNo} onClose={() => setPreviewOpen(false)} />}
      {cancelOpen && <CancelInvoice inv={inv} onClose={() => setCancelOpen(false)} onSaved={() => { setCancelOpen(false); load() }} />}
    </div>
  )
}

function CancelInvoice({ inv, onClose, onSaved }) {
  const toast = useToast()
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  async function save(e) {
    e.preventDefault()
    const { error } = await supabase.rpc('cancel_invoice', { p_id: inv.id, p_reason: reason })
    if (error) return setError(errMsg(error))
    toast('Invoice dibatalkan')
    onSaved()
  }
  return (
    <Modal title={'Batalkan ' + invoiceTitle(inv)} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Tutup</button><button className="btn btn-danger-o" form="cancel-inv">Batalkan invoice</button></>}>
      <form id="cancel-inv" onSubmit={save}>
        <ErrorBox error={error} />
        <p>Invoice tidak dihapus, hanya ditandai batal dan jejaknya tetap tersimpan. Work order-nya bisa ditagih ulang.
          {inv.related && ' Pasangannya (tagihan asuransi / own risk) ikut dibatalkan.'} Pembayaran yang sudah dicatat harus dibatalkan dulu.</p>
        <Field label="Alasan" required><input value={reason} onChange={(e) => setReason(e.target.value)} required autoFocus /></Field>
      </form>
    </Modal>
  )
}
