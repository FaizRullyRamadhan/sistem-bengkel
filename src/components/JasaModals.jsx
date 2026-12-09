import { useEffect, useState } from 'react'
import { supabase, errMsg } from '../lib/supabase'
import { rupiah } from '../lib/format'
import { Modal, Field, ErrorBox, NumberInput, useToast, confirmDialog } from './ui'
import { WoSearch } from './StockModals'

// Biaya jasa per nopol (modal di laporan laba). Diinput Finance (juga Pemilik / Kepala Bengkel),
// terpisah dari jasa di estimasi (omzet jasa dari estimasi).
// creator_name: nama pencatat (fungsi di database; daftar akun sendiri hanya bisa dibaca Developer)
export const JASA_SELECT = `*, creator_name, wo:work_orders(id, number, status, spk_number, finished_at, vehicle:vehicles(plate_number, brand, model))`

export async function deleteJasa(j, toast) {
  if (!(await confirmDialog(`Hapus jasa "${j.description}" (${rupiah(j.amount)})${j.wo?.vehicle?.plate_number ? ' dari ' + j.wo.vehicle.plate_number : ''}?`,
    { title: 'Hapus jasa', ok: 'Hapus', danger: true }))) return false
  const { error } = await supabase.rpc('delete_wo_jasa', { p_id: j.id })
  if (error) { toast(errMsg(error), 'error'); return false }
  toast('Jasa dihapus')
  return true
}

// entry: baris wo_jasa yang diubah (opsional). wo: work order terpilih (opsional, mis. dari halaman work order).
export function JasaModal({ entry, wo: initialWo, branchId, onClose, onSaved }) {
  const toast = useToast()
  const [services, setServices] = useState([])
  const [wo, setWo] = useState(() => initialWo || (entry?.wo ? {
    work_order_id: entry.wo.id, number: entry.wo.number, status: entry.wo.status, plate_number: entry.wo.vehicle?.plate_number,
  } : null))
  const blank = { service_id: '', description: '', qty: 1, unit_price: '', notes: '' }
  const [f, setF] = useState(entry ? {
    service_id: entry.service_id || '', description: entry.description, qty: Number(entry.qty), unit_price: Number(entry.unit_price), notes: entry.notes || '',
  } : blank)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [added, setAdded] = useState(0)

  useEffect(() => {
    supabase.from('services').select('id, name, category, standard_price').eq('is_active', true).order('name').limit(1000)
      .then(({ data }) => setServices(data || []))
  }, [])

  function pickService(id) {
    const s = services.find((x) => x.id === id)
    setF({ ...f, service_id: id, description: s ? s.name : f.description, unit_price: s ? Number(s.standard_price) : f.unit_price })
  }

  async function save(e, again) {
    e?.preventDefault()
    if (!wo) return setError('Pilih nopol / work order dulu.')
    const form = document.getElementById('jasa-form')
    if (form && !form.reportValidity()) return
    setBusy(true); setError('')
    const { error } = await supabase.rpc('save_wo_jasa', {
      p_id: entry?.id || null, p_wo: wo.work_order_id, p_service: f.service_id || null, p_description: f.description,
      p_qty: Number(f.qty), p_unit_price: Number(f.unit_price) || 0, p_notes: f.notes || null,
    })
    setBusy(false)
    if (error) return setError(errMsg(error))
    toast(entry ? 'Jasa diperbarui' : `Jasa disimpan ke ${wo.plate_number}`)
    if (again) { setF(blank); setAdded((n) => n + 1); return }
    onSaved()
  }

  async function remove() {
    if (await deleteJasa(entry, toast)) onSaved()
  }

  const total = Math.round(Number(f.qty || 0) * Number(f.unit_price || 0))
  return (
    <Modal title={entry ? 'Ubah biaya jasa' : 'Input biaya jasa ke nopol'} onClose={added ? onSaved : onClose}
      footer={<>
        {entry && <button type="button" className="btn btn-danger-o" onClick={remove}>Hapus</button>}
        <button type="button" className="btn" onClick={added ? onSaved : onClose}>{added ? 'Selesai' : 'Batal'}</button>
        {!entry && <button type="button" className="btn" onClick={(e) => save(e, true)} disabled={busy}>Simpan & tambah lagi</button>}
        <button className="btn btn-primary" form="jasa-form" disabled={busy}>{busy ? 'Menyimpan…' : 'Simpan'}</button>
      </>}>
      <form id="jasa-form" onSubmit={save}>
        <ErrorBox error={error} />
        {added > 0 && <div className="alert alert-info">{added} jasa sudah disimpan ke {wo?.plate_number}. Isi jasa berikutnya atau tekan Selesai.</div>}
        <Field label="Nopol / work order" required>
          <WoSearch value={wo} onChange={setWo} branchId={branchId} />
        </Field>
        <Field label="Dari daftar jasa" hint="Opsional. Harga bisa diubah.">
          <select value={f.service_id} onChange={(e) => pickService(e.target.value)}>
            <option value="">— ketik manual —</option>
            {services.map((s) => <option key={s.id} value={s.id}>{s.name}{s.category ? ' (' + s.category + ')' : ''} · {rupiah(s.standard_price)}</option>)}
          </select>
        </Field>
        <Field label="Nama jasa" required><input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} required /></Field>
        <div className="grid-2">
          <Field label="Jumlah" required><NumberInput value={f.qty} onChange={(v) => setF({ ...f, qty: v })} min="0.01" required /></Field>
          <Field label="Harga (Rp)" required><NumberInput value={f.unit_price} onChange={(v) => setF({ ...f, unit_price: v })} step={1} required /></Field>
        </div>
        <Field label="Catatan"><input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="Opsional, mis. nama mekanik / panel" /></Field>
        <div className="totals"><div className="grand"><span>Jumlah biaya jasa (modal)</span><span>{rupiah(total)}</span></div></div>
      </form>
    </Modal>
  )
}
