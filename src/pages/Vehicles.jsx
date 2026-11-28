import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { can } from '../lib/roles'
import { searchVehicles } from '../lib/queries'
import { PageHead, Empty, Loading } from '../components/ui'
import { QuickVehicleModal } from '../components/VehicleForm'

export default function Vehicles() {
  const { role } = useAuth()
  const nav = useNavigate()
  const [term, setTerm] = useState('')
  const [rows, setRows] = useState(null)
  const [adding, setAdding] = useState(false)

  useEffect(() => {
    const h = setTimeout(() => searchVehicles(term, 100).then(setRows).catch(() => setRows([])), 250)
    return () => clearTimeout(h)
  }, [term])

  return (
    <div>
      <PageHead title="Kendaraan">
        {can(role, 'editCustomers') && <button className="btn btn-primary" onClick={() => setAdding(true)}>+ Kendaraan</button>}
      </PageHead>
      <div className="filters">
        <input className="grow" placeholder="Cari no. polisi, merek, atau nama pelanggan…" value={term} onChange={(e) => setTerm(e.target.value)} />
      </div>
      {!rows ? <Loading /> : !rows.length ? <Empty>Tidak ada kendaraan.</Empty> : (
        <div className="list">
          {rows.map((v) => (
            <Link key={v.id} to={`/kendaraan/${v.id}`} className="list-row">
              <strong className="plate">{v.plate_number}</strong>
              <div className="grow">
                {[v.brand, v.model, v.year].filter(Boolean).join(' ') || '–'}
                <div className="muted small">{v.customer?.name}</div>
              </div>
            </Link>
          ))}
        </div>
      )}
      {adding && <QuickVehicleModal onClose={() => setAdding(false)} onSaved={(v) => nav(`/kendaraan/${v.id}`)} />}
    </div>
  )
}
