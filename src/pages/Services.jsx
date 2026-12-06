import { useCallback, useEffect, useState } from 'react'
import { supabase, errMsg } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { can } from '../lib/roles'
import { likeTerm, rupiah, SECTIONS, sectionLabel } from '../lib/format'
import { PageHead, Modal, Field, ErrorBox, Empty, Loading, NumberInput } from '../components/ui'

const EMPTY = { name: '', category: '', section: 'kabin', standard_price: 0, is_active: true }

export default function Services() {
  const { role } = useAuth()
  const [term, setTerm] = useState('')
  const [rows, setRows] = useState(null)
  const [section, setSection] = useState('')
  const [editing, setEditing] = useState(null)
  const load = useCallback(async () => {
    let q = supabase.from('services').select('*').order('section').order('category', { nullsFirst: false }).order('name')
    if (section) q = q.eq('section', section)
    if (term.trim()) q = q.or(`name.ilike.${likeTerm(term)},category.ilike.${likeTerm(term)}`)
    const { data } = await q
    setRows(data || [])
  }, [term, section])
  useEffect(() => { const h = setTimeout(load, 250); return () => clearTimeout(h) }, [load])
  const edit = can(role, 'editServices')

  return (
    <div>
      <PageHead title="Daftar Jasa" sub="Harga standar, bisa diubah di tiap estimasi">
        {edit && <button className="btn btn-primary" onClick={() => setEditing(EMPTY)}>+ Jasa</button>}
      </PageHead>
      <div className="filters"><input className="grow" placeholder="Cari jasa…" value={term} onChange={(e) => setTerm(e.target.value)} />
        <select value={section} onChange={(e) => setSection(e.target.value)} aria-label="Kategori perbaikan">
          <option value="">Kabin & Boks</option>
          {SECTIONS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
      </div>
      {!rows ? <Loading /> : !rows.length ? <Empty>Belum ada jasa.</Empty> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Nama jasa</th><th>Perbaikan</th><th>Kategori</th><th className="r">Harga standar</th></tr></thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.id} className={edit ? 'clickable' : ''} onClick={() => edit && setEditing(s)}>
                  <td>{s.name}{!s.is_active && <span className="muted"> (nonaktif)</span>}</td><td><span className={'tag tag-sec-' + (s.section || 'kabin')}>{sectionLabel(s.section)}</span></td><td>{s.category}</td><td className="r">{rupiah(s.standard_price)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && <ServiceModal svc={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load() }} />}
    </div>
  )
}

function ServiceModal({ svc, onClose, onSaved }) {
  const [s, setS] = useState(svc)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function save(e) {
    e.preventDefault()
    setBusy(true)
    const payload = { name: s.name.trim(), section: s.section || 'kabin', category: s.category?.trim() || null, standard_price: Number(s.standard_price) || 0, is_active: s.is_active }
    const { error } = svc.id ? await supabase.from('services').update(payload).eq('id', svc.id) : await supabase.from('services').insert(payload)
    setBusy(false)
    if (error) return setError(errMsg(error))
    onSaved()
  }
  return (
    <Modal title={svc.id ? 'Ubah jasa' : 'Jasa baru'} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Batal</button><button className="btn btn-primary" form="svc-form" disabled={busy}>Simpan</button></>}>
      <form id="svc-form" onSubmit={save}>
        <ErrorBox error={error} />
        <Field label="Nama jasa" required><input value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} required /></Field>
        <Field label="Kategori perbaikan" required>
          <select value={s.section || 'kabin'} onChange={(e) => setS({ ...s, section: e.target.value })}>
            {SECTIONS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
        </Field>
        <Field label="Kategori"><input value={s.category || ''} onChange={(e) => setS({ ...s, category: e.target.value })} placeholder="Servis berkala, Body repair…" /></Field>
        <Field label="Harga standar"><NumberInput value={s.standard_price} onChange={(x) => setS({ ...s, standard_price: x })} /></Field>
        {svc.id && <label className="check"><input type="checkbox" checked={s.is_active} onChange={(e) => setS({ ...s, is_active: e.target.checked })} /> Aktif</label>}
      </form>
    </Modal>
  )
}
