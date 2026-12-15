import { useCallback, useEffect, useState } from 'react'
import { supabase, errMsg } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { can } from '../lib/roles'
import { PageHead, Modal, Field, ErrorBox, Empty, Loading, NumberInput, useToast, confirmDialog, QuickEditModal } from '../components/ui'

// Pengaturan yang dipakai estimasi, invoice & pembayaran: kop surat, nomor, rekening bank, penandatangan, kolom tambahan.
export default function InvoiceSettings() {
  const { role } = useAuth()
  const [tab, setTab] = useState('kop')
  const owner = can(role, 'editLetterhead')
  return (
    <div>
      <PageHead title="Pengaturan Invoice" sub="Kop surat & nomor invoice per PT, PPN & TOP, rekening bank, penandatangan, dan kolom tambahan" />
      <div className="seg">
        <button className={tab === 'kop' ? 'on' : ''} onClick={() => setTab('kop')}>Kop surat</button>
        <button className={tab === 'nomor' ? 'on' : ''} onClick={() => setTab('nomor')}>PPN & TOP</button>
        <button className={tab === 'bank' ? 'on' : ''} onClick={() => setTab('bank')}>Rekening bank</button>
        <button className={tab === 'sign' ? 'on' : ''} onClick={() => setTab('sign')}>Penandatangan</button>
        <button className={tab === 'fields' ? 'on' : ''} onClick={() => setTab('fields')}>Kolom tambahan</button>
      </div>
      {tab === 'kop' && <Letterheads canEdit={can(role, 'editKop')} />}
      {tab === 'nomor' && <InvoiceTerms canEdit={owner} />}
      {tab === 'bank' && <BankAccounts />}
      {tab === 'sign' && <Signers />}
      {tab === 'fields' && <FieldDefs canEdit={owner} />}
    </div>
  )
}

const EMPTY_KOP = { company_name: '', invoice_prefix: '', address: '', postal_code: '', city: '', phone: '', email: '', logo_url: '', invoice_footer: '', is_active: true }

// Kop surat: bisa lebih dari satu (mis. dua PT). Kop utama otomatis terpilih di estimasi & invoice baru.
function Letterheads({ canEdit }) {
  const { branch } = useAuth()
  const toast = useToast()
  const [rows, setRows] = useState(null)
  const [editing, setEditing] = useState(null)
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    const { data, error } = await supabase.from('letterheads').select('*').eq('branch_id', branch.id)
      .order('is_active', { ascending: false }).order('is_default', { ascending: false }).order('sort_order').order('created_at')
    if (error) setError(errMsg(error))
    setRows(data || [])
  }, [branch.id])
  useEffect(() => { load() }, [load])

  async function patch(l, p) {
    setError('')
    if (p.is_default) {
      const r = await supabase.from('letterheads').update({ is_default: false }).eq('branch_id', branch.id).neq('id', l.id)
      if (r.error) return setError(errMsg(r.error))
    }
    const { error } = await supabase.from('letterheads').update(p).eq('id', l.id)
    if (error) return setError(errMsg(error))
    if (p.is_default) toast(`${l.company_name} menjadi kop utama`)
    load()
  }

  if (!rows) return <Loading />
  const year = String(new Date().getFullYear()).slice(2)
  return (
    <div className="mt">
      <div className="section-head tight">
        <p className="muted small">Setiap kop punya kode & urutan nomor invoice sendiri. Kop utama otomatis terpilih di estimasi & invoice baru. Kop lain bisa dipilih per dokumen, dan bisa diganti lagi saat cetak.</p>
        {canEdit && <button className="btn btn-primary" onClick={() => setEditing(EMPTY_KOP)}>+ Kop surat</button>}
      </div>
      {!canEdit && <p className="muted small">Kop surat hanya bisa diubah oleh Developer. Anda tetap bisa memilih kop saat membuat atau mencetak estimasi dan invoice.</p>}
      <ErrorBox error={error} />
      {!rows.length ? <Empty>Belum ada kop surat.</Empty> : (
        <div className="list">
          {rows.map((l) => (
            <div key={l.id} className={'list-row' + (l.is_active ? '' : ' inactive')}>
              {l.logo_url ? <img src={l.logo_url} alt="" className="kop-thumb" /> : <span className="kop-thumb" />}
              <div className="grow">
                <strong>{l.company_name}</strong> {l.is_default && <span className="badge badge-spk">Utama</span>}
                {!l.is_active && <span className="muted"> (nonaktif)</span>}
                <div className="muted small">Nomor invoice {l.invoice_prefix}/{year}/INV/…{[l.address, l.city, l.phone, l.email].filter(Boolean).map((x) => ' · ' + x).join('')}</div>
              </div>
              {canEdit && <button className="btn btn-sm" onClick={() => setEditing(l)}>Ubah</button>}
              {canEdit && !l.is_default && l.is_active && <button className="btn btn-sm" onClick={() => patch(l, { is_default: true })}>Jadikan utama</button>}
              {canEdit && !l.is_default && <button className="btn btn-sm" onClick={() => patch(l, { is_active: !l.is_active })}>{l.is_active ? 'Nonaktifkan' : 'Aktifkan'}</button>}
            </div>
          ))}
        </div>
      )}
      {editing && <LetterheadModal kop={editing} branch={branch} count={rows.length} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load() }} />}
    </div>
  )
}

