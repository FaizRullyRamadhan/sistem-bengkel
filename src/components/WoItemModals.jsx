import { useEffect, useState } from 'react'
import { supabase, errMsg } from '../lib/supabase'
import { rupiah } from '../lib/format'
import { Modal, Field, ErrorBox, NumberInput, useToast, confirmDialog } from './ui'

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
    if (!(await confirmDialog(`Hapus jasa "${item.description}"?`, { title: 'Hapus jasa', ok: 'Hapus', danger: true }))) return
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
