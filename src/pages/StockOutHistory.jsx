import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase, errMsg } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { can } from '../lib/roles'
import { num, rupiah, tanggal, tanggalJam, today } from '../lib/format'
import { PageHead, Empty, Loading, ErrorBox, useToast, promptDialog, alertDialog } from '../components/ui'
import { ReportButtons } from '../components/Preview'
import { MOVE_LABEL, CategoryTag, StockOutModal, StockOutEditModal, canCancelMove } from '../components/StockModals'

const daysAgo = (n) => {
  const d = new Date()
  d.setDate(d.getDate() - n)
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset())
  return d.toISOString().slice(0, 10)
}

const jam = (d) => (d ? new Date(d).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) : '')

// Catatan otomatis ("Ke B1234XX (WO/...)" atau "Work order WO/...") hanya mengulang nopol & no. WO
// yang sudah tampil di kolom Tujuan, jadi dibuang dan hanya catatan tambahannya yang ditampilkan.
function extraNote(m) {
  let s = (m.notes || '').trim()
  if (!s) return ''
  const auto = [
    m.plate_number && m.wo_number ? `Ke ${m.plate_number} (${m.wo_number})` : null,
    m.wo_number ? `Work order ${m.wo_number}` : null,
  ].filter(Boolean)
  for (const a of auto) {
    if (s === a) return ''
    if (s.startsWith(a + ' · ')) return s.slice(a.length + 3).trim()
  }
  return s
}

// Hapus barang keluar yang salah input. Barang kembali ke batch asalnya;
// jejaknya tetap tercatat di kartu stok sebagai "dihapus".
async function deleteStockOut(m, toast) {
  const what = `${num(Math.abs(m.qty))} ${m.unit || ''} ${m.item_name}` + (m.plate_number ? ` ke ${m.plate_number}` : '')
  const reason = await promptDialog(
    `Yakin hapus barang keluar ${what} (${tanggalJam(m.created_at)})? Barang dikembalikan ke stok gudang` +
      (m.plate_number ? ' dan dikeluarkan dari rincian sparepart kendaraan ini' : '') + '. Tindakan ini tidak bisa diurungkan.',
    { title: 'Hapus barang keluar', label: 'Alasan (opsional)', placeholder: 'mis. salah input nopol', ok: 'Ya, hapus', cancel: 'Batal', danger: true })
  if (reason === null) return false
  const { error } = await supabase.rpc('cancel_stock_out', { p_movement: m.id, p_reason: reason || 'Dihapus dari riwayat barang keluar' })
  if (error) { await alertDialog(errMsg(error), { error: true }); return false }
  toast('Barang keluar dihapus, stok kembali')
  return true
}