function LetterheadModal({ kop, branch, count, onClose, onSaved }) {
  const toast = useToast()
  const [b, setB] = useState({ ...EMPTY_KOP, ...kop })
  const [file, setFile] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const isNew = !kop.id
  const up = (k) => (e) => setB({ ...b, [k]: e.target.value })
  const t = (v) => (v || '').trim() || null

  async function save(e) {
    e.preventDefault()
    setBusy(true); setError('')
    try {
      let logo_url = b.logo_url || null
      if (file) {
        const ext = (file.name.split('.').pop() || 'png').toLowerCase()
        const path = `logo-${branch.code}-${Date.now()}.${ext}`
        const { error } = await supabase.storage.from('branding').upload(path, file, { contentType: file.type || undefined })
        if (error) throw new Error(`Logo gagal diunggah: ${errMsg(error)}. Pastikan SQL 031 sudah dijalankan di Supabase.`)
        logo_url = supabase.storage.from('branding').getPublicUrl(path).data.publicUrl
      }
      const payload = {
        company_name: b.company_name.trim(), invoice_prefix: b.invoice_prefix.trim().toUpperCase(), address: t(b.address), postal_code: t(b.postal_code), city: t(b.city),
        phone: t(b.phone), email: t(b.email), invoice_footer: t(b.invoice_footer), logo_url,
      }
      const { error } = isNew
        ? await supabase.from('letterheads').insert({ ...payload, branch_id: branch.id, is_default: !count, sort_order: count })
        : await supabase.from('letterheads').update(payload).eq('id', kop.id)
      if (error) throw (error.code === '23505' ? new Error(`Kode nomor invoice "${payload.invoice_prefix}" sudah dipakai kop lain.`) : error)
      toast('Kop surat disimpan')
      onSaved()
    } catch (err) { setError(errMsg(err)) }
    setBusy(false)
  }

  return (
    <Modal title={isNew ? 'Kop surat baru' : 'Ubah kop surat'} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Batal</button><button className="btn btn-primary" form="kop-form" disabled={busy}>{busy ? 'Menyimpan…' : 'Simpan'}</button></>}>
      <form id="kop-form" onSubmit={save}>
        <ErrorBox error={error} />
        <div className="grid-2">
          <Field label="Nama perusahaan (judul kop)" required><input value={b.company_name} onChange={up('company_name')} required autoFocus placeholder="PT. 217 AUTOWORKS INDONESIA" /></Field>
          <Field label="Kota (untuk tanggal tanda tangan)"><input value={b.city || ''} onChange={up('city')} placeholder="Karawang" /></Field>
          <Field label="Kode nomor invoice" required hint={`Contoh nomor: ${(b.invoice_prefix || 'AWI').toUpperCase()}/${String(new Date().getFullYear()).slice(2)}/INV/0001 (urut per tahun, terpisah per kop)${isNew ? '' : '. Mengganti kode tidak mengubah nomor invoice yang sudah terbit.'}`}>
            <input value={b.invoice_prefix || ''} onChange={up('invoice_prefix')} required placeholder="AWI" />
          </Field>
        </div>
        <Field label="Alamat"><input value={b.address || ''} onChange={up('address')} placeholder="Jl. Raya Curug Kosambi - Sumur Kondang, Kec. Klari, Kab. Karawang, Jawa Barat" /></Field>
        <div className="grid-2">
          <Field label="Kode pos"><input value={b.postal_code || ''} onChange={up('postal_code')} /></Field>
          <Field label="No. HP"><input value={b.phone || ''} onChange={up('phone')} /></Field>
          <Field label="Email"><input type="email" value={b.email || ''} onChange={up('email')} /></Field>
          <Field label="Logo" hint={b.logo_url ? 'Sudah ada logo. Pilih file baru untuk mengganti.' : 'PNG/JPG, sebaiknya latar transparan'}>
            <input type="file" accept="image/*" onChange={(e) => setFile(e.target.files?.[0] || null)} />
          </Field>
        </div>
        {b.logo_url && <img src={b.logo_url} alt="Logo" className="photo-preview" />}
        <Field label="Catatan kaki invoice" hint="Kosongkan untuk memakai: Apabila sudah menerima invoice harap konfirmasi ke alamat email : (email di atas)">
          <input value={b.invoice_footer || ''} onChange={up('invoice_footer')} />
        </Field>
      </form>
    </Modal>
  )
}

