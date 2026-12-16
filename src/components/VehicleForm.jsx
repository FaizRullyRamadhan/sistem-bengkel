import { useEffect, useState } from 'react'
import { supabase, errMsg } from '../lib/supabase'
import { likeTerm, TRUCK_SIZES, isTruckSize, guessTruckSize } from '../lib/format'
import { CUSTOMER_TYPE } from '../lib/roles'
import { fetchInsurers, resolveInsurer } from '../lib/queries'
import { Field, Modal, ErrorBox, NumberInput } from './ui'

export const EMPTY_VEHICLE = { plate_number: '', brand: '', model: '', year: '', color: '', chassis_number: '', engine_number: '', last_km: '', truck_size: '', notes: '', insured: false, insurer_name: '', insured_name: '' }
export const EMPTY_CUSTOMER = { type: 'perorangan', name: '', phone: '', email: '', address: '', contact_person: '', notes: '' }

export function cleanVehicle(v) {
  return {
    plate_number: v.plate_number.trim().toUpperCase().replace(/\s+/g, ' '),
    brand: v.brand || null, model: v.model || null,
    year: v.year === '' ? null : Number(v.year) || null,
    color: v.color || null, chassis_number: v.chassis_number || null, engine_number: v.engine_number || null,
    last_km: v.last_km === '' ? null : Number(v.last_km) || null,
    // Kosong: ditebak dari merek/tipe (HINO DUTRO = TRUK KECIL, HINO 500 = TRUK BESAR)
    truck_size: isTruckSize(v.truck_size) ? v.truck_size : (guessTruckSize(v) || null),
    notes: v.notes || null,
  }
}

