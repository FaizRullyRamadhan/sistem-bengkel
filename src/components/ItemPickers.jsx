import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { likeTerm, num, rupiah, tanggal } from '../lib/format'
import { fetchStockMap } from '../lib/queries'
import { Modal } from './ui'

// Pilih sparepart dari katalog, lalu pilih batch (sisa stok & harga jual tiap batch terlihat).
export function PartPickerModal({ branchId, onPick, onClose }) {
  const [term, setTerm] = useState('')
  const [rows, setRows] = useState([])
  const [stock, setStock] = useState({})
  const [part, setPart] = useState(null)
  const [batches, setBatches] = useState(null)

  useEffect(() => { fetchStockMap(branchId).then(setStock) }, [branchId])
  useEffect(() => {
    if (part) return
    const h = setTimeout(async () => {
      let q = supabase.from('parts').select('*').eq('is_active', true).order('name').limit(40)
      if (term.trim()) q = q.or(`name.ilike.${likeTerm(term)},code.ilike.${likeTerm(term)},category.ilike.${likeTerm(term)},compatibility.ilike.${likeTerm(term)}`)
      const { data } = await q
      setRows(data || [])
    }, 200)
    return () => clearTimeout(h)
  }, [term, part])

  async function choose(p) {
    setPart(p); setBatches(null)
    const { data } = await supabase.rpc('get_part_batches', { p_part_id: p.id, p_branch: branchId })
    setBatches(data || [])
  }

  function pick(batch) {
    onPick({
      item_type: 'sparepart', part_id: part.id, batch_id: batch?.batch_id || null, service_id: null,
      description: part.name, unit: part.unit, qty: 1,
      unit_price: Number(batch ? batch.sell_price : part.ref_sell_price || 0), discount_percent: 0,
      _batch: batch ? { qty: Number(batch.qty_remaining), received_at: batch.received_at, code: batch.batch_code } : null,
      _code: part.code,
    })
  }

  return (
    <Modal title={part ? 'Pilih batch: ' + part.name : 'Pilih sparepart'} onClose={onClose} wide>
      {!part ? (
        <>
          <input autoFocus placeholder="Cari nama, kode, kategori, atau kecocokan…" value={term} onChange={(e) => setTerm(e.target.value)} />
          <div className="pick-grid">
            {rows.map((p) => (
              <button key={p.id} className="pick-card" onClick={() => choose(p)}>
                <div className="pick-photo">{p.photo_url ? <img src={p.photo_url} alt="" /> : '⚙'}</div>
                <div>
                  <div className="muted small">{p.code}</div>
                  <strong>{p.name}</strong>
                  <div className="small">{p.brand}</div>
                  <div className={'small ' + ((stock[p.id] || 0) > 0 ? 'stock-ok' : 'stock-low')}>Stok {num(stock[p.id] || 0)} {p.unit}</div>
                </div>
              </button>
            ))}
            {!rows.length && <p className="muted">Tidak ada sparepart yang cocok.</p>}
          </div>
        </>
      ) : (
        <>
          <button className="btn btn-sm" onClick={() => setPart(null)}>← Kembali</button>
          {batches === null ? <p className="muted">Memuat batch…</p> : (
            <div className="list mt">
              {batches.map((b) => (
                <button key={b.batch_id} className="list-row" onClick={() => pick(b)}>
                  <div className="grow">
                    <strong>{rupiah(b.sell_price)}</strong> <span className="muted">/ {part.unit}</span>
                    <div className="muted small">Masuk {tanggal(b.received_at)}{b.batch_code ? ' · ' + b.batch_code : ''}</div>
                  </div>
                  <span className="stock-ok">Sisa {num(b.qty_remaining)} {part.unit}</span>
                </button>
              ))}
              <button className="list-row" onClick={() => pick(null)}>
                <div className="grow">
                  <strong>Tanpa batch</strong>
                  <div className="muted small">{batches.length ? 'Harga diisi manual.' : 'Belum ada stok untuk barang ini.'} Harga acuan: {part.ref_sell_price ? rupiah(part.ref_sell_price) : '–'}</div>
                </div>
              </button>
            </div>
          )}
        </>
      )}
    </Modal>
  )
}

export function ServicePickerModal({ onPick, onClose }) {
  const [term, setTerm] = useState('')
  const [rows, setRows] = useState([])
  useEffect(() => {
    const h = setTimeout(async () => {
      let q = supabase.from('services').select('*').eq('is_active', true).order('name').limit(50)
      if (term.trim()) q = q.or(`name.ilike.${likeTerm(term)},category.ilike.${likeTerm(term)}`)
      const { data } = await q
      setRows(data || [])
    }, 200)
    return () => clearTimeout(h)
  }, [term])
  const base = { item_type: 'jasa', part_id: null, batch_id: null, unit: null, qty: 1, discount_percent: 0 }
  return (
    <Modal title="Pilih jasa" onClose={onClose}>
      <input autoFocus placeholder="Cari jasa…" value={term} onChange={(e) => setTerm(e.target.value)} />
      <div className="list mt">
        {rows.map((s) => (
          <button key={s.id} className="list-row" onClick={() => onPick({ ...base, service_id: s.id, description: s.name, unit_price: Number(s.standard_price) })}>
            <div className="grow"><strong>{s.name}</strong><div className="muted small">{s.category}</div></div>
            <span>{rupiah(s.standard_price)}</span>
          </button>
        ))}
        <button className="list-row" onClick={() => onPick({ ...base, service_id: null, description: term.trim() || '', unit_price: 0 })}>
          <div className="grow"><strong>+ Jasa lain (ketik manual)</strong>{term.trim() && <div className="muted small">"{term.trim()}"</div>}</div>
        </button>
      </div>
    </Modal>
  )
}

export function lineTotal(it) {
  return Math.round(Number(it.qty || 0) * Number(it.unit_price || 0) * (1 - Number(it.discount_percent || 0) / 100))
}