// PPN & TOP invoice tetap per cabang (berlaku untuk semua kop).
function InvoiceTerms({ canEdit }) {
  const { branch, reload } = useAuth()
  const toast = useToast()
  const [b, setB] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { supabase.from('branches').select('*').eq('id', branch.id).single().then(({ data }) => setB(data)) }, [branch.id])
  if (!b) return <Loading />
  const up = (k) => (e) => setB({ ...b, [k]: e.target.value })

  async function save(e) {
    e.preventDefault()
    setBusy(true); setError('')
    const payload = {
      invoice_top_days: Number(b.invoice_top_days) || 0,
      invoice_top_note: b.invoice_top_note || '', ppn_rate: Number(b.ppn_rate) || 0,
    }
    const { error } = await supabase.rpc('save_invoice_terms', { p_branch: b.id, p: payload })
    setBusy(false)
    if (error) return setError(errMsg(error))
    setB({ ...b, ...payload })
    toast('Syarat invoice disimpan')
    reload()
  }

  return (
    <form className="card mt" onSubmit={save}>
      <p className="muted small">Kode & urutan nomor invoice diatur per kop surat (tab Kop surat).</p>
      <ErrorBox error={error} />
      {!canEdit && <p className="muted small">Hanya Pemilik atau Kepala Bengkel yang bisa mengubah syarat invoice.</p>}
      <fieldset disabled={!canEdit} className="plain">
        <div className="grid-2">
          <Field label="Tarif PPN (%)"><NumberInput value={b.ppn_rate} onChange={(v) => setB({ ...b, ppn_rate: v })} /></Field>
          <Field label="TOP bawaan (hari kerja)" hint="Senin–Sabtu, Minggu dilewati"><NumberInput value={b.invoice_top_days} onChange={(v) => setB({ ...b, invoice_top_days: v })} step="1" /></Field>
          <Field label="Note di invoice"><input value={b.invoice_top_note || ''} onChange={up('invoice_top_note')} placeholder="TOP 30 Hari Kerja" /></Field>
        </div>
        {canEdit && <button className="btn btn-primary" disabled={busy}>{busy ? 'Menyimpan…' : 'Simpan'}</button>}
      </fieldset>
    </form>
  )
}

function Signers() {
  const { branch } = useAuth()
  const toast = useToast()
  const [rows, setRows] = useState(null)
  const [f, setF] = useState({ name: '', title: '' })
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(null)
  const load = useCallback(async () => {
    const { data } = await supabase.from('invoice_signers').select('*').eq('branch_id', branch.id)
      .order('is_active', { ascending: false }).order('sort_order').order('created_at')
    setRows(data || [])
  }, [branch.id])
  useEffect(() => { load() }, [load])

  async function add(e) {
    e.preventDefault()
    setError('')
    const { error } = await supabase.from('invoice_signers').insert({
      branch_id: branch.id, name: f.name.trim(), title: f.title.trim() || null, is_default: !rows?.length, sort_order: rows?.length || 0,
    })
    if (error) return setError(errMsg(error))
    setF({ name: '', title: '' }); toast('Penandatangan ditambahkan'); load()
  }
  async function patch(s, p) {
    setError('')
    if (p.is_default) {
      const r = await supabase.from('invoice_signers').update({ is_default: false }).eq('branch_id', branch.id).neq('id', s.id)
      if (r.error) return setError(errMsg(r.error))
    }
    const { error } = await supabase.from('invoice_signers').update(p).eq('id', s.id)
    if (error) return setError(errMsg(error))
    load()
  }

  if (!rows) return <Loading />
  return (
    <div className="mt">
      <p className="muted small">Penandatangan utama otomatis terpilih di invoice baru, dan bisa diganti saat cetak.</p>
      <ErrorBox error={error} />
      <form className="card row gap wrap" onSubmit={add}>
        <input className="grow" placeholder="Nama, mis. Yanti Gantini" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required aria-label="Nama" />
        <input placeholder="Jabatan, mis. Direktur" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} aria-label="Jabatan" />
        <button className="btn btn-primary">Tambah</button>
      </form>
      {!rows.length ? <Empty>Belum ada penandatangan.</Empty> : (
        <div className="list">
          {rows.map((s) => (
            <div key={s.id} className={'list-row' + (s.is_active ? '' : ' inactive')}>
              <div className="grow"><strong>{s.name}</strong> {s.is_default && <span className="badge badge-spk">Utama</span>}<div className="muted small">{s.title}</div></div>
              <button className="btn btn-sm" onClick={() => setEditing(s)}>Ubah</button>
              {!s.is_default && s.is_active && <button className="btn btn-sm" onClick={() => patch(s, { is_default: true })}>Jadikan utama</button>}
              <button className="btn btn-sm" onClick={() => patch(s, { is_active: !s.is_active, ...(s.is_active ? { is_default: false } : {}) })}>{s.is_active ? 'Nonaktifkan' : 'Aktifkan'}</button>
            </div>
          ))}
        </div>
      )}
      {editing && (
        <QuickEditModal title="Ubah penandatangan" initial={editing} onClose={() => setEditing(null)}
          fields={[{ key: 'name', label: 'Nama', required: true }, { key: 'title', label: 'Jabatan', placeholder: 'mis. Direktur' }]}
          onSubmit={async (v) => {
            const { error } = await supabase.from('invoice_signers').update({ name: v.name, title: v.title || null }).eq('id', editing.id)
            if (error) return errMsg(error)
            setEditing(null); toast('Penandatangan disimpan'); load()
          }} />
      )}
    </div>
  )
}

