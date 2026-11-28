import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase, errMsg } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { can, CUSTOMER_TYPE } from '../lib/roles'
import { likeTerm } from '../lib/format'
import { PageHead, Modal, ErrorBox, Empty, Loading } from '../components/ui'
import { CustomerFields, EMPTY_CUSTOMER, cleanCustomer } from '../components/VehicleForm'

export default function Customers() {
  const { role } = useAuth()
  const nav = useNavigate()
  const [term, setTerm] = useState('')
  const [type, setType] = useState('')
  const [rows, setRows] = useState(null)
  const [adding, setAdding] = useState(false)

  useEffect(() => {
    const h = setTimeout(async () => {
      let q = supabase.from('customers').select('*, vehicles!vehicles_customer_id_fkey(id, plate_number)').order('name').limit(100)
      if (term.trim()) q = q.or(`name.ilike.${likeTerm(term)},phone.ilike.${likeTerm(term)}`)
      if (type) q = q.eq('type', type)
      const { data } = await q
      setRows(data || [])
    }, 250)
    return () => clearTimeout(h)
  }, [term, type])

  return (
    <div>
      <PageHead title="Pelanggan" sub="Perorangan, perusahaan, dan asuransi">
        {can(role, 'editCustomers') && <button className="btn btn-primary" onClick={() => setAdding(true)}>+ Pelanggan</button>}
      </PageHead>
      <div className="filters">
        <input className="grow" placeholder="Cari nama atau no. HP…" value={term} onChange={(e) => setTerm(e.target.value)} />
        <select value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">Semua jenis</option>
          {Object.entries(CUSTOMER_TYPE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </div>
      {!rows ? <Loading /> : !rows.length ? <Empty>Belum ada pelanggan.</Empty> : (
        <div className="list">
          {rows.map((c) => (
            <Link key={c.id} to={`/pelanggan/${c.id}`} className="list-row">
              <div className="grow">
                <strong>{c.name}</strong> <span className={'tag tag-' + c.type}>{CUSTOMER_TYPE[c.type]}</span>
                <div className="muted small">{c.phone || '–'}{c.address ? ' · ' + c.address : ''}</div>
              </div>
              <div className="plates">{c.vehicles?.slice(0, 3).map((v) => <span key={v.id} className="plate-chip">{v.plate_number}</span>)}
                {c.vehicles?.length > 3 && <span className="muted small">+{c.vehicles.length - 3}</span>}</div>
            </Link>
          ))}
        </div>
      )}
      {adding && <CustomerModal onClose={() => setAdding(false)} onSaved={(c) => nav(`/pelanggan/${c.id}`)} />}
    </div>
  )
}

export function CustomerModal({ customer, onClose, onSaved }) {
  const [c, setC] = useState(customer || EMPTY_CUSTOMER)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function save(e) {
    e.preventDefault()
    setBusy(true); setError('')
    const payload = cleanCustomer(c)
    const res = customer
      ? await supabase.from('customers').update(payload).eq('id', customer.id).select().single()
      : await supabase.from('customers').insert(payload).select().single()
    setBusy(false)
    if (res.error) return setError(errMsg(res.error))
    onSaved(res.data)
  }
  return (
    <Modal title={customer ? 'Ubah pelanggan' : 'Pelanggan baru'} onClose={onClose} wide
      footer={<><button className="btn" onClick={onClose}>Batal</button><button className="btn btn-primary" form="cust-form" disabled={busy}>Simpan</button></>}>
      <form id="cust-form" onSubmit={save}>
        <ErrorBox error={error} />
        <CustomerFields c={c} set={setC} />
      </form>
    </Modal>
  )
}
