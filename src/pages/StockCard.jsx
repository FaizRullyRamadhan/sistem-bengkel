import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { can } from '../lib/roles'
import { num, rupiah, tanggal, tanggalJam, today } from '../lib/format'
import { PageHead, Empty, Loading, useToast } from '../components/ui'
import { ReportButtons } from '../components/Preview'
import { DeleteButton } from '../components/DeleteButton'
import { MOVE_LABEL, CATEGORY, ItemModal, StockInModal, StockOutModal, StockInEditModal, StockOutEditModal, BatchPriceModal, canCancelMove, canEditStockIn, cancelStockOut } from '../components/StockModals'

// Barang dari supplier yang dicatat Gudang dan belum ditarik Finance ke nota pembelian
const moveLabel = (m) => (m.movement_type === 'masuk_pembelian' && !m.ref_table ? 'Pembelian (belum masuk nota)' : MOVE_LABEL[m.movement_type] || m.movement_type)
const SOURCE_LABEL = { pembelian: 'Pembelian', retur: 'Retur', saldo_awal: 'Stok awal', penyesuaian: 'Penyesuaian', transfer: 'Transfer' }

// Kartu stok: daftar batch + riwayat masuk/keluar dengan saldo berjalan.
export default function StockCard() {
  const { id } = useParams()
  const { role, branch } = useAuth()
  const toast = useToast()
  const [item, setItem] = useState(null)
  const [batches, setBatches] = useState(null)
  const [moves, setMoves] = useState([])
  const [showEmpty, setShowEmpty] = useState(false)
  const [modal, setModal] = useState(null) // {type:'in'|'out'|'price'|'edit'|'edit-in'|'edit-out', batch?, move?}
  const nav = useNavigate()

  const canBuy = can(role, 'viewBuyPrice')

  const load = useCallback(async () => {
    const [p, b, m] = await Promise.all([
      supabase.from('stock_items').select('*').eq('id', id).single(),
      canBuy
        ? supabase.from('stock_batches').select('*').eq('item_id', id).eq('branch_id', branch.id).order('received_at')
        : supabase.rpc('stock_batch_list', { p_branch: branch.id, p_item: id }), // tanpa harga beli
      canBuy
        ? supabase.from('stock_movements').select('*, batch:stock_batches(batch_code)')
          .eq('item_id', id).eq('branch_id', branch.id).order('created_at').limit(1000)
        : supabase.rpc('stock_move_list', { p_branch: branch.id, p_item: id }),
    ])
    setItem(p.data)
    setBatches(b.data || [])
    setMoves(m.data || [])
  }, [id, branch.id, canBuy])
  useEffect(() => { load() }, [load])

  if (!item || !batches) return <Loading />
  const edit = can(role, 'editStock')       // ubah data barang
  const editSell = can(role, 'editSellPrice') // ubah harga jual batch (Gudang tidak)
  const move = can(role, 'moveStock')       // barang masuk / keluar
  const canCancel = can(role, 'cancelStockOut') // batalkan barang keluar
  const editBuy = can(role, 'editBuyPrice') // ubah harga beli (modal) batch
  const seeSell = can(role, 'viewSellPrice') // Gudang tidak melihat harga jual sama sekali
  const priceBtn = editBuy || (editSell && seeSell)
  const editPurchase = can(role, 'editPurchases')
  const batchActions = priceBtn || move
  const total = batches.reduce((s, b) => s + Number(b.qty_remaining), 0)
  const value = batches.reduce((s, b) => s + Number(b.qty_remaining) * Number(b.buy_price), 0)
  const shown = batches.filter((b) => showEmpty || Number(b.qty_remaining) > 0)
  let saldo = 0
  const rows = moves.map((m) => ({ ...m, saldo: (saldo += Number(m.qty)) })).reverse()
  const low = Number(item.min_stock) > 0 && total <= Number(item.min_stock)
  const done = () => { setModal(null); load() }

  async function cancel(m) {
    if (await cancelStockOut({ ...m, item_name: item.name, unit: item.unit }, toast)) load()
  }

  return (
    <div>
      <p className="small"><Link to="/stok">← Gudang</Link></p>
      <PageHead title={<>{item.name}{!item.is_active && <span className="muted"> (nonaktif)</span>}</>}
        sub={[CATEGORY[item.category], item.code, item.brand, item.notes].filter(Boolean).join(' · ')}>
        <DeleteButton table="stock_items" id={item.id} onDone={(r) => (r === 'deleted' ? nav('/stok', { replace: true }) : load())} />
        {edit && <button className="btn" onClick={() => setModal({ type: 'edit' })}>Ubah barang</button>}
        {move && <button className="btn" onClick={() => setModal({ type: 'out' })}>− Barang keluar</button>}
        {move && <button className="btn btn-primary" onClick={() => setModal({ type: 'in' })}>+ Barang masuk</button>}
      </PageHead>

      <div className="stat-row stat-row-3">
        <div className={'stat' + (low ? ' stat-nospk' : '')}><b className={low ? 'stock-low' : ''}>{num(total)} {item.unit}</b><span>Stok sekarang (min {num(item.min_stock)})</span></div>
        <div className="stat"><b>{batches.filter((b) => Number(b.qty_remaining) > 0).length}</b><span>Batch yang masih ada</span></div>
        {canBuy
          ? <div className="stat"><b className="stat-money">{rupiah(value)}</b><span>Nilai stok (harga beli)</span></div>
          : <div className="stat"><b>{batches.length}</b><span>Batch seluruhnya</span></div>}
      </div>

      <div className="section-head">
        <h2>Batch</h2>
        <label className="check small"><input type="checkbox" checked={showEmpty} onChange={(e) => setShowEmpty(e.target.checked)} /> Tampilkan batch yang sudah habis</label>
      </div>
      {!shown.length ? <Empty>Belum ada stok untuk barang ini.</Empty> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Batch</th><th>Masuk</th><th>Asal</th><th className="r">Masuk</th><th className="r">Sisa</th>{canBuy && <th className="r">Harga beli</th>}{seeSell && <th className="r">Harga jual</th>}{batchActions && <th />}</tr></thead>
            <tbody>
              {shown.map((b) => (
                <tr key={b.id} className={Number(b.qty_remaining) > 0 ? '' : 'inactive'}>
                  <td className="nowrap">{b.batch_code || '–'}</td>
                  <td className="nowrap">{tanggal(b.received_at)}</td>
                  <td>{SOURCE_LABEL[b.source] || b.source}</td>
                  <td className="r">{num(b.qty_in)}</td>
                  <td className="r"><b>{num(b.qty_remaining)}</b></td>
                  {canBuy && <td className="r nowrap">{b.buy_price === null ? <span className="warn-text small">Belum diisi</span> : rupiah(b.buy_price)}</td>}
                  {seeSell && <td className="r nowrap">{rupiah(b.sell_price)}</td>}
                  {batchActions && (
                    <td className="r nowrap">
                      {priceBtn && <button className="btn btn-sm" onClick={() => setModal({ type: 'price', batch: b })}>Ubah harga</button>}
                      {move && Number(b.qty_remaining) > 0 && <button className="btn btn-sm" onClick={() => setModal({ type: 'out', batch: b })}>Keluar</button>}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="section-head">
        <h2>Kartu stok</h2>
        {rows.length > 0 && <div className="row gap"><ReportButtons report={() => ({
          title: 'Kartu stok ' + item.name, fileName: `kartu_stok_${(item.code || item.name).replace(/[^\w-]+/g, '_')}_${today()}`,
          subtitle: [CATEGORY[item.category], item.code, item.unit && 'satuan ' + item.unit, 'per ' + tanggal(today())].filter(Boolean).join(' · '),
          columns: [{ label: 'Waktu' }, { label: 'Jenis' }, { label: 'Batch' }, { label: 'Keterangan' }, { label: 'Masuk', type: 'number' }, { label: 'Keluar', type: 'number' }, { label: 'Saldo', type: 'number' }],
          // urut dari yang lama ke yang baru supaya saldo berjalan terbaca seperti buku stok
          rows: [...rows].reverse().map((m) => [tanggalJam(m.created_at), moveLabel(m), m.batch?.batch_code,
            (m.notes || '') + (m.cancelled_at ? ' (dibatalkan)' : ''), Number(m.qty) > 0 ? Number(m.qty) : null, Number(m.qty) < 0 ? -Number(m.qty) : null, m.saldo]),
        })} /></div>}
      </div>
      {!rows.length ? <Empty>Belum ada riwayat.</Empty> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Waktu</th><th>Jenis</th><th>Batch</th><th>Keterangan</th><th className="r">Masuk</th><th className="r">Keluar</th><th className="r">Saldo</th>{(move || editPurchase) && <th />}</tr></thead>
            <tbody>
              {rows.map((m) => (
                <tr key={m.id} className={m.cancelled_at ? 'inactive' : ''}>
                  <td className="nowrap">{tanggalJam(m.created_at)}</td>
                  <td>{moveLabel(m)}</td>
                  <td className="nowrap">{m.batch?.batch_code || '–'}</td>
                  <td>
                    {m.work_order_id ? <Link to={'/work-order/' + m.work_order_id}>{m.notes || 'Work order'}</Link> : (m.notes || '')}
                    {m.cancelled_at && <> <span className="badge badge-st-batal">Dibatalkan</span></>}
                    {seeSell && m.movement_type === 'keluar_work_order' && m.unit_sell_price !== null && <div className="small muted">Harga jual {rupiah(m.unit_sell_price)} / {item.unit}</div>}
                  </td>
                  <td className="r">{Number(m.qty) > 0 ? num(m.qty) : ''}</td>
                  <td className="r">{Number(m.qty) < 0 ? num(-m.qty) : ''}</td>
                  <td className="r"><b>{num(m.saldo)}</b></td>
                  {(move || editPurchase) && (
                    <td className="r nowrap">
                      {move && canCancelMove(m) && <>
                        <button className="btn btn-sm" onClick={() => setModal({ type: 'edit-out', move: m })}>Ubah</button>
                        {canCancel && <button className="btn btn-sm" onClick={() => cancel(m)}>Batalkan</button>}
                      </>}
                      {move && canEditStockIn(m) && <button className="btn btn-sm" onClick={() => setModal({ type: 'edit-in', move: m })}>Ubah</button>}
                      {editPurchase && m.movement_type === 'masuk_pembelian' && m.ref_table === 'purchases' && m.ref_id &&
                        <button className="btn btn-sm" onClick={() => nav('/pembelian/' + m.ref_id + '/ubah')} title="Ubah lewat pembelian">Ubah</button>}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {modal?.type === 'edit' && <ItemModal item={item} onClose={() => setModal(null)} onSaved={done} />}
      {modal?.type === 'in' && <StockInModal item={item} branchId={branch.id} onClose={() => setModal(null)} onSaved={done} />}
      {modal?.type === 'out' && <StockOutModal item={item} batch={modal.batch} branchId={branch.id} onClose={() => setModal(null)} onSaved={done} />}
      {modal?.type === 'edit-in' && <StockInEditModal moveId={modal.move.id} onClose={() => setModal(null)} onSaved={done} />}
      {modal?.type === 'edit-out' && <StockOutEditModal moveId={modal.move.id} branchId={branch.id} onClose={() => setModal(null)} onSaved={done} />}
      {modal?.type === 'price' && <BatchPriceModal batch={modal.batch} unit={item.unit} canBuy={editBuy} canSell={editSell && seeSell} onClose={() => setModal(null)} onSaved={done} />}
    </div>
  )
}
