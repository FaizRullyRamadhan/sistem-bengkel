import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { can } from '../lib/roles'
import { num, rupiah, tanggal, today } from '../lib/format'
import { PageHead, Empty, Loading } from '../components/ui'
import { ReportButtons } from '../components/Preview'
import { CATEGORY, CategoryTag, ItemModal, StockInModal, StockOutModal, fetchItemStock } from '../components/StockModals'

export default function Stock() {
  const { role, branch } = useAuth()
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const lowOnly = params.get('filter') === 'minimum'
  const cat = params.get('kategori') || ''
  const [term, setTerm] = useState('')
  const [items, setItems] = useState(null)
  const [batches, setBatches] = useState([])
  const [noBuy, setNoBuy] = useState([]) // batch yang harga belinya belum diisi
  const [showInactive, setShowInactive] = useState(false)
  const [modal, setModal] = useState(null) // 'in' | 'out' | 'new'

  const canBuy = can(role, 'viewBuyPrice')

  const load = useCallback(async () => {
    let q = supabase.from('stock_items').select('*').order('name').limit(2000)
    if (!showInactive) q = q.eq('is_active', true)
    const [p, b, nb] = await Promise.all([
      q,
      canBuy
        ? supabase.from('stock_batches').select('item_id, qty_remaining, buy_price').eq('branch_id', branch.id).gt('qty_remaining', 0)
        : supabase.rpc('stock_batch_list', { p_branch: branch.id, p_item: null, p_only_available: true }), // tanpa harga beli
      canBuy
        ? supabase.from('stock_batches').select('id, item_id, batch_code, item:stock_items(name)').eq('branch_id', branch.id).is('buy_price', null).order('received_at').limit(200)
        : Promise.resolve({ data: [] }),
    ])
    setItems(p.data || [])
    setBatches(b.data || [])
    setNoBuy(nb.data || [])
  }, [branch.id, showInactive, canBuy])
  useEffect(() => { load() }, [load])

  const move = can(role, 'moveStock')
  if (!items) return <Loading />

  const agg = {}
  for (const b of batches) {
    const a = (agg[b.item_id] ||= { qty: 0, value: 0, n: 0 })
    a.qty += Number(b.qty_remaining); a.value += Number(b.qty_remaining) * Number(b.buy_price); a.n += 1
  }
  const isLow = (p) => Number(p.min_stock) > 0 && (agg[p.id]?.qty || 0) <= Number(p.min_stock)
  const inCat = items.filter((p) => !cat || p.category === cat)
  const lowCount = inCat.filter(isLow).length
  const totalValue = inCat.reduce((s, p) => s + (agg[p.id]?.value || 0), 0)
  const t = term.trim().toLowerCase()
  const rows = inCat.filter((p) => (!lowOnly || isLow(p)) &&
    (!t || [p.name, p.code, p.brand].some((x) => x?.toLowerCase().includes(t))))
  const setParam = (k, v) => { const n = new URLSearchParams(params); if (v) n.set(k, v); else n.delete(k); setParams(n) }

  return (
    <div>
      <PageHead title="Gudang" sub={"Stok sparepart & material. Setiap barang masuk menjadi batch dengan harga beli" + (can(role, "viewSellPrice") ? " & jual" : "") + " sendiri."}>
        <Link className="btn" to="/stok/keluar">Riwayat barang keluar</Link>
        {move && <button className="btn" onClick={() => setModal('new')}>+ Barang baru</button>}
        {move && <button className="btn" onClick={() => setModal('out')}>− Barang keluar</button>}
        {move && <button className="btn btn-primary" onClick={() => setModal('in')}>+ Barang masuk</button>}
      </PageHead>

      <div className="seg">
        <button className={!cat ? 'on' : ''} onClick={() => setParam('kategori', '')}>Semua</button>
        {Object.entries(CATEGORY).map(([k, l]) => <button key={k} className={cat === k ? 'on' : ''} onClick={() => setParam('kategori', k)}>{l}</button>)}
      </div>

      <div className="stat-row stat-row-3 mt">
        <div className="stat"><b>{num(inCat.filter((p) => agg[p.id]?.qty > 0).length)}</b><span>Jenis barang ada stok</span></div>
        <button className={'stat stat-nospk' + (lowOnly ? ' on' : '')} onClick={() => setParam('filter', lowOnly ? '' : 'minimum')}>
          <b>{lowCount}</b><span>Di bawah stok minimum</span>
        </button>
        {canBuy
          ? <div className="stat"><b className="stat-money">{rupiah(totalValue)}</b><span>Nilai stok (harga beli)</span></div>
          : <div className="stat"><b>{num(inCat.reduce((s, p) => s + (agg[p.id]?.n || 0), 0))}</b><span>Batch yang masih ada</span></div>}
      </div>

      {noBuy.length > 0 && (
        <div className="alert alert-info">
          <b>{noBuy.length} batch belum ada harga beli</b>{can(role, 'editBuyPrice') ? ' (isi lewat Ubah harga di kartu stok)' : ' (diisi Gudang atau Finance)'}:{' '}
          {noBuy.slice(0, 8).map((x, i) => (
            <span key={x.id}>{i > 0 && ', '}<Link to={'/stok/' + x.item_id}>{x.item?.name || 'Barang'}</Link> <span className="muted small">{x.batch_code}</span></span>
          ))}
          {noBuy.length > 8 && <span className="muted"> dan {noBuy.length - 8} lainnya</span>}.
          <div className="small muted">Selama harga beli kosong, modal barang itu dihitung Rp 0 di laporan laba.</div>
        </div>
      )}

      <div className="filters">
        <input className="grow" placeholder="Cari nama, kode, merek…" value={term} onChange={(e) => setTerm(e.target.value)} />
        <label className="check"><input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Tampilkan nonaktif</label>
        {lowOnly && <button className="btn btn-sm" onClick={() => setParam('filter', '')}>Tampilkan semua</button>}
        {rows.length > 0 && <ReportButtons report={() => ({
          title: 'Daftar stok gudang', fileName: `gudang_${today()}`,
          subtitle: [cat ? CATEGORY[cat] : 'Semua kategori', lowOnly ? 'di bawah stok minimum' : '', t ? `pencarian "${term.trim()}"` : '', 'per ' + tanggal(today())].filter(Boolean).join(' · '),
          columns: [{ label: 'Kode' }, { label: 'Nama' }, { label: 'Merek' }, { label: 'Kategori' }, { label: 'Stok', type: 'number' }, { label: 'Satuan' },
            { label: 'Min', type: 'number' }, { label: 'Batch', type: 'number' }, ...(canBuy ? [{ label: 'Nilai stok (harga beli)', type: 'money' }] : []), { label: 'Aktif', excelOnly: true }],
          rows: rows.map((p) => {
            const a = agg[p.id] || { qty: 0, value: 0, n: 0 }
            return [p.code, p.name, p.brand, CATEGORY[p.category] || p.category, a.qty, p.unit, Number(p.min_stock), a.n, ...(canBuy ? [a.value] : []), p.is_active ? 'Ya' : 'Tidak']
          }),
          totals: canBuy ? ['TOTAL', rows.length + ' barang', null, null, null, null, null, null, rows.reduce((s, p) => s + (agg[p.id]?.value || 0), 0), null] : null,
        })} />}
      </div>

      {!rows.length ? (
        <Empty>{lowOnly ? 'Tidak ada barang di bawah stok minimum.' : t ? 'Tidak ada barang yang cocok.' : (move ? 'Belum ada barang di gudang. Tekan "+ Barang masuk" lalu "+ Barang baru" untuk mulai mengisi stok.' : 'Belum ada barang di gudang.')}</Empty>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Kode</th><th>Nama</th><th>Kategori</th><th className="r">Stok</th><th className="r">Min</th><th className="r">Batch</th>{canBuy && <th className="r">Nilai stok</th>}</tr></thead>
            <tbody>
              {rows.map((p) => {
                const a = agg[p.id] || { qty: 0, value: 0, n: 0 }
                return (
                  <tr key={p.id} className={'clickable' + (p.is_active ? '' : ' inactive')} onClick={() => nav('/stok/' + p.id)}>
                    <td className="nowrap">{p.code}</td>
                    <td><Link to={'/stok/' + p.id} onClick={(e) => e.stopPropagation()}>{p.name}</Link>{p.brand && <span className="muted small"> · {p.brand}</span>}</td>
                    <td><CategoryTag category={p.category} /></td>
                    <td className={'r nowrap ' + (isLow(p) ? 'stock-low' : '')}>{num(a.qty)} {p.unit}</td>
                    <td className="r">{num(p.min_stock)}</td>
                    <td className="r">{a.n}</td>
                    {canBuy && <td className="r nowrap">{rupiah(a.value)}</td>}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {modal === 'new' && <ItemModal item={{ category: cat || 'sparepart' }} onClose={() => setModal(null)} onSaved={(it) => { setModal(null); nav('/stok/' + it.id) }} />}
      {modal === 'in' && <StockInModal branchId={branch.id} onClose={() => setModal(null)} onSaved={() => { setModal(null); load() }} />}
      {modal === 'out' && <StockOutModal branchId={branch.id} onClose={() => setModal(null)} onSaved={() => { setModal(null); load() }} />}
    </div>
  )
}

// Jumlah barang di bawah stok minimum (untuk peringatan di papan antrian).
export async function countLowStock(branchId) {
  const [p, qty] = await Promise.all([
    supabase.from('stock_items').select('id, min_stock').eq('is_active', true).gt('min_stock', 0),
    fetchItemStock(branchId),
  ])
  return (p.data || []).filter((x) => (qty[x.id] || 0) <= Number(x.min_stock)).length
}
