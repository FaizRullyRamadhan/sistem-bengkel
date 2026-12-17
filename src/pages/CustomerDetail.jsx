import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { can, CUSTOMER_TYPE } from '../lib/roles'
import { PageHead, Loading, Empty } from '../components/ui'
import { QuickVehicleModal } from '../components/VehicleForm'
import { CustomerModal } from './Customers'
import { DeleteButton } from '../components/DeleteButton'

export default function CustomerDetail() {
  const { id } = useParams()
  const { role } = useAuth()
  const nav = useNavigate()
  const [c, setC] = useState(null)
  const [editing, setEditing] = useState(false)
  const [adding, setAdding] = useState(false)

  const load = useCallback(async () => {
    const { data } = await supabase.from('customers').select('*, vehicles!vehicles_customer_id_fkey(*)').eq('id', id).single()
    setC(data)
  }, [id])
  useEffect(() => { load() }, [load])

  if (!c) return <Loading />
  const edit = can(role, 'editCustomers')
  return (
    <div>
      <PageHead title={c.name} sub={CUSTOMER_TYPE[c.type]}>
        <DeleteButton table="customers" id={c.id} onDone={() => nav('/pelanggan', { replace: true })} />
        {edit && <button className="btn" onClick={() => setEditing(true)}>Ubah</button>}
      </PageHead>
      <div className="card">
        <dl className="dl">
          <dt>No. HP</dt><dd>{c.phone || '–'}</dd>
          <dt>Email</dt><dd>{c.email || '–'}</dd>
          {c.type !== 'perorangan' && <><dt>Kontak person</dt><dd>{c.contact_person || '–'}</dd></>}
          <dt>Alamat</dt><dd>{c.address || '–'}</dd>
        </dl>
      </div>
      <div className="section-head">
        <h2>Kendaraan</h2>
        {edit && <button className="btn btn-sm" onClick={() => setAdding(true)}>+ Kendaraan</button>}
      </div>
      {!c.vehicles?.length ? <Empty>Belum ada kendaraan.</Empty> : (
        <div className="list">
          {c.vehicles.map((v) => (
            <Link key={v.id} className="list-row" to={`/kendaraan/${v.id}`}>
              <strong className="plate">{v.plate_number}</strong>
              <span className="grow">{[v.brand, v.model, v.year, v.color].filter(Boolean).join(' · ')}</span>
            </Link>
          ))}
        </div>
      )}
      {editing && <CustomerModal customer={c} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); load() }} />}
      {adding && <QuickVehicleModal initialCustomer={c} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); load() }} />}
    </div>
  )
}
