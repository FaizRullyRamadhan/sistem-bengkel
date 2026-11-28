import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { supabase, errMsg } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { fetchInsurers, fetchMechanics, VEHICLE_SELECT } from '../lib/queries'
import { PageHead, Field, ErrorBox, NumberInput, useToast } from '../components/ui'
import VehiclePicker from '../components/VehiclePicker'

export default function WorkOrderNew() {
  const { branch } = useAuth()
  const [sp] = useSearchParams()
  const nav = useNavigate()
  const toast = useToast()
  const [vehicle, setVehicle] = useState(null)
  const [insurerId, setInsurerId] = useState('')
  const [km, setKm] = useState('')
  const [complaint, setComplaint] = useState('')
  const [mechIds, setMechIds] = useState([])
  const [insurers, setInsurers] = useState([])
  const [mechanics, setMechanics] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    fetchInsurers().then(setInsurers)
    fetchMechanics(branch.id).then(setMechanics)
    const vid = sp.get('vehicle')
    if (vid) supabase.from('vehicles').select(VEHICLE_SELECT).eq('id', vid).single().then(({ data }) => data && setVehicle(data))
  }, [branch.id, sp])

  async function save(e) {
    e.preventDefault()
    if (!vehicle) return setError('Pilih kendaraan dulu.')
    setBusy(true); setError('')
    const { data: open } = await supabase.from('work_orders').select('id, number').eq('vehicle_id', vehicle.id).in('status', ['antri', 'dikerjakan', 'menunggu_sparepart', 'selesai']).limit(1)
    if (open?.length && !window.confirm(`Kendaraan ini masih ada di antrian (${open[0].number}). Tetap buat work order baru?`)) { setBusy(false); return }
    const { data, error } = await supabase.from('work_orders').insert({
      branch_id: branch.id, vehicle_id: vehicle.id, customer_id: vehicle.customer_id,
      insurer_id: insurerId || null, km_in: km === '' ? null : Number(km), complaint: complaint || null,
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
        <Field label="Kendaraan" required><VehiclePicker value={vehicle} onChange={(v) => { setVehicle(v); if (v?.last_km && km === '') setKm(v.last_km) }} /></Field>
        <div className="grid-2">
          <Field label="Ditanggung asuransi">
            <select value={insurerId} onChange={(e) => setInsurerId(e.target.value)}>
              <option value="">Tidak (bayar sendiri)</option>
              {insurers.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
            </select>
          </Field>
          <Field label="Kilometer saat masuk"><NumberInput value={km} onChange={setKm} step={1} /></Field>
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
            {on ? '✓ ' : ''}{m.name}
          </button>
        )
      })}
    </div>
  )
}
