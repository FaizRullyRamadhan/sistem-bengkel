import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { can, EST_STATUS, WO_STATUS } from '../lib/roles'
import { likeTerm, rupiah, tanggal, today } from '../lib/format'
import { PageHead, Empty, Loading, StatusBadge } from '../components/ui'
import { ReportButtons } from '../components/Preview'

const DONE = ['selesai', 'diambil'] // status work order: kendaraan sudah selesai

export default function Estimates() {
  const { role } = useAuth()
  const [status, setStatus] = useState('')
  const [term, setTerm] = useState('')
  const [rows, setRows] = useState(null)
  const [showDone, setShowDone] = useState(false)
  const seePrice = can(role, 'viewSellPrice')

  useEffect(() => {
    const h = setTimeout(async () => {
      let q = supabase.from('estimates')
        .select('id, number, revision, status, subtotal, discount_total, total, estimate_date, work_order_id, is_additional, vehicle:vehicles(plate_number, brand, model), customer:customers!estimates_customer_id_fkey(name), insurer:customers!estimates_insurer_id_fkey(name), work_order:work_orders!estimates_work_order_id_fkey(status)')
        .eq('is_latest', true).order('created_at', { ascending: false }).limit(showDone ? 100 : 300)
      if (status) q = q.eq('status', status)
      if (term.trim()) {
        const { data: vs } = await supabase.from('vehicles').select('id').ilike('plate_number', likeTerm(term.replace(/\s+/g, '%')))
        const ids = (vs || []).map((v) => v.id)
        q = ids.length ? q.or(`number.ilike.${likeTerm(term)},vehicle_id.in.(${ids.join(',')})`) : q.ilike('number', likeTerm(term))
      }
      const { data } = await q
      // Kendaraan yang work order-nya sudah Selesai / Diambil tidak ditampilkan, kecuali dicentang
      setRows((data || []).filter((e) => showDone || !DONE.includes(e.work_order?.status)).slice(0, 100))
    }, 250)
    return () => clearTimeout(h)
  }, [status, term, showDone])

  return (
    <div>
      <PageHead title="Estimasi" sub="Penawaran harga sparepart dan jasa">
        {can(role, 'editEstimates') && <Link className="btn btn-primary" to="/estimasi/baru">+ Estimasi</Link>}
      </PageHead>
      <div className="filters">
        <input className="grow" placeholder="Cari no. estimasi atau no. polisi…" value={term} onChange={(e) => setTerm(e.target.value)} />
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Semua status</option>
          {Object.entries(EST_STATUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <label className="check"><input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Tampilkan kendaraan yang sudah selesai</label>
        {rows?.length > 0 && <ReportButtons report={() => ({
          title: 'Daftar estimasi', fileName: `daftar_estimasi_${today()}`,
          subtitle: [status ? 'Status ' + EST_STATUS[status] : 'Semua status', showDone ? 'termasuk kendaraan selesai' : 'kendaraan yang masih dikerjakan',
            term.trim() ? `pencarian "${term.trim()}"` : '', 'per ' + tanggal(today())].filter(Boolean).join(' · '),
          columns: [{ label: 'Tanggal', type: 'date' }, { label: 'No. Estimasi' }, { label: 'Revisi', type: 'number', excelOnly: true }, { label: 'No. Polisi' },
            { label: 'Kendaraan', excelOnly: true }, { label: 'Pelanggan' }, { label: 'Asuransi' }, { label: 'Tambahan', excelOnly: true },
            ...(seePrice ? [{ label: 'Subtotal', type: 'money', excelOnly: true }, { label: 'Diskon', type: 'money', excelOnly: true }, { label: 'Total', type: 'money' }] : []),
            { label: 'Status' }, { label: 'Work order', excelOnly: true }],
          rows: rows.map((e) => [e.estimate_date, e.number, e.revision || 0, e.vehicle?.plate_number, [e.vehicle?.brand, e.vehicle?.model].filter(Boolean).join(' '),
            e.customer?.name, e.insurer?.name, e.is_additional ? 'Ya' : '',
            ...(seePrice ? [Number(e.subtotal), Number(e.discount_total), Number(e.total)] : []),
            EST_STATUS[e.status] || e.status, e.work_order ? WO_STATUS[e.work_order.status] : '']),
          totals: seePrice ? ['TOTAL', rows.length + ' estimasi', null, null, null, null, null, null,
            rows.reduce((s, e) => s + Number(e.subtotal), 0), rows.reduce((s, e) => s + Number(e.discount_total), 0), rows.reduce((s, e) => s + Number(e.total), 0), null, null] : null,
        })} />}
      </div>
      {!rows ? <Loading /> : !rows.length ? <Empty>{showDone || term.trim() || status ? 'Tidak ada estimasi yang cocok.' : 'Belum ada estimasi untuk kendaraan yang masih dikerjakan.'}</Empty> : (
        <div className="list">
          {rows.map((e) => (
            <Link key={e.id} to={`/estimasi/${e.id}`} className="list-row">
              <strong className="plate">{e.vehicle?.plate_number}</strong>
              <div className="grow">
                {e.is_additional && <span className="badge badge-extra">Tambahan</span>} {e.number}{e.revision > 0 && <span className="muted"> · Rev {e.revision}</span>}
                <div className="muted small">{tanggal(e.estimate_date)} · {e.customer?.name}{e.insurer ? ' · ' + e.insurer.name : ''}</div>
              </div>
              {seePrice && <span className="nowrap">{rupiah(e.total)}</span>}
              {e.work_order && DONE.includes(e.work_order.status) && <span className={"badge badge-st-" + e.work_order.status}>{WO_STATUS[e.work_order.status]}</span>}
              <StatusBadge status={e.status} labels={EST_STATUS} />
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
