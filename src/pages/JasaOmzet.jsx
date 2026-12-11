import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { can, WO_STATUS } from '../lib/roles'
import { num, rupiah, tanggal, today } from '../lib/format'
import { PageHead, Empty, Loading, useToast } from '../components/ui'
import { ReportButtons } from '../components/Preview'
import { JASA_SELECT, JasaModal, deleteJasa } from '../components/JasaModals'

const firstOfMonth = () => today().slice(0, 8) + '01'
// Tanggal lokal (WIB di HP/PC pengguna) -> batas waktu untuk filter created_at
const dayStart = (d) => new Date(d + 'T00:00:00').toISOString()
const dayEnd = (d) => new Date(new Date(d + 'T00:00:00').getTime() + 86400000).toISOString()

// Input biaya jasa per nopol (mis. upah / borongan): dihitung sebagai modal di laporan laba.
export default function JasaOmzet() {
  const { role, branch } = useAuth()
  const toast = useToast()
  const edit = can(role, 'editJasaOmzet')
  const [from, setFrom] = useState(firstOfMonth())
  const [to, setTo] = useState(today())
  const [term, setTerm] = useState('')
  const [rows, setRows] = useState(null)
  const [missing, setMissing] = useState([])
  const [modal, setModal] = useState(null) // { entry?, wo? }

  const load = useCallback(async () => {
    const [j, w] = await Promise.all([
      supabase.from('wo_jasa').select(JASA_SELECT).eq('branch_id', branch.id)
        .gte('created_at', dayStart(from)).lt('created_at', dayEnd(to)).order('created_at', { ascending: false }).limit(2000),
      supabase.from('work_orders').select('id, number, status, spk_number, finished_at, vehicle:vehicles(plate_number, brand, model), customer:customers!work_orders_customer_id_fkey(name), wo_jasa(id)')
        .eq('branch_id', branch.id).in('status', ['selesai', 'diambil'])
        .gte('finished_at', new Date(Date.now() - 60 * 86400000).toISOString()).order('finished_at', { ascending: false }).limit(300),
    ])
    setRows(j.data || [])
    setMissing((w.data || []).filter((x) => !x.wo_jasa?.length))
  }, [branch.id, from, to])
  useEffect(() => { load() }, [load])

  const t = term.trim().toLowerCase().replace(/\s+/g, '')
  const shown = (rows || []).filter((r) => !t || [r.wo?.vehicle?.plate_number, r.wo?.number, r.wo?.spk_number, r.description]
    .some((x) => x?.toLowerCase().replace(/\s+/g, '').includes(t)))
  const total = shown.reduce((s, r) => s + Number(r.amount), 0)
  const nopol = new Set(shown.map((r) => r.work_order_id)).size
  const woOf = (x) => ({ work_order_id: x.id, number: x.number, status: x.status, plate_number: x.vehicle?.plate_number, customer_name: x.customer?.name })
  const done = () => { setModal(null); load() }

  return (
    <div>
      <PageHead title="Input Jasa" sub="Biaya jasa per nopol (mis. upah mekanik atau borongan). Dihitung sebagai modal di laporan laba; omzet jasa tetap dari estimasi. Tidak masuk tagihan (invoice).">
        {edit && <button className="btn btn-primary" onClick={() => setModal({})}>+ Input biaya jasa</button>}
      </PageHead>

      {edit && missing.length > 0 && (
        <div className="card">
          <h3 className="section-title">Sudah selesai, biaya jasa belum diinput ({missing.length})</h3>
          <p className="small muted">Kendaraan selesai dalam 60 hari terakhir yang belum punya biaya jasa. Modal jasanya masih Rp 0 sampai diinput.</p>
          <div className="list">
            {missing.slice(0, 20).map((x) => (
              <div key={x.id} className="list-row">
                <div className="grow">
                  <Link to={'/work-order/' + x.id}><b className="plate">{x.vehicle?.plate_number}</b></Link>{' '}
                  <span className="muted small">{x.number}{x.spk_number ? ' · SPK ' + x.spk_number : ''} · selesai {tanggal(x.finished_at)}</span>
                </div>
                <button className="btn btn-sm" onClick={() => setModal({ wo: woOf(x) })}>+ Input biaya jasa</button>
              </div>
            ))}
          </div>
          {missing.length > 20 && <p className="small muted">dan {missing.length - 20} lainnya.</p>}
        </div>
      )}

      <div className="filters">
        <label className="row gap small">Dari <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="row gap small">Sampai <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <input className="grow" placeholder="Cari nopol, no. WO, SPK, atau jasa…" value={term} onChange={(e) => setTerm(e.target.value)} />
        {shown.length > 0 && <ReportButtons report={() => ({
          title: 'Laporan biaya jasa', fileName: `biaya_jasa_${from}_${to}`,
          subtitle: `Diinput ${tanggal(from)} – ${tanggal(to)}` + (t ? ` · pencarian "${term.trim()}"` : ''),
          columns: [{ label: 'Diinput', type: 'date' }, { label: 'Oleh' }, { label: 'No. Polisi' }, { label: 'No. WO' }, { label: 'No. SPK', excelOnly: true }, { label: 'Status WO', excelOnly: true },
            { label: 'Jasa' }, { label: 'Catatan', excelOnly: true }, { label: 'Qty', type: 'number' }, { label: 'Harga', type: 'money' }, { label: 'Jumlah', type: 'money' }],
          rows: shown.map((r) => [r.created_at, r.creator_name, r.wo?.vehicle?.plate_number, r.wo?.number, r.wo?.spk_number, WO_STATUS[r.wo?.status],
            r.description, r.notes, Number(r.qty), Number(r.unit_price), Number(r.amount)]),
          totals: ['TOTAL (' + shown.length + ' baris)', null, null, null, null, null, null, null, null, null, total],
        })} />}
      </div>

      {!rows ? <Loading /> : (
        <>
          <div className="stat-row stat-row-3">
            <div className="stat"><b className="stat-money">{rupiah(total)}</b><span>Total jasa ({shown.length} baris)</span></div>
            <div className="stat"><b>{nopol}</b><span>Nopol</span></div>
            <div className="stat"><b>{missing.length}</b><span>Selesai, jasa belum diinput</span></div>
          </div>
          <p className="small muted">Daftar ini menurut tanggal input. Di laporan omzet & laba, biaya jasa dihitung sebagai modal pada tanggal work order <b>Selesai</b>.</p>
          {!shown.length ? <Empty>{t ? 'Tidak ada jasa yang cocok.' : 'Belum ada jasa yang diinput di periode ini.'}</Empty> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Diinput</th><th>Nopol</th><th>Jasa</th><th className="r">Qty</th><th className="r">Harga</th><th className="r">Jumlah</th>{edit && <th />}</tr></thead>
                <tbody>
                  {shown.map((r) => (
                    <tr key={r.id}>
                      <td className="nowrap">{tanggal(r.created_at)}<div className="small muted">{r.creator_name || ''}</div></td>
                      <td className="nowrap"><Link to={'/work-order/' + r.work_order_id}><b className="plate">{r.wo?.vehicle?.plate_number}</b></Link>
                        <div className="small muted">{r.wo?.number} · {WO_STATUS[r.wo?.status]}</div></td>
                      <td>{r.description}{r.notes && <div className="small muted">{r.notes}</div>}</td>
                      <td className="r">{num(r.qty)}</td>
                      <td className="r nowrap">{rupiah(r.unit_price)}</td>
                      <td className="r nowrap"><b>{rupiah(r.amount)}</b></td>
                      {edit && (
                        <td className="r nowrap">
                          <button className="btn btn-sm" onClick={() => setModal({ entry: r })}>Ubah</button>
                          <button className="btn btn-sm btn-danger-o" onClick={async () => { if (await deleteJasa(r, toast)) load() }}>Hapus</button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      {modal && <JasaModal entry={modal.entry} wo={modal.wo} branchId={branch.id} onClose={() => setModal(null)} onSaved={done} />}
    </div>
  )
}
