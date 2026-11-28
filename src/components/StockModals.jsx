import { useEffect, useState } from 'react'
import { supabase, errMsg } from '../lib/supabase'
import { likeTerm, num, rupiah, tanggal } from '../lib/format'
import { Modal, Field, ErrorBox, NumberInput, useToast } from './ui'

export const MOVE_LABEL = {
  saldo_awal: 'Stok awal',
  masuk_pembelian: 'Pembelian',
  masuk_retur: 'Retur dari pelanggan',
  masuk_penyesuaian: 'Penyesuaian (masuk)',
  keluar_work_order: 'Dipakai work order',
  keluar_retur_supplier: 'Retur ke supplier',
  keluar_rusak: 'Rusak / hilang',
  keluar_penyesuaian: 'Penyesuaian (keluar)',
  transfer_keluar: 'Transfer keluar',
  transfer_masuk: 'Transfer masuk',
  opname: 'Stok opname',
}
const IN_TYPES = ['saldo_awal', 'masuk_retur', 'masuk_penyesuaian']
const OUT_TYPES = ['keluar_rusak', 'keluar_retur_supplier', 'keluar_penyesuaian']

// Pilih sparepart dengan mengetik nama/kode (dipakai di form stok & pembelian).
export function PartSearch({ value, onChange, autoFocus }) {
  const [term, setTerm] = useState('')
  const [rows, setRows] = useState([])
  useEffect(() => {
    if (value) return
    const h = setTimeout(async () => {
      let q = supabase.from('parts').select('id, code, name, unit, brand, ref_sell_price').eq('is_active', true).order('name').limit(15)
      if (term.trim()) q = q.or(`name.ilike.${likeTerm(term)},code.ilike.${likeTerm(term)},brand.ilike.${likeTerm(term)}`)
      const { data } = await q
      setRows(data || [])
    }, 200)
    return () => clearTimeout(h)
  }, [term, value])

  if (value) {
    return (
      <div className="picked">
        <div className="grow"><strong>{value.name}</strong> <span className="muted small">{value.code} · {value.unit}</span></div>
        <button type="button" className="btn btn-sm" onClick={() => onChange(null)}>Ganti</button>
      </div>
    )
  }
  return (
    <div>
      <input autoFocus={autoFocus} placeholder="Ketik nama atau kode sparepart…" value={term} onChange={(e) => setTerm(e.target.value)} aria-label="Sparepart" />
      <div className="list pick-list">
        {rows.map((p) => (
          <button type="button" key={p.id} className="list-row" onClick={() => onChange(p)}>
            <div className="grow"><strong>{p.name}</strong> <span className="muted small">{p.code}{p.brand ? ' · ' + p.brand : ''}</span></div>
          </button>
        ))}
        {!rows.length && <div className="muted small pad">Tidak ada sparepart yang cocok. Tambahkan dulu di Katalog Sparepart.</div>}
      </div>
    </div>
  )
}