export function VehicleFields({ v, set, ownerName }) {
  const up = (k) => (e) => set({ ...v, [k]: e.target.value })
  return (
    <>
    <div className="grid-2">
      <Field label="No. Polisi" required><input value={v.plate_number} onChange={up('plate_number')} placeholder="B 1234 CD" required style={{ textTransform: 'uppercase' }} /></Field>
      <Field label="Merek"><input value={v.brand || ''} onChange={up('brand')} placeholder="Toyota" /></Field>
      <Field label="Tipe"><input value={v.model || ''} onChange={up('model')} placeholder="Avanza 1.3 G" /></Field>
      <Field label="Tahun"><NumberInput value={v.year} onChange={(x) => set({ ...v, year: x })} min={1950} step={1} plain /></Field>
      <Field label="Warna"><input value={v.color || ''} onChange={up('color')} /></Field>
      <Field label="Ukuran truk" hint={!isTruckSize(v.truck_size) && guessTruckSize(v) ? `Kosong: otomatis ${guessTruckSize(v)} dari merek/tipe` : 'Menyaring jasa dan sparepart boks di estimasi'}>
        <select value={isTruckSize(v.truck_size) ? v.truck_size : ''} onChange={up('truck_size')}>
          <option value="">{guessTruckSize(v) ? `Otomatis (${guessTruckSize(v)})` : 'Belum diisi'}</option>
          {TRUCK_SIZES.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
      </Field>
      <Field label="Kilometer terakhir"><NumberInput value={v.last_km} onChange={(x) => set({ ...v, last_km: x })} step={1} /></Field>
      <Field label="No. Rangka"><input value={v.chassis_number || ''} onChange={up('chassis_number')} /></Field>
      <Field label="No. Mesin"><input value={v.engine_number || ''} onChange={up('engine_number')} /></Field>
    </div>
    <InsuranceFields value={v} onChange={(x) => set({ ...v, ...x })} ownerName={ownerName} />
    </>
  )
}

// ---------- Asuransi & nama tertanggung ----------
// value: { insured: bool, insurer_name, insured_name }
export function insuranceFrom(row) {
  return {
    insured: Boolean(row?.insurer_id),
    insurer_name: row?.insurer?.name || '',
    insured_name: row?.insured_name || '',
  }
}

// Ubah isian form menjadi kolom tabel: { insurer_id, insured_name }
export async function resolveInsurance(ins) {
  if (!ins?.insured) return { insurer_id: null, insured_name: null }
  return { insurer_id: await resolveInsurer(ins.insurer_name), insured_name: (ins.insured_name || '').trim() || null }
}

let insurerCache = null
export function InsuranceFields({ value, onChange, ownerName, disabled }) {
  const [insurers, setInsurers] = useState(insurerCache || [])
  useEffect(() => { fetchInsurers().then((d) => { insurerCache = d; setInsurers(d) }) }, [])
  const setInsured = (on) => onChange({ insured: on, insured_name: on && !value.insured_name ? (ownerName || '') : value.insured_name })
  const known = insurers.some((i) => i.name.toLowerCase() === (value.insurer_name || '').trim().toLowerCase())
  return (
    <div className="insurance-box">
      <div className="field">
        <span className="field-label">Diasuransikan?</span>
        <div className="seg">
          <button type="button" disabled={disabled} className={!value.insured ? 'on' : ''} onClick={() => setInsured(false)}>Tidak (bayar sendiri)</button>
          <button type="button" disabled={disabled} className={value.insured ? 'on' : ''} onClick={() => setInsured(true)}>Ya, asuransi</button>
        </div>
      </div>
      {value.insured && (
        <div className="grid-2">
          <Field label="Nama asuransi" required
            hint={value.insurer_name?.trim() && !known ? 'Asuransi baru, akan ditambahkan otomatis ke daftar pelanggan' : null}>
            <input list="insurer-list" value={value.insurer_name || ''} disabled={disabled} required placeholder="Ketik atau pilih asuransi"
              onChange={(e) => onChange({ insurer_name: e.target.value })} />
            <datalist id="insurer-list">{insurers.map((i) => <option key={i.id} value={i.name} />)}</datalist>
          </Field>
          <Field label="Nama tertanggung" required hint="Perorangan atau perusahaan yang tercantum di polis">
            <input value={value.insured_name || ''} disabled={disabled} required placeholder={ownerName || 'Nama di polis'}
              onChange={(e) => onChange({ insured_name: e.target.value })} />
          </Field>
        </div>
      )}
    </div>
  )
}

export function CustomerFields({ c, set }) {
  const up = (k) => (e) => set({ ...c, [k]: e.target.value })
  return (
    <div className="grid-2">
      <Field label="Jenis" required>
        <select value={c.type} onChange={up('type')}>
          {Object.entries(CUSTOMER_TYPE).filter(([k]) => k !== 'asuransi' || c.type === 'asuransi').map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </Field>
      <Field label="Nama" required><input value={c.name} onChange={up('name')} required /></Field>
      <Field label="No. HP"><input type="tel" inputMode="tel" value={c.phone || ''} onChange={up('phone')} /></Field>
      <Field label="Email"><input type="email" value={c.email || ''} onChange={up('email')} /></Field>
      {c.type !== 'perorangan' && <Field label="Kontak person"><input value={c.contact_person || ''} onChange={up('contact_person')} /></Field>}
      <Field label="Alamat"><textarea rows={2} value={c.address || ''} onChange={up('address')} /></Field>
    </div>
  )
}

export function cleanCustomer(c) {
  return {
    type: c.type, name: c.name.trim(), phone: c.phone || null, email: c.email || null,
    address: c.address || null, contact_person: c.contact_person || null, notes: c.notes || null,
  }
}

// Modal cepat: kendaraan baru + pilih pelanggan lama atau buat pelanggan baru.
export function QuickVehicleModal({ onClose, onSaved, initialCustomer }) {
  const [mode, setMode] = useState(initialCustomer ? 'existing' : 'new')
  const [customer, setCustomer] = useState(initialCustomer || null)
  const [newCust, setNewCust] = useState(EMPTY_CUSTOMER)
  const [vehicle, setVehicle] = useState(EMPTY_VEHICLE)
  const [term, setTerm] = useState('')
  const [results, setResults] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (mode !== 'existing' || customer) return
    const h = setTimeout(async () => {
      let q = supabase.from('customers').select('id, name, phone, type').neq('type', 'asuransi').order('name').limit(10)
      if (term.trim()) q = q.ilike('name', likeTerm(term))
      const { data } = await q
      setResults(data || [])
    }, 250)
    return () => clearTimeout(h)
  }, [term, mode, customer])

  async function save(e) {
    e.preventDefault()
    setBusy(true); setError('')
    try {
      let cust = customer
      if (mode === 'new') {
        const { data, error } = await supabase.from('customers').insert(cleanCustomer(newCust)).select('id, name, phone, type').single()
        if (error) throw error
        cust = data
      }
      if (!cust) throw new Error('Pilih pelanggan dulu')
      const ins = await resolveInsurance(vehicle)
      const { data, error } = await supabase.from('vehicles').insert({ ...cleanVehicle(vehicle), ...ins, customer_id: cust.id }).select('*').single()
      if (error) throw error
      onSaved({ ...data, customer: cust, insurer: ins.insurer_id ? { id: ins.insurer_id, name: vehicle.insurer_name.trim() } : null })
    } catch (err) {
      setError(errMsg(err))
    }
    setBusy(false)
  }

  return (
    <Modal title="Kendaraan baru" onClose={onClose} wide
      footer={<><button className="btn" type="button" onClick={onClose}>Batal</button>
        <button className="btn btn-primary" form="quick-vehicle" disabled={busy}>{busy ? 'Menyimpan…' : 'Simpan'}</button></>}>
      <form id="quick-vehicle" onSubmit={save}>
        <ErrorBox error={error} />
        <h3 className="section-title">Pemilik kendaraan</h3>
        {!initialCustomer && (
          <div className="seg">
            <button type="button" className={mode === 'new' ? 'on' : ''} onClick={() => setMode('new')}>Pelanggan baru</button>
            <button type="button" className={mode === 'existing' ? 'on' : ''} onClick={() => setMode('existing')}>Pelanggan lama</button>
          </div>
        )}
        {mode === 'new' && <CustomerFields c={newCust} set={setNewCust} />}
        {mode === 'existing' && (customer ? (
          <div className="picked">
            <div><strong>{customer.name}</strong> <span className="muted">{customer.phone}</span></div>
            {!initialCustomer && <button type="button" className="btn btn-sm" onClick={() => setCustomer(null)}>Ganti</button>}
          </div>
        ) : (
          <>
            <input placeholder="Cari nama pelanggan…" value={term} onChange={(e) => setTerm(e.target.value)} autoFocus />
            <ul className="pick-list">
              {results.map((r) => (
                <li key={r.id}><button type="button" onClick={() => setCustomer(r)}><strong>{r.name}</strong> <span className="muted">{r.phone}</span></button></li>
              ))}
            </ul>
          </>
        ))}
        <h3 className="section-title">Data kendaraan</h3>
        <VehicleFields v={vehicle} set={setVehicle} ownerName={mode === 'new' ? newCust.name : customer?.name} />
      </form>
    </Modal>
  )
}
