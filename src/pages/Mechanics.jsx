import { useCallback, useEffect, useState } from 'react'
import { supabase, errMsg } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { PageHead, Empty, Loading, ErrorBox, QuickEditModal, useToast } from '../components/ui'

export default function Mechanics() {
  const { branch } = useAuth()
  const [rows, setRows] = useState(null)
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(null)
  const toast = useToast()
  const load = useCallback(async () => {
    const { data } = await supabase.from('mechanics').select('*').eq('branch_id', branch.id).order('is_active', { ascending: false }).order('name')
    setRows(data || [])
  }, [branch.id])
  useEffect(() => { load() }, [load])

  async function add(e) {
    e.preventDefault()
    setError('')
    const { error } = await supabase.from('mechanics').insert({ name: name.trim(), phone: phone || null, branch_id: branch.id })
    if (error) return setError(errMsg(error))
    setName(''); setPhone(''); load()
  }
  async function toggle(m) {
    const { error } = await supabase.from('mechanics').update({ is_active: !m.is_active }).eq('id', m.id)
    if (error) return setError(errMsg(error))
    load()
  }

  return (
    <div>
      <PageHead title="Mekanik" sub={`Mekanik tidak login. Namanya dipilih di work order. Cabang: ${branch.name}`} />
      <ErrorBox error={error} />
      <form className="card row gap wrap" onSubmit={add}>
        <input className="grow" placeholder="Nama mekanik" value={name} onChange={(e) => setName(e.target.value)} required />
        <input type="tel" placeholder="No. HP (opsional)" value={phone} onChange={(e) => setPhone(e.target.value)} />
        <button className="btn btn-primary">Tambah</button>
      </form>
      {!rows ? <Loading /> : !rows.length ? <Empty>Belum ada mekanik.</Empty> : (
        <div className="list">
          {rows.map((m) => (
            <div key={m.id} className={'list-row' + (m.is_active ? '' : ' inactive')}>
              <strong className="grow">{m.name}</strong>
              <span className="muted">{m.phone}</span>
              <button className="btn btn-sm" onClick={() => setEditing(m)}>Ubah</button>
              <button className="btn btn-sm" onClick={() => toggle(m)}>{m.is_active ? 'Nonaktifkan' : 'Aktifkan'}</button>
            </div>
          ))}
        </div>
      )}
      {editing && (
        <QuickEditModal title="Ubah mekanik" initial={editing} onClose={() => setEditing(null)}
          fields={[{ key: 'name', label: 'Nama mekanik', required: true }, { key: 'phone', label: 'No. HP', type: 'tel', placeholder: 'Opsional' }]}
          onSubmit={async (v) => {
            const { error } = await supabase.from('mechanics').update({ name: v.name, phone: v.phone || null }).eq('id', editing.id)
            if (error) return errMsg(error)
            setEditing(null); toast('Mekanik disimpan'); load()
          }} />
      )}
    </div>
  )
}
