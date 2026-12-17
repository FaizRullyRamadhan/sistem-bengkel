import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase, errMsg } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { can } from '../lib/roles'
import { rupiah, tanggal, today } from '../lib/format'
import { PayBadge, PAY_STATUS, payState } from '../lib/finance'
import { PageHead, Empty, Loading, ErrorBox, useToast } from '../components/ui'
import { ReportButtons } from '../components/Preview'

export const INV_KIND = { normal: 'Invoice', asuransi: 'Tagihan asuransi', own_risk: 'Own risk' }

export function invoiceTitle(inv) {
  if (inv.number) return inv.number
  if (inv.status === 'draf') return 'Draf invoice'
  return inv.external_billing ? 'Tagihan lewat sistem asuransi' : '(tanpa nomor)'
}

export default function Invoices() {
  const { role, branch } = useAuth()
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') || 'invoice'
  const [rows, setRows] = useState(null)
  const [term, setTerm] = useState('')
  const [status, setStatus] = useState('')

  const load = useCallback(async () => {
    let q = supabase.from('invoices')
      .select('id, number, kind, status, invoice_date, due_date, total, paid_amount, pay_status, bill_to_name, plate_number, external_billing, invoice_work_orders(spk_number)')
      .eq('branch_id', branch.id).order('created_at', { ascending: false }).limit(300)
    if (status === 'draf' || status === 'batal') q = q.eq('status', status)
    else if (status === 'belum_lunas') q = q.eq('status', 'terbit').neq('pay_status', 'lunas')
    else if (status === 'terbit') q = q.eq('status', 'terbit')
    const { data } = await q
    setRows(data || [])
  }, [branch.id, status])
  useEffect(() => { if (tab === 'invoice') load() }, [load, tab])

  const t = term.trim().toLowerCase().replace(/\s/g, '')
  const shown = (rows || []).filter((r) => !t || [r.number, r.bill_to_name, r.plate_number, ...(r.invoice_work_orders || []).map((x) => x.spk_number)]
    .some((x) => x?.toLowerCase().replace(/\s/g, '').includes(t)))

  return (
    <div>
      <PageHead title="Invoice" sub="Satu invoice bisa berisi beberapa SPK untuk kendaraan yang sama" />
      <div className="seg">
        <button className={tab === 'invoice' ? 'on' : ''} onClick={() => setParams({})}>Daftar invoice</button>
        {can(role, 'editInvoices') && <button className={tab === 'siap' ? 'on' : ''} onClick={() => setParams({ tab: 'siap' })}>Siap ditagih</button>}
      </div>
      {tab === 'siap' ? <Billable onCreated={(id) => nav('/invoice/' + id)} /> : (
        <>
          <div className="filters mt">
            <input className="grow" placeholder="Cari no. invoice, no. polisi, SPK, nama…" value={term} onChange={(e) => setTerm(e.target.value)} />
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">Semua</option>
              <option value="draf">Draf</option>
              <option value="terbit">Terbit</option>
              <option value="belum_lunas">Belum lunas</option>
              <option value="batal">Batal</option>
            </select>
            {shown.length > 0 && <ReportButtons report={() => {
              const live = shown.filter((r) => r.status === 'terbit')
              const st = { draf: 'draf', terbit: 'terbit', belum_lunas: 'belum lunas', batal: 'batal' }[status]
              return {
                title: 'Daftar invoice', fileName: `invoice_${today()}`,
                subtitle: [st ? 'Status ' + st : 'Semua status', t ? `pencarian "${term.trim()}"` : '', `${shown.length} invoice terbaru`, 'per ' + tanggal(today())].filter(Boolean).join(' · '),
                columns: [{ label: 'No. Invoice' }, { label: 'Jenis' }, { label: 'Tanggal', type: 'date' }, { label: 'Jatuh tempo', type: 'date', excelOnly: true }, { label: 'Ditagihkan ke' }, { label: 'No. Polisi' }, { label: 'SPK' },
                  { label: 'Total', type: 'money' }, { label: 'Dibayar', type: 'money', excelOnly: true }, { label: 'Sisa', type: 'money', excelOnly: true }, { label: 'Status' }],
                rows: shown.map((r) => [invoiceTitle(r), INV_KIND[r.kind], r.invoice_date, r.due_date, r.bill_to_name, r.plate_number,
                  (r.invoice_work_orders || []).map((x) => x.spk_number).filter(Boolean).join(', '), Number(r.total),
                  r.status === 'terbit' ? Number(r.paid_amount) : null, r.status === 'terbit' ? Number(r.total) - Number(r.paid_amount) : null,
                  r.status === 'draf' ? 'Draf' : r.status === 'batal' ? 'Batal' : PAY_STATUS[payState(r)]]),
                totals: ['TOTAL terbit (' + live.length + ')', null, null, null, null, null, null, live.reduce((s, r) => s + Number(r.total), 0),
                  live.reduce((s, r) => s + Number(r.paid_amount), 0), live.reduce((s, r) => s + Number(r.total) - Number(r.paid_amount), 0), null],
              }
            }} />}
          </div>
          {!rows ? <Loading /> : !shown.length ? <Empty>Belum ada invoice.</Empty> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>No. Invoice</th><th>Tanggal</th><th>Ditagihkan ke</th><th>No. Polisi</th><th>SPK</th><th className="r">Total</th><th>Status</th></tr></thead>
                <tbody>
                  {shown.map((r) => (
                    <tr key={r.id} className={'clickable' + (r.status === 'batal' ? ' inactive' : '')} onClick={() => nav('/invoice/' + r.id)}>
                      <td className="nowrap">
                        <Link to={'/invoice/' + r.id} onClick={(e) => e.stopPropagation()}>{invoiceTitle(r)}</Link>
                        {r.kind !== 'normal' && <div><span className={'badge badge-kind-' + r.kind}>{INV_KIND[r.kind]}</span></div>}
                      </td>
                      <td className="nowrap">{tanggal(r.invoice_date)}</td>
                      <td>{r.bill_to_name}</td>
                      <td className="nowrap"><b className="plate">{r.plate_number}</b></td>
                      <td className="small">{(r.invoice_work_orders || []).map((x) => x.spk_number).filter(Boolean).join(', ')}</td>
                      <td className="r nowrap">{rupiah(r.total)}</td>
                      <td>{r.status === 'draf' ? <span className="badge badge-st-draf">Draf</span> : <PayBadge doc={r} />}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  )
}

// Work order Selesai/Diambil yang belum masuk invoice, dikelompokkan per kendaraan.
function Billable({ onCreated }) {
  const toast = useToast()
  const [rows, setRows] = useState(null)
  const [picked, setPicked] = useState({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    supabase.rpc('billable_work_orders').then(async ({ data, error }) => {
      if (error) return setError(errMsg(error))
      const ids = [...new Set((data || []).flatMap((r) => [r.customer_id, r.insurer_id]).filter(Boolean))]
      const { data: cs } = ids.length ? await supabase.from('customers').select('id, name').in('id', ids) : { data: [] }
      const name = Object.fromEntries((cs || []).map((c) => [c.id, c.name]))
      setRows((data || []).map((r) => ({ ...r, customer: name[r.customer_id], insurer: name[r.insurer_id] })))
    })
  }, [])

  if (error) return <ErrorBox error={error} />
  if (!rows) return <Loading />
  if (!rows.length) return <Empty>Tidak ada work order yang menunggu invoice. Work order muncul di sini setelah berstatus Selesai.</Empty>

  const byVehicle = {}
  for (const r of rows) (byVehicle[r.vehicle_id] ||= []).push(r)

  async function create(list) {
    const ids = list.filter((w) => picked[w.work_order_id] !== false).map((w) => w.work_order_id)
    if (!ids.length) return setError('Pilih minimal satu work order.')
    const ins = new Set(list.filter((w) => ids.includes(w.work_order_id)).map((w) => w.insurer_id || ''))
    if (ins.size > 1) return setError('Work order yang dipilih punya pihak penagihan berbeda (asuransi / bukan). Buat invoice terpisah.')
    setBusy(true); setError('')
    const { data, error } = await supabase.rpc('create_invoice_draft', { p_work_orders: ids })
    setBusy(false)
    if (error) return setError(errMsg(error))
    toast('Draf invoice dibuat')
    onCreated(data)
  }

  return (
    <div className="mt">
      <ErrorBox error={error} />
      {Object.values(byVehicle).map((list) => (
        <div key={list[0].vehicle_id} className="card">
          <div className="section-head tight">
            <div>
              <b className="plate">{list[0].plate_number}</b> <span className="muted">· {list[0].insurer ? `${list[0].insurer} (asuransi) · ${list[0].customer}` : list[0].customer}</span>
            </div>
            <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => create(list)}>Buat invoice</button>
          </div>
          <div className="list">
            {list.map((w) => (
              <label key={w.work_order_id} className="list-row">
                <input type="checkbox" style={{ width: 'auto' }} checked={picked[w.work_order_id] !== false}
                  onChange={(e) => setPicked({ ...picked, [w.work_order_id]: e.target.checked })} />
                <div className="grow">
                  <Link to={'/work-order/' + w.work_order_id}>{w.number}</Link> {w.is_additional && <span className="badge badge-extra">Tambahan</span>}
                  <div className="small muted">SPK {w.spk_number || '–'} · selesai {tanggal(w.finished_at)}{w.insurer && list.some((x) => x.insurer_id !== w.insurer_id) ? ' · ' + (w.insurer || 'tanpa asuransi') : ''}</div>
                </div>
                <span className="nowrap">{rupiah(w.amount)}</span>
              </label>
            ))}
          </div>
          {list.length > 1 && <p className="small muted">Semua SPK yang dicentang digabung dalam satu invoice.</p>}
        </div>
      ))}
    </div>
  )
}
