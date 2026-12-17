import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { supabase, errMsg } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { can, WO_STATUS, EST_STATUS } from '../lib/roles'
import { num, rupiah, tanggal } from '../lib/format'
import { PageHead, Loading, Empty, Modal, ErrorBox, SpkBadge, StatusBadge } from '../components/ui'
import { DeleteButton } from '../components/DeleteButton'
import { VehicleFields, cleanVehicle, insuranceFrom, resolveInsurance } from '../components/VehicleForm'

export default function VehicleDetail() {
  const { id } = useParams()
  const { role } = useAuth()
  const nav = useNavigate()
  const [v, setV] = useState(null)
  const [wos, setWos] = useState([])
  const [ests, setEsts] = useState([])
  const [editing, setEditing] = useState(false)

  const load = useCallback(async () => {
    const [a, b, c] = await Promise.all([
      supabase.from('vehicles').select('*, customer:customers!vehicles_customer_id_fkey(id, name, phone), insurer:customers!vehicles_insurer_id_fkey(id, name)').eq('id', id).single(),
      supabase.from('work_orders').select('id, number, status, has_spk, spk_number, entered_at, km_in, complaint').eq('vehicle_id', id).order('entered_at', { ascending: false }),
      supabase.from('estimates').select('id, number, revision, status, total, estimate_date').eq('vehicle_id', id).eq('is_latest', true).order('created_at', { ascending: false }),
    ])
    setV(a.data); setWos(b.data || []); setEsts(c.data || [])
  }, [id])
  useEffect(() => { load() }, [load])

  if (!v) return <Loading />
  // Selesai dikerjakan (menunggu diambil) dan tidak ada pengerjaan lain yang masih jalan -> belum bisa estimasi baru
  const finished = wos.some((w) => w.status === 'selesai') && !wos.some((w) => ['antri', 'dikerjakan', 'menunggu_sparepart'].includes(w.status))
  const seePrice = can(role, 'viewSellPrice')
  return (
    <div>
      <PageHead title={<span className="plate plate-lg">{v.plate_number}</span>} sub={[v.brand, v.model, v.year].filter(Boolean).join(' ')}>
        {can(role, 'editEstimates') && !finished && <Link className="btn" to={`/estimasi/baru?vehicle=${v.id}`}>+ Estimasi</Link>}
        {can(role, 'createWorkOrders') && <Link className="btn btn-primary" to={`/work-order/baru?vehicle=${v.id}`}>Kendaraan masuk</Link>}
        <DeleteButton table="vehicles" id={v.id} onDone={() => nav(v.customer ? `/pelanggan/${v.customer.id}` : '/kendaraan', { replace: true })} />
        {can(role, 'editCustomers') && <button className="btn" onClick={() => setEditing(true)}>Ubah</button>}
      </PageHead>
      <div className="card">
        <dl className="dl">
          <dt>Pemilik</dt><dd>{v.customer ? <Link to={`/pelanggan/${v.customer.id}`}>{v.customer.name}</Link> : '–'} {v.customer?.phone && <span className="muted">· {v.customer.phone}</span>}</dd>
          <dt>Asuransi</dt><dd>{v.insurer ? <>{v.insurer.name}{v.insured_name && <span className="muted"> · tertanggung: {v.insured_name}</span>}</> : 'Tidak (bayar sendiri)'}</dd>
          <dt>Ukuran truk</dt><dd>{v.truck_size || '–'}</dd>
          <dt>Warna</dt><dd>{v.color || '–'}</dd>
          <dt>No. Rangka</dt><dd>{v.chassis_number || '–'}</dd>
          <dt>No. Mesin</dt><dd>{v.engine_number || '–'}</dd>
          <dt>KM terakhir</dt><dd>{v.last_km ? num(v.last_km) + ' km' : '–'}</dd>
        </dl>
      </div>

      <h2 className="section-head">Riwayat servis</h2>
      {!wos.length ? <Empty>Belum ada riwayat servis.</Empty> : (
        <div className="list">
          {wos.map((w) => (
            <Link key={w.id} to={`/work-order/${w.id}`} className="list-row">
              <div className="grow">
                <strong>{w.number}</strong> <span className="muted small">{tanggal(w.entered_at)}{w.km_in ? ' · ' + num(w.km_in) + ' km' : ''}</span>
                <div className="muted small">{w.complaint}</div>
              </div>
              <SpkBadge hasSpk={w.has_spk} /> <StatusBadge status={w.status} labels={WO_STATUS} />
            </Link>
          ))}
        </div>
      )}

      <h2 className="section-head">Estimasi</h2>
      {!ests.length ? <Empty>Belum ada estimasi.</Empty> : (
        <div className="list">
          {ests.map((e) => (
            <Link key={e.id} to={`/estimasi/${e.id}`} className="list-row">
              <div className="grow"><strong>{e.number}</strong>{e.revision > 0 && <span className="muted"> Rev {e.revision}</span>} <span className="muted small">{tanggal(e.estimate_date)}</span></div>
              {seePrice && <span>{rupiah(e.total)}</span>} <StatusBadge status={e.status} labels={EST_STATUS} />
            </Link>
          ))}
        </div>
      )}
      {editing && <EditVehicleModal v={v} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); load() }} />}
    </div>
  )
}

function EditVehicleModal({ v, onClose, onSaved }) {
  const [form, setForm] = useState({ ...v, year: v.year ?? '', last_km: v.last_km ?? '', ...insuranceFrom(v) })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function save(e) {
    e.preventDefault()
    setBusy(true); setError('')
    try {
      const ins = await resolveInsurance(form)
      const { error } = await supabase.from('vehicles').update({ ...cleanVehicle(form), ...ins }).eq('id', v.id)
      if (error) throw error
    } catch (err) { setBusy(false); return setError(errMsg(err)) }
    setBusy(false)
    onSaved()
  }
  return (
    <Modal title="Ubah kendaraan" onClose={onClose} wide
      footer={<><button className="btn" onClick={onClose}>Batal</button><button className="btn btn-primary" form="veh-form" disabled={busy}>Simpan</button></>}>
      <form id="veh-form" onSubmit={save}><ErrorBox error={error} /><VehicleFields v={form} set={setForm} ownerName={v.customer?.name} /></form>
    </Modal>
  )
}
