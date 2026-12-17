import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { can } from '../lib/roles'
import { rupiah, tanggal, today } from '../lib/format'
import { PayBadge, PAY_STATUS, payState, daysUntil } from '../lib/finance'
import { PageHead, Empty, Loading } from '../components/ui'
import { ReportButtons } from '../components/Preview'

export default function Purchases() {
  const { role, branch } = useAuth()
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const status = params.get('status') || ''
  const supplierId = params.get('supplier') || ''
  const [rows, setRows] = useState(null)
  const [suppliers, setSuppliers] = useState([])
  const [debt, setDebt] = useState([])

  const setParam = (k, v) => { const p = new URLSearchParams(params); if (v) p.set(k, v); else p.delete(k); setParams(p) }

  const load = useCallback(async () => {
    let q = supabase.from('purchases').select('*, supplier:suppliers(name)').eq('branch_id', branch.id)
      .order('purchase_date', { ascending: false }).order('created_at', { ascending: false }).limit(300)
    if (supplierId) q = q.eq('supplier_id', supplierId)
    if (status === 'belum_lunas') q = q.eq('is_cancelled', false).neq('pay_status', 'lunas')
    const [r, d] = await Promise.all([
      q,
      supabase.from('purchases').select('total, paid_amount, due_date, pay_status').eq('branch_id', branch.id)
        .eq('is_cancelled', false).neq('pay_status', 'lunas'),
    ])
    setRows(r.data || []); setDebt(d.data || [])
  }, [branch.id, status, supplierId])
  useEffect(() => { load() }, [load])
  useEffect(() => { supabase.from('suppliers').select('id, name').order('name').then(({ data }) => setSuppliers(data || [])) }, [])

  if (!rows) return <Loading />
  const sisa = (x) => Number(x.total) - Number(x.paid_amount)
  const totalDebt = debt.reduce((s, x) => s + sisa(x), 0)
  const soon = debt.filter((x) => x.due_date && daysUntil(x.due_date) >= 0 && daysUntil(x.due_date) <= 7)
  const late = debt.filter((x) => payState(x) === 'terlambat')

  return (
    <div>
      <PageHead title="Pembelian & Hutang" sub="Nota pembelian dari supplier. Barangnya otomatis masuk gudang sebagai batch baru.">
        <Link className="btn" to="/supplier">Supplier</Link>
        {can(role, 'editPurchases') && <Link className="btn btn-primary" to="/pembelian/baru">+ Pembelian</Link>}
      </PageHead>

      <div className="stat-row stat-row-3">
        <button className={'stat' + (status === 'belum_lunas' ? ' on' : '')} onClick={() => setParam('status', status ? '' : 'belum_lunas')}>
          <b className="stat-money">{rupiah(totalDebt)}</b><span>Total hutang ({debt.length} nota)</span>
        </button>
        <div className="stat stat-nospk"><b className="stat-money">{rupiah(soon.reduce((s, x) => s + sisa(x), 0))}</b><span>Jatuh tempo ≤ 7 hari ({soon.length})</span></div>
        <div className={'stat' + (late.length ? ' stat-late' : '')}><b className="stat-money">{rupiah(late.reduce((s, x) => s + sisa(x), 0))}</b><span>Terlambat ({late.length})</span></div>
      </div>

      <div className="filters">
        <select value={supplierId} onChange={(e) => setParam('supplier', e.target.value)}>
          <option value="">Semua supplier</option>
          {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select value={status} onChange={(e) => setParam('status', e.target.value)}>
          <option value="">Semua status</option>
          <option value="belum_lunas">Belum lunas</option>
        </select>
        {rows.length > 0 && <ReportButtons report={() => {
          const live = rows.filter((p) => !p.is_cancelled)
          const sup = suppliers.find((x) => x.id === supplierId)?.name
          return {
            title: 'Daftar pembelian', fileName: `pembelian_${today()}`,
            subtitle: [sup ? 'Supplier ' + sup : 'Semua supplier', status === 'belum_lunas' ? 'belum lunas' : 'semua status', `${rows.length} nota terbaru`, 'per ' + tanggal(today())].join(' · '),
            columns: [{ label: 'No. Pembelian' }, { label: 'No. Nota supplier' }, { label: 'Tanggal', type: 'date' }, { label: 'Supplier' }, { label: 'Bayar' }, { label: 'Jatuh tempo', type: 'date' },
              { label: 'Total', type: 'money' }, { label: 'Dibayar', type: 'money' }, { label: 'Sisa', type: 'money' }, { label: 'Status' }],
            rows: rows.map((p) => [p.number, p.supplier_invoice_no, p.purchase_date, p.supplier?.name, p.payment_term === 'tempo' ? 'Tempo' : 'Tunai', p.due_date,
              Number(p.total), p.is_cancelled ? null : Number(p.paid_amount), p.is_cancelled ? null : sisa(p), p.is_cancelled ? 'Batal' : PAY_STATUS[payState(p)] || payState(p)]),
            totals: ['TOTAL (tanpa yang batal)', null, null, null, null, null, live.reduce((s, p) => s + Number(p.total), 0), live.reduce((s, p) => s + Number(p.paid_amount), 0), live.reduce((s, p) => s + sisa(p), 0), null],
          }
        }} />}
      </div>

      {!rows.length ? <Empty>Belum ada pembelian.</Empty> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>No. Pembelian</th><th>Tanggal</th><th>Supplier</th><th>Bayar</th><th>Jatuh tempo</th><th className="r">Total</th><th className="r">Sisa</th><th>Status</th></tr></thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id} className={'clickable' + (p.is_cancelled ? ' inactive' : '')} onClick={() => nav('/pembelian/' + p.id)}>
                  <td className="nowrap"><Link to={'/pembelian/' + p.id} onClick={(e) => e.stopPropagation()}>{p.number}</Link>
                    {p.supplier_invoice_no && <div className="muted small">Nota {p.supplier_invoice_no}</div>}</td>
                  <td className="nowrap">{tanggal(p.purchase_date)}</td>
                  <td>{p.supplier?.name}</td>
                  <td>{p.payment_term === 'tempo' ? 'Tempo' : 'Tunai'}</td>
                  <td className="nowrap">{p.due_date ? tanggal(p.due_date) : '–'}</td>
                  <td className="r nowrap">{rupiah(p.total)}</td>
                  <td className="r nowrap">{p.is_cancelled ? '–' : rupiah(sisa(p))}</td>
                  <td><PayBadge doc={p} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