// Barang masuk selain pembelian: stok awal, retur pelanggan, penyesuaian. Selalu jadi batch baru.
export function StockInModal({ part: initialPart, onClose, onSaved }) {
  const toast = useToast()
  const [part, setPart] = useState(initialPart || null)
  const [f, setF] = useState({ type: 'saldo_awal', qty: '', buy: '', sell: '', notes: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [count, setCount] = useState(0)

  async function save(e, again) {
    e?.preventDefault()
    const form = document.getElementById('stock-in-form')
    if (!form.reportValidity()) return
    if (!part) { setError('Pilih sparepart dulu.'); return }
    setBusy(true); setError('')
    const { error } = await supabase.rpc('stock_in', {
      p_part: part.id, p_qty: Number(f.qty), p_buy: Number(f.buy) || 0, p_sell: Number(f.sell) || 0, p_type: f.type, p_notes: f.notes || null,
    })
    setBusy(false)
    if (error) { setError(errMsg(error)); return }
    toast(`${part.name}: masuk ${num(f.qty)} ${part.unit}`)
    if (again) {
      setCount((c) => c + 1)
      setPart(initialPart || null)
      setF({ ...f, qty: '', buy: '', sell: '', notes: '' })
    } else onSaved()
  }

  return (
    <Modal title="Barang masuk" onClose={count ? onSaved : onClose} wide
      footer={<>
        <button className="btn" onClick={count ? onSaved : onClose}>{count ? 'Selesai' : 'Batal'}</button>
        {!initialPart && <button className="btn" disabled={busy} onClick={(e) => save(e, true)}>Simpan & tambah lagi</button>}
        <button className="btn btn-primary" form="stock-in-form" disabled={busy}>{busy ? 'Menyimpan…' : 'Simpan'}</button>
      </>}>
      <form id="stock-in-form" onSubmit={save}>
        <ErrorBox error={error} />
        {count > 0 && <div className="alert alert-info">{count} barang sudah disimpan.</div>}
        <p className="muted small">Barang dari supplier dicatat lewat menu Pembelian. Setiap barang masuk menjadi batch baru dengan harganya sendiri; batch lama tidak berubah.</p>
        <Field label="Sparepart" required><PartSearch value={part} onChange={setPart} autoFocus={!initialPart} /></Field>
        <div className="grid-2">
          <Field label="Jenis" required>
            <select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
              {IN_TYPES.map((t) => <option key={t} value={t}>{MOVE_LABEL[t]}</option>)}
            </select>
          </Field>
          <Field label={'Jumlah' + (part ? ` (${part.unit})` : '')} required>
            <NumberInput value={f.qty} onChange={(x) => setF({ ...f, qty: x })} min="0.01" required />
          </Field>
          <Field label="Harga beli per satuan" required hint="Dipakai untuk menghitung laba">
            <NumberInput value={f.buy} onChange={(x) => setF({ ...f, buy: x })} required />
          </Field>
          <Field label="Harga jual per satuan" required hint={part?.ref_sell_price ? 'Harga acuan katalog: ' + rupiah(part.ref_sell_price) : null}>
            <NumberInput value={f.sell} onChange={(x) => setF({ ...f, sell: x })} required />
          </Field>
        </div>
        <Field label="Keterangan"><input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="Opsional" /></Field>
      </form>
    </Modal>
  )
}

// Barang keluar manual (bukan untuk work order): pilih batch yang dikurangi.
export function StockOutModal({ part: initialPart, batch: initialBatch, onClose, onSaved }) {
  const toast = useToast()
  const [part, setPart] = useState(initialPart || null)
  const [batches, setBatches] = useState(null)
  const [batchId, setBatchId] = useState(initialBatch?.id || '')
  const [f, setF] = useState({ type: 'keluar_rusak', qty: '', notes: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    setBatches(null)
    if (!part) return
    supabase.from('stock_batches').select('id, batch_code, received_at, qty_remaining, buy_price, sell_price')
      .eq('part_id', part.id).gt('qty_remaining', 0).order('received_at')
      .then(({ data }) => {
        setBatches(data || [])
        if (data?.length === 1) setBatchId(data[0].id)
      })
  }, [part])

  const batch = batches?.find((b) => b.id === batchId)

  async function save(e) {
    e.preventDefault()
    if (!part || !batchId) { setError('Pilih sparepart dan batch dulu.'); return }
    setBusy(true); setError('')
    const { error } = await supabase.rpc('stock_out', { p_batch: batchId, p_qty: Number(f.qty), p_type: f.type, p_notes: f.notes })
    setBusy(false)
    if (error) { setError(errMsg(error)); return }
    toast(`${part.name}: keluar ${num(f.qty)} ${part.unit}`)
    onSaved()
  }

  return (
    <Modal title="Barang keluar" onClose={onClose} wide
      footer={<><button className="btn" onClick={onClose}>Batal</button><button className="btn btn-primary" form="stock-out-form" disabled={busy}>{busy ? 'Menyimpan…' : 'Simpan'}</button></>}>
      <form id="stock-out-form" onSubmit={save}>
        <ErrorBox error={error} />
        <p className="muted small">Sparepart untuk work order keluar otomatis saat work order selesai, tidak perlu dicatat di sini.</p>
        <Field label="Sparepart" required><PartSearch value={part} onChange={(p) => { setPart(p); setBatchId('') }} autoFocus={!initialPart} /></Field>
        {part && (
          <Field label="Batch" required>
            {batches === null ? <span className="muted">Memuat batch…</span> : !batches.length ? <span className="warn-text">Stok barang ini kosong.</span> : (
              <div className="list">
                {batches.map((b) => (
                  <label key={b.id} className={'list-row' + (batchId === b.id ? ' picked' : '')}>
                    <input type="radio" name="batch" checked={batchId === b.id} onChange={() => setBatchId(b.id)} style={{ width: 'auto' }} />
                    <div className="grow">
                      <strong>{b.batch_code || 'Batch'}</strong> <span className="muted small">masuk {tanggal(b.received_at)}</span>
                      <div className="small muted">Beli {rupiah(b.buy_price)} · Jual {rupiah(b.sell_price)}</div>
                    </div>
                    <span className="stock-ok">Sisa {num(b.qty_remaining)}</span>
                  </label>
                ))}
              </div>
            )}
          </Field>
        )}
        <div className="grid-2">
          <Field label="Jenis" required>
            <select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
              {OUT_TYPES.map((t) => <option key={t} value={t}>{MOVE_LABEL[t]}</option>)}
            </select>
          </Field>
          <Field label={'Jumlah' + (part ? ` (${part.unit})` : '')} required hint={batch ? `Maksimal ${num(batch.qty_remaining)}` : null}>
            <NumberInput value={f.qty} onChange={(x) => setF({ ...f, qty: x })} min="0.01" max={batch ? Number(batch.qty_remaining) : undefined} required />
          </Field>
        </div>
        <Field label="Keterangan" required><input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="Misalnya: pecah saat bongkar, retur ke Toko ABC" required /></Field>
      </form>
    </Modal>
  )
}

// Ubah harga jual satu batch.
export function BatchPriceModal({ batch, unit, onClose, onSaved }) {
  const toast = useToast()
  const [sell, setSell] = useState(Number(batch.sell_price))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function save(e) {
    e.preventDefault()
    setBusy(true); setError('')
    const { error } = await supabase.rpc('set_batch_sell_price', { p_batch: batch.id, p_sell: Number(sell) })
    setBusy(false)
    if (error) { setError(errMsg(error)); return }
    toast('Harga jual batch diubah')
    onSaved()
  }
  return (
    <Modal title={'Harga jual batch ' + (batch.batch_code || '')} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Batal</button><button className="btn btn-primary" form="batch-price-form" disabled={busy}>Simpan</button></>}>
      <form id="batch-price-form" onSubmit={save}>
        <ErrorBox error={error} />
        <p className="muted small">Hanya batch ini yang berubah. Harga beli tidak bisa diubah. Estimasi yang sudah dibuat tetap memakai harga lamanya.</p>
        <Field label={'Harga jual per ' + (unit || 'satuan')} required><NumberInput value={sell} onChange={setSell} required autoFocus /></Field>
      </form>
    </Modal>
  )
}
