import { useEffect, useState } from 'react'
import { searchVehicles, finishedVehicleIds } from '../lib/queries'
import { QuickVehicleModal } from './VehicleForm'

// hideFinished: sembunyikan kendaraan yang sudah Selesai (menunggu diambil), mis. untuk estimasi baru.
export default function VehiclePicker({ value, onChange, allowCreate = true, hideFinished = false }) {
  const [term, setTerm] = useState('')
  const [rows, setRows] = useState([])
  const [adding, setAdding] = useState(false)
  const [hidden, setHidden] = useState(0)

  // Daftar kendaraan hanya muncul setelah pengguna mengetik (tidak ada saran awal)
  useEffect(() => {
    if (value) return
    if (!term.trim()) { setRows([]); setHidden(0); return }
    const h = setTimeout(async () => {
      try {
        let rows = await searchVehicles(term, hideFinished ? 20 : 12)
        if (hideFinished) {
          const done = await finishedVehicleIds(rows.map((v) => v.id))
          setHidden(rows.filter((v) => done.has(v.id)).length)
          rows = rows.filter((v) => !done.has(v.id)).slice(0, 12)
        }
        setRows(rows)
      } catch { setRows([]) }
    }, 250)
    return () => clearTimeout(h)
  }, [term, value, hideFinished])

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
      {term.trim() !== '' && <ul className="pick-list">
        {rows.map((v) => (
          <li key={v.id}>
            <button type="button" onClick={() => onChange(v)}>
              <strong className="plate">{v.plate_number}</strong> {[v.brand, v.model].filter(Boolean).join(' ')}
              <span className="muted"> · {v.customer?.name}</span>
            </button>
          </li>
        ))}
        {!rows.length && <li className="muted small pad">Tidak ada hasil. {allowCreate && 'Klik "+ Baru" untuk menambah kendaraan.'}</li>}
        {hidden > 0 && <li className="muted small pad">Kendaraan yang sudah selesai (menunggu diambil) tidak ditampilkan ({hidden}).</li>}
      </ul>}
      {adding && <QuickVehicleModal onClose={() => setAdding(false)} onSaved={(v) => { setAdding(false); onChange(v) }} />}
    </div>
  )
}
