import { Check } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { supabase, errMsg } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { toLocalInput, fromLocalInput } from '../lib/format'
import { fetchMechanics, VEHICLE_SELECT } from '../lib/queries'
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
  const [enteredAt, setEnteredAt] = useState(() => toLocalInput(new Date()))
  const [complaint, setComplaint] = useState('')
  const [mechIds, setMechIds] = useState([])
  const [mechanics, setMechanics] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    fetchMechanics(branch.id).then(setMechanics)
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
      entered_at: fromLocalInput(enteredAt) || new Date().toISOString(),
    }).select('id').single()
    if (error) { setBusy(false); return setError(errMsg(error)) }
    if (mechIds.length) {
      await supabase.from('work_order_mechanics').insert(mechIds.map((m) => ({ work_order_id: data.id, mechanic_id: m })))
    }
    toast('Kendaraan masuk antrian (Belum SPK)')
    nav(`/work-order/${data.id}`, { replace: true })
  }

  return (
    <div>
      <PageHead title="Kendaraan masuk" sub="Kendaraan boleh masuk antrian sebelum SPK, tetapi baru bisa dikerjakan setelah No. SPK diisi." />
      <form className="card" onSubmit={save}>
        <ErrorBox error={error} />
        <Field label="Kendaraan" required><VehiclePicker value={vehicle} onChange={(v) => { setVehicle(v); setIns(insuranceFrom(v)); if (v?.last_km && km === '') setKm(v.last_km) }} /></Field>
        {vehicle && <InsuranceFields value={ins} onChange={(x) => setIns({ ...ins, ...x })} ownerName={vehicle.customer?.name} />}
        <div className="grid-2">
          <Field label="Kilometer saat masuk"><NumberInput value={km} onChange={setKm} step={1} /></Field>
          <Field label="Tanggal & jam masuk" required hint="Bisa diubah bila kendaraan masuk lebih awal (input susulan)">
            <input type="datetime-local" value={enteredAt} onChange={(e) => setEnteredAt(e.target.value)} required />
          </Field>
        </div>
        <Field label="Keluhan pelanggan"><textarea rows={3} value={complaint} onChange={(e) => setComplaint(e.target.value)} /></Field>
        <Field label="Mekanik (opsional)">
          <MechanicChecks mechanics={mechanics} value={mechIds} onChange={setMechIds} />
        </Field>
        <div className="action-bar">
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Menyimpan…' : 'Masukkan ke antrian'}</button>
        </div>
      </form>
    </div>
  )
}

export function MechanicChecks({ mechanics, value, onChange, disabled }) {
  if (!mechanics.length) return <div className="muted small">Belum ada data mekanik. Tambahkan di menu Mekanik.</div>
  return (
    <div className="chips">
      {mechanics.map((m) => {
        const on = value.includes(m.id)
        return (
          <button type="button" key={m.id} disabled={disabled} className={'chip' + (on ? ' on' : '')}
            onClick={() => onChange(on ? value.filter((x) => x !== m.id) : [...value, m.id])}>
            {on && <Check size={14} strokeWidth={2} aria-hidden />}{m.name}
          </button>
        )
      })}
    </div>
  )
}
