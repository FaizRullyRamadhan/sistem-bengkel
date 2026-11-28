import { useEffect, useState } from 'react'
import { supabase, errMsg } from '../lib/supabase'
import { num, rupiah, tanggal } from '../lib/format'
import { Modal, Field, ErrorBox, NumberInput, useToast } from './ui'

// Pilih / ganti batch untuk satu baris sparepart work order. Bisa memecah baris ke beberapa batch.
export function WoBatchModal({ item, branchId, onClose, onSaved }) {
  const toast = useToast()
  const [batches, setBatches] = useState(null)
  const [batchId, setBatchId] = useState(item.batch_id || '')
  const [qty, setQty] = useState(Number(item.qty))
  const [usePrice, setUsePrice] = useState(!Number(item.unit_price))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    supabase.rpc('get_part_batches', { p_part_id: item.part_id, p_branch: branchId }).then(({ data }) => setBatches(data || []))
  }, [item.part_id, branchId])

  const batch = batches?.find((b) => b.batch_id === batchId)
  const split = Number(qty) > 0 && Number(qty) < Number(item.qty)

  async function save(e) {
    e.preventDefault()
    if (!batchId) return setError('Pilih batch.')
    setBusy(true); setError('')
    const { error } = await supabase.rpc('set_wo_item_batch', {
      p_item: item.id, p_batch: batchId, p_qty: split ? Number(qty) : null, p_use_batch_price: usePrice,
    })
    setBusy(false)
    if (error) return setError(errMsg(error))
    toast(split ? 'Baris dipecah ke batch lain' : 'Batch dipilih')
    onSaved()
  }

  return (
    <Modal title={'Batch: ' + item.description} onClose={onClose} wide
      footer={<><button className="btn" onClick={onClose}>Batal</button><button className="btn btn-primary" form="wo-batch-form" disabled={busy || !batches?.length}>Simpan</button></>}>
      <form id="wo-batch-form" onSubmit={save}>
        <ErrorBox error={error} />
        <p className="muted small">Dibutuhkan {num(item.qty)} {item.unit || ''}. Harga di work order sekarang {rupiah(item.unit_price)}. Stok keluar saat work order Selesai.</p>
        {batches === null ? <p className="muted">Memuat batch…</p> : !batches.length ? (
          <div className="alert alert-warn">Stok barang ini kosong. Catat dulu barang masuk / pembelian di menu Stok atau Pembelian.</div>
        ) : (
          <div className="list">
            {batches.map((b) => (
              <label key={b.batch_id} className={'list-row' + (batchId === b.batch_id ? ' picked' : '')}>
                <input type="radio" name="wo-batch" checked={batchId === b.batch_id} onChange={() => setBatchId(b.batch_id)} style={{ width: 'auto' }} />
                <div className="grow">
                  <strong>{b.batch_code || 'Batch'}</strong> <span className="muted small">masuk {tanggal(b.received_at)}</span>
                  <div className="small">Harga jual {rupiah(b.sell_price)}</div>
                </div>
                <span className={Number(b.qty_remaining) >= Number(item.qty) ? 'stock-ok' : 'stock-low'}>Sisa {num(b.qty_remaining)}</span>
              </label>
            ))}
          </div>
        )}
        {batch && (
          <div className="grid-2 mt">
            <Field label="Jumlah dari batch ini" hint={split ? `Sisanya (${num(Number(item.qty) - Number(qty))}) tetap di baris lama, pilih batch lain untuk sisa itu.` : 'Isi lebih kecil untuk memecah ke dua batch.'}>
              <NumberInput value={qty} onChange={setQty} min="0.01" max={Number(item.qty)} required />
            </Field>
            <label className="check mt">
              <input type="checkbox" checked={usePrice} onChange={(e) => setUsePrice(e.target.checked)} />
              Pakai harga jual batch ini ({rupiah(batch.sell_price)})
            </label>
          </div>
        )}
      </form>
    </Modal>
  )
}

// Tambah / ubah baris jasa di work order (Finance, Kepala Bengkel, Pemilik).
export function WoServiceModal({ woId, item, onClose, onSaved }) {
  const toast = useToast()
  const [services, setServices] = useState([])
  const [f, setF] = useState({
    service_id: item?.service_id || '', description: item?.description || '', qty: item ? Number(item.qty) : 1,
    unit_price: item ? Number(item.unit_price) : '', discount: item ? Number(item.discount_percent) : 0,
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    supabase.from('services').select('id, name, standard_price').eq('is_active', true).order('name').then(({ data }) => setServices(data || []))
  }, [])

  function pickService(id) {
    const s = services.find((x) => x.id === id)
    setF({ ...f, service_id: id, description: s ? s.name : f.description, unit_price: s ? Number(s.standard_price) : f.unit_price })
  }

  async function save(e) {
    e.preventDefault()
    setBusy(true); setError('')
    const { error } = await supabase.rpc('save_wo_service', {
      p_wo: woId, p_item: item?.id || null, p_service: f.service_id || null, p_description: f.description,
      p_qty: Number(f.qty), p_unit_price: Number(f.unit_price) || 0, p_discount: Number(f.discount) || 0,
    })
    setBusy(false)
    if (error) return setError(errMsg(error))
    toast('Jasa disimpan')
    onSaved()
  }

  async function remove() {
    if (!window.confirm(`Hapus jasa "${item.description}"?`)) return
    const { error } = await supabase.rpc('delete_wo_service', { p_item: item.id })
    if (error) return setError(errMsg(error))
    toast('Jasa dihapus')
    onSaved()
  }

  const total = Math.round(Number(f.qty || 0) * Number(f.unit_price || 0) * (1 - Number(f.discount || 0) / 100))
  return (
    <Modal title={item ? 'Ubah jasa' : 'Tambah jasa'} onClose={onClose}
      footer={<>
        {item && <button className="btn btn-danger-o" onClick={remove}>Hapus</button>}
        <button className="btn" onClick={onClose}>Batal</button>
        <button className="btn btn-primary" form="wo-svc-form" disabled={busy}>Simpan</button>
      </>}>
      <form id="wo-svc-form" onSubmit={save}>
        <ErrorBox error={error} />
        <Field label="Dari daftar jasa">
          <select value={f.service_id} onChange={(e) => pickService(e.target.value)}>
            <option value="">— ketik manual —</option>
            {services.map((s) => <option key={s.id} value={s.id}>{s.name} · {rupiah(s.standard_price)}</option>)}
          </select>
        </Field>
        <Field label="Nama jasa" required><input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} required /></Field>
        <div className="grid-2">
          <Field label="Jumlah" required><NumberInput value={f.qty} onChange={(v) => setF({ ...f, qty: v })} min="0.01" required /></Field>
          <Field label="Harga" required><NumberInput value={f.unit_price} onChange={(v) => setF({ ...f, unit_price: v })} required /></Field>
          <Field label="Diskon (%)"><NumberInput value={f.discount} onChange={(v) => setF({ ...f, discount: v })} max={100} /></Field>
          <div className="field"><span className="field-label">Jumlah</span><b>{rupiah(total)}</b></div>
        </div>
      </form>
    </Modal>
  )
}
