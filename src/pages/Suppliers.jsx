import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase, errMsg } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { can } from '../lib/roles'
import { rupiah } from '../lib/format'
import { PageHead, Modal, Field, ErrorBox, Empty, Loading, NumberInput, useToast } from '../components/ui'
import { DeleteButton } from '../components/DeleteButton'

const EMPTY = { name: '', contact_person: '', phone: '', address: '', payment_term_days: 0, notes: '', is_active: true }

export default function Suppliers() {
  const { role, branch } = useAuth()
  const [rows, setRows] = useState(null)
  const [debt, setDebt] = useState({})
  const [term, setTerm] = useState('')
  const [editing, setEditing] = useState(null)

  const seeDebt = can(role, 'viewPurchases')

  const load = useCallback(async () => {
    const [s, p] = await Promise.all([
      supabase.from('suppliers').select('*').order('is_active', { ascending: false }).order('name'),
      seeDebt ? supabase.from('purchases').select('supplier_id, total, paid_amount').eq('branch_id', branch.id)
        .eq('is_cancelled', false).neq('pay_status', 'lunas') : { data: [] },
    ])
    const d = {}
    for (const x of p.data || []) d[x.supplier_id] = (d[x.supplier_id] || 0) + Number(x.total) - Number(x.paid_amount)
    setRows(s.data || []); setDebt(d)
  }, [branch.id, seeDebt])
  useEffect(() => { load() }, [load])

  const edit = can(role, 'editSuppliers')
  const t = term.trim().toLowerCase()
  const shown = (rows || []).filter((s) => !t || [s.name, s.contact_person, s.phone].some((x) => x?.toLowerCase().includes(t)))

  return (
    <div>
      <PageHead title="Supplier" sub="Termin pembayaran dipakai untuk mengisi jatuh tempo pembelian tempo">
        {edit && <button className="btn btn-primary" onClick={() => setEditing(EMPTY)}>+ Supplier</button>}
      </PageHead>
      <div className="filters"><input className="grow" placeholder="Cari nama, kontak, no. HP…" value={term} onChange={(e) => setTerm(e.target.value)} /></div>
      {!rows ? <Loading /> : !shown.length ? <Empty>Belum ada supplier.</Empty> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Nama</th><th>Kontak</th><th>No. HP</th><th className="r">Termin</th>{seeDebt && <th className="r">Sisa hutang</th>}</tr></thead>
            <tbody>
              {shown.map((s) => (
                <tr key={s.id} className={(edit ? 'clickable ' : '') + (s.is_active ? '' : 'inactive')} onClick={() => edit && setEditing(s)}>
                  <td><strong>{s.name}</strong>{!s.is_active && <span className="muted"> (nonaktif)</span>}</td>
                  <td>{s.contact_person}</td>
                  <td className="nowrap">{s.phone}</td>
                  <td className="r nowrap">{s.payment_term_days ? s.payment_term_days + ' hari' : 'Tunai'}</td>
                  {seeDebt && (
                    <td className="r nowrap">
                      {debt[s.id] ? <Link to={`/pembelian?supplier=${s.id}&status=belum_lunas`} onClick={(e) => e.stopPropagation()}>{rupiah(debt[s.id])}</Link> : '–'}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && <SupplierModal supplier={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load() }} />}
    </div>
  )
}

export function SupplierModal({ supplier, onClose, onSaved }) {
  const toast = useToast()
  const { role } = useAuth()
  const [s, setS] = useState({ ...EMPTY, ...supplier })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const isNew = !supplier.id
  const up = (k) => (e) => setS({ ...s, [k]: e.target.value })

  async function save(e) {
    e.preventDefault()
    setBusy(true); setError('')
    const payload = {
      name: s.name.trim(), contact_person: s.contact_person || null, phone: s.phone || null, address: s.address || null,
      payment_term_days: Number(s.payment_term_days) || 0, notes: s.notes || null, is_active: s.is_active,
    }
    const res = isNew
      ? await supabase.from('suppliers').insert(payload).select().single()
      : await supabase.from('suppliers').update(payload).eq('id', supplier.id).select().single()
    setBusy(false)
    if (res.error) return setError(errMsg(res.error))
    toast('Supplier disimpan')
    onSaved(res.data)
  }

  return (
    <Modal title={isNew ? 'Supplier baru' : 'Ubah supplier'} onClose={onClose}
      footer={<><DeleteButton table="suppliers" id={supplier.id} className="btn btn-danger-o foot-left" onDone={() => onSaved(null)} /><button className="btn" onClick={onClose}>Batal</button><button className="btn btn-primary" form="supplier-form" disabled={busy}>{busy ? 'Menyimpan…' : 'Simpan'}</button></>}>
      <form id="supplier-form" onSubmit={save}>
        <ErrorBox error={error} />
        <Field label="Nama supplier" required><input value={s.name} onChange={up('name')} required autoFocus /></Field>
        <div className="grid-2">
          <Field label="Nama kontak"><input value={s.contact_person || ''} onChange={up('contact_person')} /></Field>
          <Field label="No. HP"><input type="tel" value={s.phone || ''} onChange={up('phone')} /></Field>
        </div>
        <Field label="Alamat"><textarea rows={2} value={s.address || ''} onChange={up('address')} /></Field>
        <Field label="Termin pembayaran (hari)" hint="0 = biasanya tunai. Untuk tempo, jatuh tempo = tanggal beli + termin.">
          <NumberInput value={s.payment_term_days} onChange={(x) => setS({ ...s, payment_term_days: x })} step="1" />
        </Field>
        <Field label="Catatan"><input value={s.notes || ''} onChange={up('notes')} /></Field>
        {!isNew && (can(role, 'removeEntries') || !supplier.is_active) && <label className="check"><input type="checkbox" checked={s.is_active} onChange={(e) => setS({ ...s, is_active: e.target.checked })} /> Aktif</label>}
      </form>
    </Modal>
  )
}
