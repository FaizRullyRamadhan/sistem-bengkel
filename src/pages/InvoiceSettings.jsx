import { useCallback, useEffect, useState } from 'react'
import { supabase, errMsg } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { PageHead, Modal, Field, ErrorBox, Empty, Loading, useToast } from '../components/ui'

// Pengaturan yang dipakai invoice & pembayaran: rekening bank (dan, mulai hari 11, kop & penandatangan).
export default function InvoiceSettings() {
  return (
    <div>
      <PageHead title="Rekening Bank" sub="Rekening tujuan pembayaran pelanggan dan sumber pembayaran ke supplier" />
      <BankAccounts />
    </div>
  )
}

const EMPTY_BANK = { bank_name: '', account_name: '', bank_branch: '', account_number: '', is_default: false, is_active: true }

export function BankAccounts() {
  const { branch } = useAuth()
  const toast = useToast()
  const [rows, setRows] = useState(null)
  const [editing, setEditing] = useState(null)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    const { data } = await supabase.from('bank_accounts').select('*').eq('branch_id', branch.id)
      .order('is_active', { ascending: false }).order('sort_order').order('created_at')
    setRows(data || [])
  }, [branch.id])
  useEffect(() => { load() }, [load])

  async function makeDefault(b) {
    setError('')
    const a = await supabase.from('bank_accounts').update({ is_default: false }).eq('branch_id', branch.id).neq('id', b.id)
    const c = await supabase.from('bank_accounts').update({ is_default: true, is_active: true }).eq('id', b.id)
    if (a.error || c.error) return setError(errMsg(a.error || c.error))
    toast(`${b.bank_name} ${b.account_number} menjadi rekening utama`); load()
  }

  if (!rows) return <Loading />
  return (
    <div className="mt">
      <div className="section-head tight">
        <p className="muted small">Rekening utama otomatis terpilih di invoice baru. Rekening lain bisa dipilih per invoice.</p>
        <button className="btn btn-primary" onClick={() => setEditing(EMPTY_BANK)}>+ Rekening</button>
      </div>
      <ErrorBox error={error} />
      {!rows.length ? <Empty>Belum ada rekening bank.</Empty> : (
        <div className="list">
          {rows.map((b) => (
            <div key={b.id} className={'list-row' + (b.is_active ? '' : ' inactive')}>
              <div className="grow">
                <strong>{b.bank_name} · {b.account_number}</strong> {b.is_default && <span className="badge badge-spk">Utama</span>}
                {!b.is_active && <span className="muted"> (nonaktif)</span>}
                <div className="muted small">a.n. {b.account_name}{b.bank_branch ? ' · Cabang ' + b.bank_branch : ''}</div>
              </div>
              {!b.is_default && b.is_active && <button className="btn btn-sm" onClick={() => makeDefault(b)}>Jadikan utama</button>}
              <button className="btn btn-sm" onClick={() => setEditing(b)}>Ubah</button>
            </div>
          ))}
        </div>
      )}
      {editing && <BankModal bank={editing} branchId={branch.id} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load() }} />}
    </div>
  )
}

function BankModal({ bank, branchId, onClose, onSaved }) {
  const toast = useToast()
  const [b, setB] = useState({ ...EMPTY_BANK, ...bank })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const isNew = !bank.id
  const up = (k) => (e) => setB({ ...b, [k]: e.target.value })

  async function save(e) {
    e.preventDefault()
    setBusy(true); setError('')
    const payload = {
      bank_name: b.bank_name.trim(), account_name: b.account_name.trim(), account_number: b.account_number.trim(),
      bank_branch: b.bank_branch?.trim() || null, is_active: b.is_active, branch_id: branchId,
    }
    if (isNew) {
      const { count } = await supabase.from('bank_accounts').select('id', { count: 'exact', head: true }).eq('branch_id', branchId)
      payload.is_default = !count
      payload.sort_order = count || 0
    }
    const { error } = isNew
      ? await supabase.from('bank_accounts').insert(payload)
      : await supabase.from('bank_accounts').update(payload).eq('id', bank.id)
    setBusy(false)
    if (error) return setError(errMsg(error))
    toast('Rekening disimpan')
    onSaved()
  }

  return (
    <Modal title={isNew ? 'Rekening baru' : 'Ubah rekening'} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Batal</button><button className="btn btn-primary" form="bank-form" disabled={busy}>Simpan</button></>}>
      <form id="bank-form" onSubmit={save}>
        <ErrorBox error={error} />
        <div className="grid-2">
          <Field label="Nama bank" required><input value={b.bank_name} onChange={up('bank_name')} required autoFocus placeholder="BCA" /></Field>
          <Field label="Nomor rekening" required><input value={b.account_number} onChange={up('account_number')} required placeholder="704-530-0102" /></Field>
          <Field label="Atas nama" required><input value={b.account_name} onChange={up('account_name')} required placeholder="PT. 217 AUTO WORKS INDONESIA" /></Field>
          <Field label="Cabang bank"><input value={b.bank_branch || ''} onChange={up('bank_branch')} placeholder="Karawang" /></Field>
        </div>
        {!isNew && <label className="check"><input type="checkbox" checked={b.is_active} onChange={(e) => setB({ ...b, is_active: e.target.checked })} /> Aktif</label>}
      </form>
    </Modal>
  )
}
