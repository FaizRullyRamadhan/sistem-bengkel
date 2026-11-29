import { useCallback, useEffect, useState } from 'react'
import { supabase, createSignupClient, errMsg } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { ROLE_LABEL, can } from '../lib/roles'
import { PageHead, Field, Modal, ErrorBox, Loading, NumberInput, useToast, confirmDialog } from '../components/ui'

export default function Settings() {
  const [tab, setTab] = useState('users')
  return (
    <div>
      <PageHead title="Pengaturan" />
      <div className="seg">
        <button className={tab === 'users' ? 'on' : ''} onClick={() => setTab('users')}>Pengguna</button>
        <button className={tab === 'branch' ? 'on' : ''} onClick={() => setTab('branch')}>Cabang</button>
      </div>
      {tab === 'users' ? <Users /> : <Branches />}
    </div>
  )
}

function Users() {
  const { user, role, reload } = useAuth()
  const manage = can(role, 'manageUsers')
  const toast = useToast()
  const [rows, setRows] = useState(null)
  const [branches, setBranches] = useState([])
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    const [p, b] = await Promise.all([
      supabase.from('profiles').select('*').order('created_at'),
      supabase.from('branches').select('id, name, code').order('created_at'),
    ])
    setRows(p.data || []); setBranches(b.data || [])
  }, [])
  useEffect(() => { load() }, [load])

  async function update(p, patch) {
    setError('')
    if (p.id === user.id && (('role' in patch && patch.role !== 'developer') || patch.is_active === false)) {
      if (!(await confirmDialog('Anda akan mengubah akses akun Anda sendiri. Setelah ini Anda tidak bisa lagi mengelola akun pengguna. Lanjutkan?',
        { title: 'Ubah akses akun sendiri', ok: 'Ya, ubah', danger: true }))) { load(); return }
    }
    const { data, error } = await supabase.from('profiles').update(patch).eq('id', p.id).select('id')
    if (error) return setError(errMsg(error))
    if (!data?.length) { load(); return setError('Anda tidak punya akses untuk mengubah akun pengguna.') }
    toast('Pengguna diperbarui')
    load()
    if (p.id === user.id) reload()
  }

  if (!rows) return <Loading />
  return (
    <div className="mt">
      <div className="section-head tight">
        <p className="muted small">
          {manage ? 'Mekanik tidak perlu akun. Datanya diatur di menu Mekanik.' : 'Akun pengguna hanya bisa dibuat dan diubah oleh Developer. Hubungi Developer bila perlu akun baru atau perubahan akses.'}
        </p>
        {manage && <button className="btn btn-primary" onClick={() => setAdding(true)}>+ Pengguna</button>}
      </div>
      <ErrorBox error={error} />
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Nama</th><th>Email</th><th>Peran</th><th>Cabang</th><th>Aktif</th></tr></thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.id} className={p.is_active ? '' : 'inactive'}>
                {manage ? (
                  <>
                    <td><EditableName p={p} onSave={(full_name) => update(p, { full_name })} /></td>
                    <td className="small">{p.email}</td>
                    <td>
                      <select value={p.role || ''} onChange={(e) => update(p, { role: e.target.value || null })}>
                        <option value="">— belum diberi akses —</option>
                        {Object.entries(ROLE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                      </select>
                    </td>
                    <td>
                      <select value={p.branch_id || ''} onChange={(e) => update(p, { branch_id: e.target.value || null })}>
                        <option value="">—</option>
                        {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                      </select>
                    </td>
                    <td><input type="checkbox" checked={p.is_active} onChange={(e) => update(p, { is_active: e.target.checked })} /></td>
                  </>
                ) : (
                  <>
                    <td>{p.full_name || '–'}</td>
                    <td className="small">{p.email}</td>
                    <td>{ROLE_LABEL[p.role] || <span className="muted">belum diberi akses</span>}</td>
                    <td>{branches.find((b) => b.id === p.branch_id)?.name || '–'}</td>
                    <td>{p.is_active ? 'Ya' : 'Tidak'}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {adding && <AddUserModal branches={branches} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); load() }} />}
    </div>
  )
}

function EditableName({ p, onSave }) {
  const [v, setV] = useState(p.full_name || '')
  return <input value={v} onChange={(e) => setV(e.target.value)} onBlur={() => v !== (p.full_name || '') && onSave(v)} />
}

