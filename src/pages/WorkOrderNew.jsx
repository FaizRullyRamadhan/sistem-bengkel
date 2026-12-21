import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { supabase, errMsg } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { toLocalInput, fromLocalInput } from '../lib/format'
import { VEHICLE_SELECT } from '../lib/queries'
import { InsuranceFields, insuranceFrom, resolveInsurance } from '../components/VehicleForm'
import { PageHead, Field, ErrorBox, NumberInput, useToast, confirmDialog } from '../components/ui'
import VehiclePicker from '../components/VehiclePicker'

export default function WorkOrderNew() {
  const { branch } = useAuth()
  const [sp] = useSearchParams()
  const nav = useNavigate()
  const toast = useToast()
  const [vehicle, setVehicle] = useState(null)
  const [ins, setIns] = useState(insuranceFrom(null))
  const [km, setKm] = useState('')
  const [arrived, setArrived] = useState(true) // false = SPK / data dicatat dulu, unit belum datang
  const [enteredAt, setEnteredAt] = useState(() => toLocalInput(new Date()))
  const [complaint, setComplaint] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const vid = sp.get('vehicle')
    if (vid) supabase.from('vehicles').select(VEHICLE_SELECT).eq('id', vid).single().then(({ data }) => { if (data) { setVehicle(data); setIns(insuranceFrom(data)) } })
  }, [branch.id, sp])

  async function save(e) {
    e.preventDefault()
    if (!vehicle) return setError('Pilih kendaraan dulu.')
    setBusy(true); setError('')
    const { data: open } = await supabase.from('work_orders').select('id, number').eq('vehicle_id', vehicle.id).in('status', ['antri', 'dikerjakan', 'menunggu_sparepart', 'selesai']).limit(1)
    if (open?.length && !(await confirmDialog(`Kendaraan ini masih ada di antrian (${open[0].number}). Tetap buat work order baru?`, { title: 'Kendaraan masih di antrian', ok: 'Tetap buat' }))) { setBusy(false); return }
    let insurance
    try { insurance = await resolveInsurance(ins) } catch (err) { setBusy(false); return setError(errMsg(err)) }
    const { data, error } = await supabase.from('work_orders').insert({
      branch_id: branch.id, vehicle_id: vehicle.id, customer_id: vehicle.customer_id,
      ...insurance, km_in: km === '' ? null : Number(km), complaint: complaint || null,
      entered_at: (arrived && fromLocalInput(enteredAt)) || new Date().toISOString(),
      awaiting_unit: !arrived,
    }).select('id').single()
    if (error) { setBusy(false); return setError(errMsg(error)) }
    toast(arrived ? 'Kendaraan masuk antrian (Belum SPK)' : 'Dicatat: menunggu unit datang. Isi No. SPK di halaman ini.')
    nav(`/work-order/${data.id}`, { replace: true })
  }

  return (
    <div>
      <PageHead title="Kendaraan masuk" sub="Kendaraan boleh masuk antrian sebelum SPK, tetapi baru bisa dikerjakan setelah No. SPK diisi. SPK yang sudah terbit tapi unitnya belum datang juga bisa dicatat di sini." />
      <form className="card" onSubmit={save}>
        <ErrorBox error={error} />
        <Field label="Kendaraan" required><VehiclePicker value={vehicle} onChange={(v) => { setVehicle(v); setIns(insuranceFrom(v)); if (v?.last_km && km === '') setKm(v.last_km) }} /></Field>
        {vehicle && <InsuranceFields value={ins} onChange={(x) => setIns({ ...ins, ...x })} ownerName={vehicle.customer?.name} />}
        <Field label="Posisi unit" hint={arrived ? null : 'Unit tampil di kolom "Menunggu Unit" di papan antrian. Saat unitnya datang, tekan "Unit sudah datang" di work order untuk mencatat jam masuknya.'}>
          <div className="seg seg-sm">
            <button type="button" className={arrived ? 'on' : ''} onClick={() => setArrived(true)}>Sudah di bengkel</button>
            <button type="button" className={!arrived ? 'on' : ''} onClick={() => setArrived(false)}>Belum datang</button>
          </div>
        </Field>
        <div className="grid-2">
          <Field label="Kilometer saat masuk"><NumberInput value={km} onChange={setKm} step={1} /></Field>
          {arrived && (
            <Field label="Tanggal & jam masuk" required hint="Bisa diubah bila kendaraan masuk lebih awal (input susulan)">
              <input type="datetime-local" value={enteredAt} onChange={(e) => setEnteredAt(e.target.value)} required />
            </Field>
          )}
        </div>
        <Field label="Keluhan pelanggan"><textarea rows={3} value={complaint} onChange={(e) => setComplaint(e.target.value)} /></Field>
        <div className="action-bar">
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Menyimpan…' : arrived ? 'Masukkan ke antrian' : 'Catat (unit belum datang)'}</button>
        </div>
      </form>
    </div>
  )
}