function FieldDefs({ canEdit }) {
  const { branch } = useAuth()
  const [rows, setRows] = useState(null)
  const [label, setLabel] = useState('')
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(null)
  const load = useCallback(async () => {
    const { data } = await supabase.from('invoice_field_defs').select('*').eq('branch_id', branch.id).order('sort_order')
    setRows(data || [])
  }, [branch.id])
  useEffect(() => { load() }, [load])
  async function add(e) {
    e.preventDefault()
    setError('')
    const key = 'f_' + label.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')
    const { error } = await supabase.from('invoice_field_defs').insert({ branch_id: branch.id, field_key: key, label: label.trim(), sort_order: (rows?.length || 0) + 1 })
    if (error) return setError(errMsg(error))
    setLabel(''); load()
  }
  async function remove(d) {
    if (!(await confirmDialog(`Hapus kolom "${d.label}"? Isian yang sudah ada di invoice lama tetap tersimpan.`, { title: 'Hapus kolom', ok: 'Hapus', danger: true }))) return
    const { error } = await supabase.from('invoice_field_defs').delete().eq('id', d.id)
    if (error) return setError(errMsg(error))
    load()
  }
  if (!rows) return <Loading />
  const builtin = ['no_po', 'no_spk', 'no_polisi', 'no_klaim', 'asuransi']
  return (
    <div className="mt">
      <p className="muted small">Kolom ini muncul di bawah No. Kwitansi. No. SPK, No. PO, No. Klaim, dan Asuransi terisi otomatis dari work order. Kolom yang tampil dipilih per invoice / saat cetak.</p>
      <ErrorBox error={error} />
      {canEdit && (
        <form className="card row gap wrap" onSubmit={add}>
          <input className="grow" placeholder="Nama kolom baru, mis. No. Surat Jalan" value={label} onChange={(e) => setLabel(e.target.value)} required aria-label="Nama kolom" />
          <button className="btn btn-primary">Tambah kolom</button>
        </form>
      )}
      <div className="list">
        {rows.map((d) => (
          <div key={d.id} className="list-row">
            <strong className="grow">{d.label}</strong>
            {builtin.includes(d.field_key) && <span className="muted small">otomatis</span>}
            {canEdit && <button className="btn btn-sm" onClick={() => setEditing(d)}>Ubah nama</button>}
            {!builtin.includes(d.field_key) && canEdit && <button className="btn btn-sm" onClick={() => remove(d)}>Hapus</button>}
          </div>
        ))}
      </div>
      {editing && (
        <QuickEditModal title="Ubah nama kolom" initial={editing} onClose={() => setEditing(null)}
          fields={[{ key: 'label', label: 'Nama kolom', required: true, hint: 'Nama yang tampil di invoice. Isian di invoice lama tetap tersimpan.' }]}
          onSubmit={async (v) => {
            const { error } = await supabase.from('invoice_field_defs').update({ label: v.label }).eq('id', editing.id)
            if (error) return errMsg(error)
            setEditing(null); load()
          }} />
      )}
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