function AddUserModal({ branches, onClose, onSaved }) {
  const { branch } = useAuth()
  const toast = useToast()
  const [f, setF] = useState({ name: '', email: '', password: '', role: 'admin', branch_id: branch?.id || branches[0]?.id || '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save(e) {
    e.preventDefault()
    if (f.password.length < 8) return setError('Password minimal 8 karakter.')
    setBusy(true); setError('')
    try {
      const client = createSignupClient()
      const { data, error } = await client.auth.signUp({ email: f.email.trim(), password: f.password, options: { data: { full_name: f.name.trim() } } })
      if (error) throw error
      const uid = data.user?.id
      if (!uid || (data.user.identities && data.user.identities.length === 0)) throw new Error('Email ini sudah terdaftar.')
      const { data: upd, error: e2 } = await supabase.from('profiles').update({ role: f.role, branch_id: f.branch_id, full_name: f.name.trim() }).eq('id', uid).select('id')
      if (e2) throw e2
      if (!upd?.length) throw new Error('Akun dibuat, tetapi peran belum bisa diatur. Hanya Developer yang boleh mengatur akun pengguna.')
      toast(data.session ? 'Akun dibuat. Pengguna bisa langsung login.' : 'Akun dibuat. Pengguna perlu konfirmasi email dulu sebelum login.')
      onSaved()
    } catch (err) { setError(errMsg(err)) }
    setBusy(false)
  }

  return (
    <Modal title="Pengguna baru" onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Batal</button><button className="btn btn-primary" form="user-form" disabled={busy}>{busy ? 'Membuat…' : 'Buat akun'}</button></>}>
      <form id="user-form" onSubmit={save}>
        <ErrorBox error={error} />
        <Field label="Nama" required><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></Field>
        <Field label="Email" required><input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required /></Field>
        <Field label="Password awal" required hint="Minimal 8 karakter. Berikan ke pengguna, minta diganti nanti.">
          <input type="text" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required minLength={8} autoComplete="new-password" />
        </Field>
        <div className="grid-2">
          <Field label="Peran" required>
            <select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
              {Object.entries(ROLE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </Field>
          <Field label="Cabang" required>
            <select value={f.branch_id} onChange={(e) => setF({ ...f, branch_id: e.target.value })} required>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </Field>
        </div>
      </form>
    </Modal>
  )
}

function Branches() {
  const { reload } = useAuth()
  const toast = useToast()
  const [rows, setRows] = useState(null)
  const [editing, setEditing] = useState(null)
  const load = useCallback(async () => {
    const { data } = await supabase.from('branches').select('*').order('created_at')
    setRows(data || [])
  }, [])
  useEffect(() => { load() }, [load])
  if (!rows) return <Loading />
  return (
    <div className="mt">
      <div className="section-head tight">
        <p className="muted small">Saat ini 1 cabang. Cabang baru bisa ditambah kapan saja.</p>
        <button className="btn" onClick={() => setEditing({ code: '', name: '', address: '', phone: '', email: '', ppn_rate: 11, logo_url: '' })}>+ Cabang</button>
      </div>
      <div className="list">
        {rows.map((b) => (
          <button key={b.id} className="list-row" onClick={() => setEditing(b)}>
            <span className="tag">{b.code}</span>
            <div className="grow"><strong>{b.name}</strong><div className="muted small">{b.address || '–'}</div></div>
            <span className="small">PPN {Number(b.ppn_rate)}%</span>
          </button>
        ))}
      </div>
      {editing && <BranchModal b={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); toast('Cabang disimpan'); load(); reload() }} />}
    </div>
  )
}

function BranchModal({ b, onClose, onSaved }) {
  const [f, setF] = useState(b)
  const [error, setError] = useState('')
  const up = (k) => (e) => setF({ ...f, [k]: e.target.value })
  async function save(e) {
    e.preventDefault()
    const payload = { code: f.code.trim().toUpperCase(), name: f.name.trim(), address: f.address || null, phone: f.phone || null, email: f.email || null, logo_url: f.logo_url || null, ppn_rate: Number(f.ppn_rate) || 0 }
    const { error } = b.id ? await supabase.from('branches').update(payload).eq('id', b.id) : await supabase.from('branches').insert(payload)
    if (error) return setError(errMsg(error))
    onSaved()
  }
  return (
    <Modal title={b.id ? 'Ubah cabang' : 'Cabang baru'} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Batal</button><button className="btn btn-primary" form="branch-form">Simpan</button></>}>
      <form id="branch-form" onSubmit={save}>
        <ErrorBox error={error} />
        <div className="grid-2">
          <Field label="Kode" required hint="Dipakai di nomor dokumen, mis. CAB1"><input value={f.code} onChange={up('code')} required /></Field>
          <Field label="Nama" required><input value={f.name} onChange={up('name')} required /></Field>
          <Field label="Telepon"><input value={f.phone || ''} onChange={up('phone')} /></Field>
          <Field label="Email"><input value={f.email || ''} onChange={up('email')} /></Field>
          <Field label="Tarif PPN (%)" hint="Dipakai di invoice (Minggu 2)"><NumberInput value={f.ppn_rate} onChange={(x) => setF({ ...f, ppn_rate: x })} /></Field>
          <Field label="URL logo (opsional)"><input value={f.logo_url || ''} onChange={up('logo_url')} /></Field>
        </div>
        <Field label="Alamat"><textarea rows={2} value={f.address || ''} onChange={up('address')} /></Field>
      </form>
    </Modal>
  )
}
