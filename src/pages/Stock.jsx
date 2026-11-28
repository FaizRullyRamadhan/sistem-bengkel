import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { can } from '../lib/roles'
import { num, rupiah } from '../lib/format'
import { PageHead, Empty, Loading } from '../components/ui'
import { StockInModal, StockOutModal } from '../components/StockModals'

export default function Stock() {
  const { role, branch } = useAuth()
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const lowOnly = params.get('filter') === 'minimum'
  const [term, setTerm] = useState('')
  const [parts, setParts] = useState(null)
  const [batches, setBatches] = useState([])
  const [modal, setModal] = useState(null) // 'in' | 'out'

  const load = useCallback(async () => {
    const [p, b] = await Promise.all([
      supabase.from('parts').select('id, code, name, brand, category, unit, min_stock').eq('is_active', true).order('name').limit(1000),
      supabase.from('stock_batches').select('part_id, qty_remaining, buy_price').eq('branch_id', branch.id).gt('qty_remaining', 0),
    ])
    setParts(p.data || [])
    setBatches(b.data || [])
  }, [branch.id])
  useEffect(() => { load() }, [load])

  const edit = can(role, 'editStock')
  if (!parts) return <Loading />

  const agg = {}
  for (const b of batches) {
    const a = (agg[b.part_id] ||= { qty: 0, value: 0, n: 0 })
    a.qty += Number(b.qty_remaining); a.value += Number(b.qty_remaining) * Number(b.buy_price); a.n += 1
  }
  const isLow = (p) => (agg[p.id]?.qty || 0) <= Number(p.min_stock) && Number(p.min_stock) > 0
  const lowCount = parts.filter(isLow).length
  const totalValue = Object.values(agg).reduce((s, a) => s + a.value, 0)
  const t = term.trim().toLowerCase()
  const rows = parts.filter((p) => (!lowOnly || isLow(p)) &&
    (!t || [p.name, p.code, p.brand, p.category].some((x) => x?.toLowerCase().includes(t))))

  return (
    <div>
      <PageHead title="Stok Sparepart" sub="Setiap barang masuk menjadi batch dengan harga beli & jual sendiri">
        {edit && <button className="btn" onClick={() => setModal('out')}>− Barang keluar</button>}
        {edit && <button className="btn btn-primary" onClick={() => setModal('in')}>+ Barang masuk</button>}
      </PageHead>

      <div className="stat-row stat-row-3">
        <div className="stat"><b>{num(Object.keys(agg).length)}</b><span>Jenis sparepart ada stok</span></div>
        <button className={'stat stat-nospk' + (lowOnly ? ' on' : '')} onClick={() => setParams(lowOnly ? {} : { filter: 'minimum' })}>
          <b>{lowCount}</b><span>Di bawah stok minimum</span>
        </button>
        <div className="stat"><b className="stat-money">{rupiah(totalValue)}</b><span>Nilai stok (harga beli)</span></div>
      </div>

      <div className="filters">
        <input className="grow" placeholder="Cari nama, kode, merek, kategori…" value={term} onChange={(e) => setTerm(e.target.value)} />
        {lowOnly && <button className="btn btn-sm" onClick={() => setParams({})}>Tampilkan semua</button>}
      </div>

      {!rows.length ? <Empty>{lowOnly ? 'Tidak ada sparepart di bawah stok minimum.' : 'Belum ada sparepart. Tambahkan di Katalog Sparepart.'}</Empty> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Kode</th><th>Nama</th><th className="r">Stok</th><th className="r">Min</th><th className="r">Batch</th><th className="r">Nilai stok</th></tr></thead>
            <tbody>
              {rows.map((p) => {
                const a = agg[p.id] || { qty: 0, value: 0, n: 0 }
                return (
                  <tr key={p.id} className="clickable" onClick={() => nav('/stok/' + p.id)}>
                    <td className="nowrap">{p.code}</td>
                    <td><Link to={'/stok/' + p.id} onClick={(e) => e.stopPropagation()}>{p.name}</Link>{p.brand && <span className="muted small"> · {p.brand}</span>}</td>
                    <td className={'r nowrap ' + (isLow(p) ? 'stock-low' : '')}>{num(a.qty)} {p.unit}</td>
                    <td className="r">{num(p.min_stock)}</td>
                    <td className="r">{a.n}</td>
                    <td className="r nowrap">{rupiah(a.value)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {modal === 'in' && <StockInModal onClose={() => setModal(null)} onSaved={() => { setModal(null); load() }} />}
      {modal === 'out' && <StockOutModal onClose={() => setModal(null)} onSaved={() => { setModal(null); load() }} />}
    </div>
  )
}

// Jumlah sparepart di bawah stok minimum (untuk peringatan di papan antrian).
export async function countLowStock(branchId) {
  const [p, b] = await Promise.all([
    supabase.from('parts').select('id, min_stock').eq('is_active', true).gt('min_stock', 0),
    supabase.rpc('get_part_stock', { p_branch: branchId }),
  ])
  const qty = {}
  for (const r of b.data || []) qty[r.part_id] = Number(r.qty)
  return (p.data || []).filter((x) => (qty[x.id] || 0) <= Number(x.min_stock)).length
}