// Riwayat barang keluar gudang: tanggal & jam, nopol, barang, jumlah. Bisa dicari, diubah, dihapus.
export default function StockOutHistory() {
  const { role, branch } = useAuth()
  const toast = useToast()
  const [from, setFrom] = useState(daysAgo(30))
  const [to, setTo] = useState(today())
  const [term, setTerm] = useState('')
  const [q, setQ] = useState('')
  const [showDeleted, setShowDeleted] = useState(false)
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const [modal, setModal] = useState(null) // {type:'edit', id} | {type:'out'}

  const move = can(role, 'moveStock')
  const canDelete = can(role, 'cancelStockOut')
  const seeSell = can(role, 'viewSellPrice')

  useEffect(() => { const h = setTimeout(() => setQ(term.trim()), 300); return () => clearTimeout(h) }, [term])

  const load = useCallback(async () => {
    setError('')
    const { data, error } = await supabase.rpc('stock_out_history', {
      p_branch: branch.id, p_from: from || null, p_to: to || null, p_term: q || null, p_include_cancelled: showDeleted,
    })
    if (error) { setError(errMsg(error)); setRows([]); return }
    setRows(data || [])
  }, [branch.id, from, to, q, showDeleted])
  useEffect(() => { load() }, [load])

  const done = () => { setModal(null); load() }
  async function remove(m) { if (await deleteStockOut(m, toast)) load() }

  const active = (rows || []).filter((m) => !m.cancelled_at)
  const totalQtyByUnit = {}
  for (const m of active) totalQtyByUnit[m.unit] = (totalQtyByUnit[m.unit] || 0) + Math.abs(Number(m.qty))
  const plates = new Set(active.map((m) => m.plate_number).filter(Boolean))
  const totalSell = active.reduce((s, m) => s + Math.abs(Number(m.qty)) * Number(m.unit_sell_price || 0), 0)
  const period = [from ? tanggal(from) : 'awal', to ? tanggal(to) : 'sekarang'].join(' – ')

  return (
    <div>
      <p className="small"><Link to="/stok">← Gudang</Link></p>
      <PageHead title="Riwayat barang keluar" sub="Semua barang yang keluar dari gudang, lengkap dengan tanggal, jam, dan nopol tujuan.">
        {move && <button className="btn btn-primary" onClick={() => setModal({ type: 'out' })}>− Barang keluar</button>}
      </PageHead>

      <div className="filters">
        <input className="grow" placeholder="Cari nopol, no. WO, nama / kode barang, pelanggan…" value={term} onChange={(e) => setTerm(e.target.value)} aria-label="Cari" />
        <label className="row gap small">Dari <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="row gap small">Sampai <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></label>
        <label className="check"><input type="checkbox" checked={showDeleted} onChange={(e) => setShowDeleted(e.target.checked)} /> Tampilkan yang dihapus</label>
        {active.length > 0 && <ReportButtons report={() => ({
          title: 'Riwayat barang keluar', fileName: `barang_keluar_${from || 'awal'}_${to || today()}`,
          subtitle: [period, q ? `pencarian "${q}"` : ''].filter(Boolean).join(' · '),
          columns: [{ label: 'Waktu' }, { label: 'Nopol' }, { label: 'No. WO' }, { label: 'Jenis' }, { label: 'Kode' }, { label: 'Barang' },
            { label: 'Jumlah', type: 'number' }, { label: 'Satuan' }, ...(seeSell ? [{ label: 'Harga jual', type: 'money' }, { label: 'Total', type: 'money' }] : []),
            { label: 'Keterangan' }, { label: 'Dicatat oleh', excelOnly: true }],
          rows: active.map((m) => [tanggalJam(m.created_at), m.plate_number, m.wo_number, MOVE_LABEL[m.movement_type] || m.movement_type, m.item_code, m.item_name,
            Math.abs(Number(m.qty)), m.unit, ...(seeSell ? [Number(m.unit_sell_price || 0), Math.abs(Number(m.qty)) * Number(m.unit_sell_price || 0)] : []),
            m.notes, m.created_by_name]),
          totals: seeSell ? ['TOTAL', active.length + ' baris', null, null, null, null, null, null, null, totalSell, null, null] : null,
        })} />}
      </div>

      <ErrorBox error={error} />
      {rows === null ? <Loading /> : (
        <>
          <div className="stat-row stat-row-3">
            <div className="stat"><b>{num(active.length)}</b><span>Transaksi keluar</span></div>
            <div className="stat"><b>{num(plates.size)}</b><span>Nopol</span></div>
            {seeSell
              ? <div className="stat"><b className="stat-money">{rupiah(totalSell)}</b><span>Nilai jual</span></div>
              : <div className="stat"><b className="small">{Object.entries(totalQtyByUnit).map(([u, n]) => `${num(n)} ${u}`).join(' · ') || '0'}</b><span>Jumlah barang</span></div>}
          </div>

          {!rows.length ? (
            <Empty>{q ? `Tidak ada barang keluar yang cocok dengan "${q}" pada ${period}.` : `Belum ada barang keluar pada ${period}.`}</Empty>
          ) : (
            <div className="table-wrap">
              <table className="table out-table">
                <thead><tr>
                  <th>Waktu</th><th>Tujuan</th><th>Barang</th><th className="r">Jumlah</th>
                  {seeSell && <th className="r">Harga jual</th>}<th>Keterangan</th>{move && <th />}
                </tr></thead>
                <tbody>
                  {rows.map((m) => {
                    const note = extraNote(m)
                    return (
                      <tr key={m.id} className={m.cancelled_at ? 'inactive' : ''}>
                        <td className="nowrap">
                          <div>{tanggal(m.created_at)}</div>
                          <div className="small muted">{jam(m.created_at)}{m.created_by_name && <> · {m.created_by_name}</>}</div>
                        </td>
                        <td>
                          {m.plate_number ? <>
                            <div className="out-line"><b className="plate">{m.plate_number}</b>{m.customer_name && <span className="muted small">{m.customer_name}</span>}</div>
                            {m.work_order_id && <div className="small nowrap"><Link to={'/work-order/' + m.work_order_id} title={m.wo_number || ''}>{m.wo_number || 'Work order'}</Link></div>}
                          </> : <span>{MOVE_LABEL[m.movement_type] || m.movement_type}</span>}
                        </td>
                        <td>
                          <div className="out-line"><Link to={'/stok/' + m.item_id}>{m.item_name}</Link><CategoryTag category={m.category} /></div>
                          <div className="small muted nowrap">{[m.item_code, m.batch_code ? 'batch ' + m.batch_code : null].filter(Boolean).join(' · ')}</div>
                        </td>
                        <td className="r nowrap"><b>{num(Math.abs(m.qty))}</b> {m.unit}</td>
                        {seeSell && <td className="r nowrap">{m.unit_sell_price !== null && m.unit_sell_price !== undefined ? rupiah(m.unit_sell_price) : '–'}</td>}
                        <td className="out-note">
                          {note || (m.cancelled_at ? null : <span className="muted">–</span>)}
                          {m.cancelled_at && <> <span className="badge badge-st-batal">Dihapus</span></>}
                        </td>
                        {move && (
                          <td className="r nowrap">
                            {canCancelMove(m) && <div className="out-actions">
                              <button className="btn btn-sm" onClick={() => setModal({ type: 'edit', id: m.id })}>Ubah</button>
                              {canDelete && <button className="btn btn-sm btn-danger-o" onClick={() => remove(m)}>Hapus</button>}
                            </div>}
                          </td>
                        )}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
          {rows.length >= 1000 && <p className="muted small">Menampilkan 1.000 transaksi terbaru. Persempit tanggal atau pencarian untuk melihat yang lain.</p>}
        </>
      )}

      {modal?.type === 'edit' && <StockOutEditModal moveId={modal.id} branchId={branch.id} onClose={() => setModal(null)} onSaved={done} />}
      {modal?.type === 'out' && <StockOutModal branchId={branch.id} onClose={() => setModal(null)} onSaved={done} />}
    </div>
  )
}
