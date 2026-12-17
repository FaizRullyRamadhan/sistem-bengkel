import { useCallback, useEffect, useState } from 'react'
import { supabase, errMsg } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { rupiah, tanggal, today } from '../lib/format'
import { PageHead, Empty, Loading, ErrorBox, Modal, Field, NumberInput, useToast, confirmDialog } from '../components/ui'
import { ReportButtons } from '../components/Preview'

export const thisMonth = () => today().slice(0, 7)
export const monthStart = (m) => m + '-01'
export function monthEnd(m) {
  const [y, mo] = m.split('-').map(Number)
  return m + '-' + String(new Date(y, mo, 0).getDate()).padStart(2, '0')
}
export const monthName = (m) => new Date(m + '-01T00:00:00').toLocaleDateString('id-ID', { month: 'long', year: 'numeric' })
const EXP_SELECT = '*, creator_name'

// Biaya operasional bengkel (gaji, listrik, sewa, air, dll.). Dicatat Pemilik, Admin, Finance.
// Dipakai di laporan laba bersih (hanya Pemilik & Developer).
export default function Expenses() {
  const { branch } = useAuth()
  const toast = useToast()
  const [month, setMonth] = useState(thisMonth())
  const [rows, setRows] = useState(null)
  const [recurring, setRecurring] = useState([])
  const [error, setError] = useState('')
  const [modal, setModal] = useState(null)   // { entry? }
  const [rModal, setRModal] = useState(null) // { entry? }
  const [showRec, setShowRec] = useState(false)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setError('')
    const [e, r] = await Promise.all([
      supabase.from('operating_expenses').select(EXP_SELECT).eq('branch_id', branch.id)
        .gte('expense_date', monthStart(month)).lte('expense_date', monthEnd(month))
        .order('expense_date', { ascending: false }).order('created_at', { ascending: false }).limit(2000),
      supabase.from('recurring_expenses').select('*').eq('branch_id', branch.id).order('day_of_month').order('category'),
    ])
    if (e.error || r.error) setError(errMsg(e.error || r.error))
    setRows(e.data || [])
    setRecurring(r.data || [])
  }, [branch.id, month])
  useEffect(() => { setRows(null); load() }, [load])

  const list = rows || []
  const total = list.reduce((s, r) => s + Number(r.amount), 0)
  const byCat = {}
  for (const r of list) byCat[r.category] = (byCat[r.category] || 0) + Number(r.amount)
  const cats = Object.entries(byCat).sort((a, b) => b[1] - a[1])
  const done = new Set(list.filter((r) => r.recurring_id).map((r) => r.recurring_id))
  const pending = recurring.filter((r) => r.is_active && !done.has(r.id))

  async function fillRecurring() {
    setBusy(true)
    const { data, error } = await supabase.rpc('fill_recurring_expenses', { p_branch: branch.id, p_month: monthStart(month) })
    setBusy(false)
    if (error) return toast(errMsg(error), 'error')
    toast(data ? `${data} biaya rutin dicatat untuk ${monthName(month)}` : 'Semua biaya rutin bulan ini sudah tercatat')
    load()
  }

  async function remove(r) {
    if (!(await confirmDialog(`Hapus biaya ${r.category}${r.description ? ' (' + r.description + ')' : ''} sebesar ${rupiah(r.amount)} tanggal ${tanggal(r.expense_date)}?`,
      { title: 'Hapus biaya', ok: 'Hapus', danger: true }))) return
    const { error } = await supabase.from('operating_expenses').delete().eq('id', r.id)
    if (error) return toast(errMsg(error), 'error')
    toast('Biaya dihapus')
    load()
  }

  const saved = () => { setModal(null); setRModal(null); load() }

  return (
    <div>
      <PageHead title="Biaya Operasional" sub="Catat biaya bengkel per bulan, misalnya gaji, listrik, sewa, dan air. Biaya ini mengurangi laba kotor di laporan laba bersih.">
        <button className="btn btn-primary" onClick={() => setModal({})}>+ Catat biaya</button>
      </PageHead>

      <div className="filters">
        <label className="row gap small">Bulan <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} /></label>
        <span className="grow" />
        {list.length > 0 && <ReportButtons report={() => ({
          title: 'Biaya operasional ' + monthName(month), fileName: `biaya_operasional_${month}`,
          subtitle: `${tanggal(monthStart(month))} – ${tanggal(monthEnd(month))} · ${list.length} biaya`,
          columns: [{ label: 'Tanggal', type: 'date' }, { label: 'Kategori' }, { label: 'Keterangan' }, { label: 'Dicatat oleh', excelOnly: true }, { label: 'Jumlah', type: 'money' }],
          rows: [...list].reverse().map((r) => [r.expense_date, r.category, r.description, r.creator_name, Number(r.amount)]),
          totals: ['TOTAL', null, null, null, total],
        })} />}
      </div>
      <ErrorBox error={error} />

      {pending.length > 0 && (
        <div className="alert alert-info row gap wrap">
          <span className="grow">{pending.length} biaya rutin belum dicatat untuk {monthName(month)} ({pending.slice(0, 4).map((r) => r.category).join(', ')}{pending.length > 4 ? ', …' : ''}, total {rupiah(pending.reduce((s, r) => s + Number(r.amount), 0))}).</span>
          <button className="btn btn-sm btn-primary" disabled={busy} onClick={fillRecurring}>{busy ? 'Mencatat…' : 'Catat biaya rutin'}</button>
        </div>
      )}

      {!rows ? <Loading /> : (
        <>
          <div className="stat-row stat-row-3">
            <div className="stat"><b className="stat-money">{rupiah(total)}</b><span>Total biaya {monthName(month)} ({list.length})</span></div>
            {cats.slice(0, 2).map(([c, v]) => <div key={c} className="stat"><b className="stat-money">{rupiah(v)}</b><span>{c}</span></div>)}
          </div>
          {cats.length > 2 && (
            <p className="small muted">Per kategori: {cats.map(([c, v]) => `${c} ${rupiah(v)}`).join(' · ')}</p>
          )}
          {!list.length ? <Empty>Belum ada biaya yang dicatat di {monthName(month)}.</Empty> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Tanggal</th><th>Kategori</th><th>Keterangan</th><th className="r">Jumlah</th><th /></tr></thead>
                <tbody>
                  {list.map((r) => (
                    <tr key={r.id}>
                      <td className="nowrap">{tanggal(r.expense_date)}<div className="small muted">{r.creator_name || ''}</div></td>
                      <td>{r.category}{r.recurring_id && <div className="small muted">biaya rutin</div>}</td>
                      <td>{r.description || <span className="muted">–</span>}</td>
                      <td className="r nowrap"><b>{rupiah(r.amount)}</b></td>
                      <td className="r nowrap">
                        <button className="btn btn-sm" onClick={() => setModal({ entry: r })}>Ubah</button>
                        <button className="btn btn-sm btn-danger-o" onClick={() => remove(r)}>Hapus</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      <div className="section-head tight mt">
        <h3 className="section-title">Biaya rutin ({recurring.filter((r) => r.is_active).length} aktif)</h3>
        <div className="row gap">
          <button className="btn btn-sm" onClick={() => setShowRec(!showRec)}>{showRec ? 'Sembunyikan' : 'Lihat daftar'}</button>
          <button className="btn btn-sm" onClick={() => { setShowRec(true); setRModal({}) }}>+ Biaya rutin</button>
        </div>
      </div>
      <p className="small muted">Biaya yang sama tiap bulan, misalnya sewa atau gaji tetap. Tekan <b>Catat biaya rutin</b> sekali per bulan untuk menyalinnya ke bulan itu; jumlahnya masih bisa diubah setelah dicatat (mis. listrik).</p>
      {showRec && (!recurring.length ? <Empty>Belum ada biaya rutin.</Empty> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Tiap tanggal</th><th>Kategori</th><th>Keterangan</th><th className="r">Jumlah</th><th /></tr></thead>
            <tbody>
              {recurring.map((r) => (
                <tr key={r.id} className={r.is_active ? '' : 'muted'}>
                  <td className="nowrap">{r.day_of_month}{!r.is_active && <div className="small">tidak aktif</div>}</td>
                  <td>{r.category}</td>
                  <td>{r.description || <span className="muted">–</span>}</td>
                  <td className="r nowrap">{rupiah(r.amount)}</td>
                  <td className="r nowrap"><button className="btn btn-sm" onClick={() => setRModal({ entry: r })}>Ubah</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}

      {modal && <ExpenseModal entry={modal.entry} month={month} branchId={branch.id} onClose={() => setModal(null)} onSaved={saved} />}
      {rModal && <RecurringModal entry={rModal.entry} branchId={branch.id} onClose={() => setRModal(null)} onSaved={saved} />}
    </div>
  )
}

// Kategori diketik sendiri. Saran hanya dari kategori yang pernah dicatat di cabang ini (tanpa daftar bawaan).
function CategoryInput({ value, onChange, branchId }) {
  const [used, setUsed] = useState([])
  useEffect(() => {
    Promise.all([
      supabase.from('operating_expenses').select('category').eq('branch_id', branchId).order('expense_date', { ascending: false }).limit(2000),
      supabase.from('recurring_expenses').select('category').eq('branch_id', branchId),
    ]).then(([e, r]) => setUsed([...new Set([...(r.data || []), ...(e.data || [])].map((x) => x.category.trim()))].sort((a, b) => a.localeCompare(b, 'id'))))
  }, [branchId])
  return (
    <>
      <input list={used.length ? 'expense-cats' : undefined} value={value} onChange={(e) => onChange(e.target.value)} required placeholder="Ketik kategori, mis. Listrik" />
      {used.length > 0 && <datalist id="expense-cats">{used.map((c) => <option key={c} value={c} />)}</datalist>}
    </>
  )
}

function ExpenseModal({ entry, month, branchId, onClose, onSaved }) {
  const toast = useToast()
  const defDate = month === thisMonth() ? today() : monthStart(month)
  const blank = { category: '', expense_date: defDate, amount: '', description: '' }
  const [f, setF] = useState(entry ? { category: entry.category, expense_date: entry.expense_date, amount: Number(entry.amount), description: entry.description || '' } : blank)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [added, setAdded] = useState(0)

  async function save(e, again) {
    e?.preventDefault()
    const form = document.getElementById('expense-form')
    if (form && !form.reportValidity()) return
    if (!(Number(f.amount) > 0)) return setError('Jumlah harus lebih dari 0.')
    setBusy(true); setError('')
    const row = { category: f.category.trim(), expense_date: f.expense_date, amount: Math.round(Number(f.amount)), description: f.description.trim() || null }
    const { error } = entry
      ? await supabase.from('operating_expenses').update(row).eq('id', entry.id)
      : await supabase.from('operating_expenses').insert({ ...row, branch_id: branchId })
    setBusy(false)
    if (error) return setError(errMsg(error))
    toast(entry ? 'Biaya diperbarui' : 'Biaya dicatat')
    if (again) { setF({ ...blank, expense_date: f.expense_date }); setAdded((n) => n + 1); return }
    onSaved()
  }

  return (
    <Modal title={entry ? 'Ubah biaya operasional' : 'Catat biaya operasional'} onClose={added ? onSaved : onClose}
      footer={<>
        <button type="button" className="btn" onClick={added ? onSaved : onClose}>{added ? 'Selesai' : 'Batal'}</button>
        {!entry && <button type="button" className="btn" onClick={(e) => save(e, true)} disabled={busy}>Simpan & tambah lagi</button>}
        <button className="btn btn-primary" form="expense-form" disabled={busy}>{busy ? 'Menyimpan…' : 'Simpan'}</button>
      </>}>
      <form id="expense-form" onSubmit={save}>
        <ErrorBox error={error} />
        {added > 0 && <div className="alert alert-info">{added} biaya sudah dicatat. Isi biaya berikutnya atau tekan Selesai.</div>}
        <div className="grid-2">
          <Field label="Kategori" required><CategoryInput value={f.category} onChange={(v) => setF({ ...f, category: v })} branchId={branchId} /></Field>
          <Field label="Tanggal" required><input type="date" value={f.expense_date} onChange={(e) => setF({ ...f, expense_date: e.target.value })} required /></Field>
        </div>
        <Field label="Jumlah (Rp)" required><NumberInput value={f.amount} onChange={(v) => setF({ ...f, amount: v })} step={1} min="1" required /></Field>
        <Field label="Keterangan"><input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="Opsional, mis. token listrik bulan Desember" /></Field>
      </form>
    </Modal>
  )
}

function RecurringModal({ entry, branchId, onClose, onSaved }) {
  const toast = useToast()
  const [f, setF] = useState(entry
    ? { category: entry.category, amount: Number(entry.amount), day_of_month: entry.day_of_month, description: entry.description || '', is_active: entry.is_active }
    : { category: '', amount: '', day_of_month: 1, description: '', is_active: true })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save(e) {
    e?.preventDefault()
    const form = document.getElementById('recurring-form')
    if (form && !form.reportValidity()) return
    if (!(Number(f.amount) > 0)) return setError('Jumlah harus lebih dari 0.')
    setBusy(true); setError('')
    const row = { category: f.category.trim(), amount: Math.round(Number(f.amount)), day_of_month: Number(f.day_of_month) || 1,
      description: f.description.trim() || null, is_active: f.is_active }
    const { error } = entry
      ? await supabase.from('recurring_expenses').update(row).eq('id', entry.id)
      : await supabase.from('recurring_expenses').insert({ ...row, branch_id: branchId })
    setBusy(false)
    if (error) return setError(errMsg(error))
    toast(entry ? 'Biaya rutin diperbarui' : 'Biaya rutin ditambahkan')
    onSaved()
  }

  async function remove() {
    if (!(await confirmDialog(`Hapus biaya rutin ${entry.category}? Biaya yang sudah tercatat di bulan-bulan sebelumnya tidak ikut terhapus.`,
      { title: 'Hapus biaya rutin', ok: 'Hapus', danger: true }))) return
    const { error } = await supabase.from('recurring_expenses').delete().eq('id', entry.id)
    if (error) return setError(errMsg(error))
    toast('Biaya rutin dihapus')
    onSaved()
  }

  return (
    <Modal title={entry ? 'Ubah biaya rutin' : 'Tambah biaya rutin'} onClose={onClose}
      footer={<>
        {entry && <button type="button" className="btn btn-danger-o" onClick={remove}>Hapus</button>}
        <button type="button" className="btn" onClick={onClose}>Batal</button>
        <button className="btn btn-primary" form="recurring-form" disabled={busy}>{busy ? 'Menyimpan…' : 'Simpan'}</button>
      </>}>
      <form id="recurring-form" onSubmit={save}>
        <ErrorBox error={error} />
        <div className="grid-2">
          <Field label="Kategori" required><CategoryInput value={f.category} onChange={(v) => setF({ ...f, category: v })} branchId={branchId} /></Field>
          <Field label="Tiap tanggal" hint="1–31. Bulan yang lebih pendek memakai tanggal terakhir." required>
            <NumberInput value={f.day_of_month} onChange={(v) => setF({ ...f, day_of_month: v })} step={1} min="1" max="31" required />
          </Field>
        </div>
        <Field label="Jumlah per bulan (Rp)" required><NumberInput value={f.amount} onChange={(v) => setF({ ...f, amount: v })} step={1} min="1" required /></Field>
        <Field label="Keterangan"><input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="Opsional, mis. sewa ruko" /></Field>
        {entry && (
          <label className="row gap small"><input type="checkbox" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} /> Aktif (ikut dicatat tiap bulan)</label>
        )}
      </form>
    </Modal>
  )
}
