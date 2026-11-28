import { useEffect, useState } from 'react'
import { searchVehicles } from '../lib/queries'
import { QuickVehicleModal } from './VehicleForm'

export default function VehiclePicker({ value, onChange, allowCreate = true }) {
  const [term, setTerm] = useState('')
  const [rows, setRows] = useState([])
  const [adding, setAdding] = useState(false)

  useEffect(() => {
    if (value) return
    const h = setTimeout(() => searchVehicles(term, 12).then(setRows).catch(() => setRows([])), 250)
    return () => clearTimeout(h)
  }, [term, value])

  if (value) {
    return (
      <div className="picked">
        <div>
          <strong className="plate">{value.plate_number}</strong>{' '}
          <span>{[value.brand, value.model, value.year].filter(Boolean).join(' ')}</span>
          <div className="muted small">{value.customer?.name} {value.customer?.phone ? '· ' + value.customer.phone : ''}</div>
        </div>
        <button type="button" className="btn btn-sm" onClick={() => onChange(null)}>Ganti</button>
      </div>
    )
  }
  return (
    <div className="vehicle-picker">
      <div className="row gap">
        <input className="grow" placeholder="Cari no. polisi atau nama pelanggan…" value={term} onChange={(e) => setTerm(e.target.value)} />
        {allowCreate && <button type="button" className="btn" onClick={() => setAdding(true)}>+ Baru</button>}
      </div>
      <ul className="pick-list">
        {rows.map((v) => (
          <li key={v.id}>
            <button type="button" onClick={() => onChange(v)}>
              <strong className="plate">{v.plate_number}</strong> {[v.brand, v.model].filter(Boolean).join(' ')}
              <span className="muted"> · {v.customer?.name}</span>
            </button>
          </li>
        ))}
        {!rows.length && <li className="muted small pad">Tidak ada hasil. {allowCreate && 'Klik "+ Baru" untuk menambah kendaraan.'}</li>}
      </ul>
      {adding && <QuickVehicleModal onClose={() => setAdding(false)} onSaved={(v) => { setAdding(false); onChange(v) }} />}
    </div>
  )
}
