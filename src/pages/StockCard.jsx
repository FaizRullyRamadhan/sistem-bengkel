import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { can } from '../lib/roles'
import { num, rupiah, tanggal, tanggalJam } from '../lib/format'
import { PageHead, Empty, Loading } from '../components/ui'
import { MOVE_LABEL, StockInModal, StockOutModal, BatchPriceModal } from '../components/StockModals'

const SOURCE_LABEL = { pembelian: 'Pembelian', retur: 'Retur', saldo_awal: 'Stok awal', penyesuaian: 'Penyesuaian', transfer: 'Transfer' }

// Kartu stok: daftar batch + riwayat masuk/keluar dengan saldo berjalan.
export default function StockCard() {
  const { id } = useParams()
  const { role, branch } = useAuth()
  const [part, setPart] = useState(null)
  const [batches, setBatches] = useState(null)
  const [moves, setMoves] = useState([])
  const [showEmpty, setShowEmpty] = useState(false)
  const [modal, setModal] = useState(null) // {type:'in'|'out'|'price', batch?}

  const load = useCallback(async () => {
    const [p, b, m] = await Promise.all([
      supabase.from('parts').select('*').eq('id', id).single(),
      supabase.from('stock_batches').select('*').eq('part_id', id).eq('branch_id', branch.id).order('received_at'),
      supabase.from('stock_movements').select('*, batch:stock_batches(batch_code)')
        .eq('part_id', id).eq('branch_id', branch.id).order('created_at').limit(1000),
    ])
    setPart(p.data)
    setBatches(b.data || [])
    setMoves(m.data || [])
  }, [id, branch.id])
  useEffect(() => { load() }, [load])

  if (!part || !batches) return <Loading />
  const edit = can(role, 'editStock')
  const total = batches.reduce((s, b) => s + Number(b.qty_remaining), 0)
  const value = batches.reduce((s, b) => s + Number(b.qty_remaining) * Number(b.buy_price), 0)
  const shown = batches.filter((b) => showEmpty || Number(b.qty_remaining) > 0)
  let saldo = 0
  const rows = moves.map((m) => ({ ...m, saldo: (saldo += Number(m.qty)) })).reverse()
  const low = Number(part.min_stock) > 0 && total <= Number(part.min_stock)
  const done = () => { setModal(null); load() }

  return (
    <div>
      <p className="small"><Link to="/stok">← Stok sparepart</Link></p>
      <PageHead title={part.name} sub={[part.code, part.brand, part.category].filter(Boolean).join(' · ')}>
        {edit && <button className="btn" onClick={() => setModal({ type: 'out' })}>− Barang keluar</button>}
        {edit && <button className="btn btn-primary" onClick={() => setModal({ type: 'in' })}>+ Barang masuk</button>}
      </PageHead>

      <div className="stat-row stat-row-3">
        <div className={'stat' + (low ? ' stat-nospk' : '')}><b className={low ? 'stock-low' : ''}>{num(total)} {part.unit}</b><span>Stok sekarang (min {num(part.min_stock)})</span></div>
        <div className="stat"><b>{batches.filter((b) => Number(b.qty_remaining) > 0).length}</b><span>Batch yang masih ada</span></div>
        <div className="stat"><b className="stat-money">{rupiah(value)}</b><span>Nilai stok (harga beli)</span></div>
      </div>

      <div className="section-head">
        <h2>Batch</h2>
        <label className="check small"><input type="checkbox" checked={showEmpty} onChange={(e) => setShowEmpty(e.target.checked)} /> Tampilkan batch yang sudah habis</label>
      </div>
      {!shown.length ? <Empty>Belum ada stok untuk sparepart ini.</Empty> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Batch</th><th>Masuk</th><th>Asal</th><th className="r">Masuk</th><th className="r">Sisa</th><th className="r">Harga beli</th><th className="r">Harga jual</th>{edit && <th />}</tr></thead>
            <tbody>
              {shown.map((b) => (
                <tr key={b.id} className={Number(b.qty_remaining) > 0 ? '' : 'inactive'}>
                  <td className="nowrap">{b.batch_code || '–'}</td>
                  <td className="nowrap">{tanggal(b.received_at)}</td>
                  <td>{SOURCE_LABEL[b.source] || b.source}</td>
                  <td className="r">{num(b.qty_in)}</td>
                  <td className="r"><b>{num(b.qty_remaining)}</b></td>
                  <td className="r nowrap">{rupiah(b.buy_price)}</td>
                  <td className="r nowrap">{rupiah(b.sell_price)}</td>
                  {edit && (
                    <td className="r nowrap">
                      <button className="btn btn-sm" onClick={() => setModal({ type: 'price', batch: b })}>Harga jual</button>
                      {Number(b.qty_remaining) > 0 && <button className="btn btn-sm" onClick={() => setModal({ type: 'out', batch: b })}>Keluar</button>}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h2 className="mt section-title">Kartu stok</h2>
      {!rows.length ? <Empty>Belum ada riwayat.</Empty> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Waktu</th><th>Jenis</th><th>Batch</th><th>Keterangan</th><th className="r">Masuk</th><th className="r">Keluar</th><th className="r">Saldo</th></tr></thead>
            <tbody>
              {rows.map((m) => (
                <tr key={m.id}>
                  <td className="nowrap">{tanggalJam(m.created_at)}</td>
                  <td>{MOVE_LABEL[m.movement_type] || m.movement_type}</td>
                  <td className="nowrap">{m.batch?.batch_code || '–'}</td>
                  <td>{m.notes || ''}</td>
                  <td className="r">{Number(m.qty) > 0 ? num(m.qty) : ''}</td>
                  <td className="r">{Number(m.qty) < 0 ? num(-m.qty) : ''}</td>
                  <td className="r"><b>{num(m.saldo)}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {modal?.type === 'in' && <StockInModal part={part} onClose={() => setModal(null)} onSaved={done} />}
      {modal?.type === 'out' && <StockOutModal part={part} batch={modal.batch} onClose={() => setModal(null)} onSaved={done} />}
      {modal?.type === 'price' && <BatchPriceModal batch={modal.batch} unit={part.unit} onClose={() => setModal(null)} onSaved={done} />}
    </div>
  )
}
