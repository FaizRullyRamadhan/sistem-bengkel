import { useCallback, useEffect, useRef, useState } from 'react'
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

// Ambil semua biaya di periode, 1000 baris per permintaan (batas server), supaya totalnya tidak terpotong.
const PAGE = 1000
async function fetchExpenses(branchId, from, to) {
  const all = []
  for (;;) {
    const { data, error } = await supabase.from('operating_expenses').select(EXP_SELECT).eq('branch_id', branchId)
      .gte('expense_date', from).lte('expense_date', to)
      .order('expense_date', { ascending: false }).order('created_at', { ascending: false }).order('id')
      .range(all.length, all.length + PAGE - 1)
    if (error) return { data: [], error }
    all.push(...data)
    if (data.length < PAGE) return { data: all, error: null }
  }
}

// Nama periode: satu bulan penuh = "Desember 2026", satu hari = "30 Des 2026", selain itu = "1 Des 2026 – 7 Des 2026"
const fullMonth = (a, b) => (a === monthStart(a.slice(0, 7)) && b === monthEnd(a.slice(0, 7)) ? a.slice(0, 7) : '')
const periodName = (a, b) => (fullMonth(a, b) ? monthName(fullMonth(a, b)) : a === b ? tanggal(a) : `${tanggal(a)} – ${tanggal(b)}`)

// Biaya operasional bengkel (gaji, listrik, sewa, air, dll.). Dicatat Pemilik, Admin, Finance.
// Dipakai di laporan laba bersih (hanya Pemilik & Developer).
export default function Expenses() {
  const { branch } = useAuth()
  const toast = useToast()
  const [from, setFrom] = useState(monthStart(thisMonth()))
  const [to, setTo] = useState(monthEnd(thisMonth()))
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const [modal, setModal] = useState(null)   // { entry? }

  // Tanggal terbalik (Dari lebih akhir dari Sampai) tetap dibaca sebagai periode yang sama
  const a = from <= to ? from : to, b = from <= to ? to : from
  const month = fullMonth(a, b), period = periodName(a, b)
  const setRange = (x, y) => { setFrom(x); setTo(y) }

  const lastReq = useRef(0)
  const load = useCallback(async () => {
    const req = ++lastReq.current
    setError('')
    const e = await fetchExpenses(branch.id, a, b)
    if (req !== lastReq.current) return // tanggal sudah diganti lagi, abaikan jawaban lama
    if (e.error) setError(errMsg(e.error))
    setRows(e.data)
  }, [branch.id, a, b])
  useEffect(() => { setRows(null); load() }, [load])

  const list = rows || []
  const total = list.reduce((s, r) => s + Number(r.amount), 0)
  const byCat = {}
  for (const r of list) byCat[r.category] = (byCat[r.category] || 0) + Number(r.amount)
  const cats = Object.entries(byCat).sort((a, b) => b[1] - a[1])

  async function remove(r) {
    if (!(await confirmDialog(`Hapus biaya ${r.category}${r.description ? ' (' + r.description + ')' : ''} sebesar ${rupiah(r.amount)} tanggal ${tanggal(r.expense_date)}?`,
      { title: 'Hapus biaya', ok: 'Hapus', danger: true }))) return
    const { error } = await supabase.from('operating_expenses').delete().eq('id', r.id)
    if (error) return toast(errMsg(error), 'error')
    toast('Biaya dihapus')
    load()
  }

  const saved = () => { setModal(null); load() }

  return (
    <div>
      <PageHead title="Biaya Operasional" sub="Catat biaya bengkel, misalnya gaji, listrik, sewa, dan air. Biaya ini mengurangi laba kotor di laporan laba bersih.">
        <button className="btn btn-primary" onClick={() => setModal({})}>+ Catat biaya</button>
      </PageHead>

      <div className="filters">
        <label className="row gap small">Bulan <input type="month" value={month} onChange={(e) => e.target.value && setRange(monthStart(e.target.value), monthEnd(e.target.value))} /></label>
        <label className="row gap small">Dari <input type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label>
        <label className="row gap small">Sampai <input type="date" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} /></label>
        <button className="btn btn-sm" onClick={() => setRange(today(), today())}>Hari ini</button>
        <span className="grow" />
        {list.length > 0 && <ReportButtons report={() => ({
          title: 'Biaya operasional ' + period, fileName: `biaya_operasional_${month || (a === b ? a : a + '_' + b)}`,
          subtitle: `${month ? `${tanggal(a)} – ${tanggal(b)} · ` : ''}${list.length} biaya`,
          columns: [{ label: 'Tanggal', type: 'date' }, { label: 'Kategori' }, { label: 'Keterangan' }, { label: 'Dicatat oleh', excelOnly: true }, { label: 'Jumlah', type: 'money' }],
          rows: [...list].reverse().map((r) => [r.expense_date, r.category, r.description, r.creator_name, Number(r.amount)]),
          totals: ['TOTAL', null, null, null, total],
        })} />}
      </div>
      <ErrorBox error={error} />

      {!rows ? <Loading /> : (
        <>
          <div className="stat-row stat-row-3">
            <div className="stat"><b className="stat-money">{rupiah(total)}</b><span>Total biaya {period} ({list.length})</span></div>
            {cats.slice(0, 2).map(([c, v]) => <div key={c} className="stat"><b className="stat-money">{rupiah(v)}</b><span>{c}</span></div>)}
          </div>
          {cats.length > 2 && (
            <p className="small muted">Per kategori: {cats.map(([c, v]) => `${c} ${rupiah(v)}`).join(' · ')}</p>
          )}
          {!list.length ? <Empty>Belum ada biaya yang dicatat di {period}.</Empty> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Tanggal</th><th>Kategori</th><th>Keterangan</th><th className="r">Jumlah</th><th /></tr></thead>
                <tbody>
                  {list.map((r) => (
                    <tr key={r.id}>
                      <td className="nowrap">{tanggal(r.expense_date)}<div className="small muted">{r.creator_name || ''}</div></td>
                      <td>{r.category}</td>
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

      {modal && <ExpenseModal entry={modal.entry} from={a} to={b} branchId={branch.id} onClose={() => setModal(null)} onSaved={saved} />}
    </div>
  )
}

// Kategori diketik sendiri. Saran hanya dari kategori yang pernah dicatat di cabang ini (tanpa daftar bawaan).
function CategoryInput({ value, onChange, branchId }) {
  const [used, setUsed] = useState([])
  useEffect(() => {
    supabase.from('operating_expenses').select('category').eq('branch_id', branchId).order('expense_date', { ascending: false }).limit(2000)
      .then(({ data }) => setUsed([...new Set((data || []).map((x) => x.category.trim()))].sort((a, b) => a.localeCompare(b, 'id'))))
  }, [branchId])
  return (
    <>
      <input list={used.length ? 'expense-cats' : undefined} value={value} onChange={(e) => onChange(e.target.value)} required placeholder="Ketik kategori, mis. Listrik" />
      {used.length > 0 && <datalist id="expense-cats">{used.map((c) => <option key={c} value={c} />)}</datalist>}
    </>
  )
}

function ExpenseModal({ entry, from, to, branchId, onClose, onSaved }) {
  const toast = useToast()
  const defDate = from <= today() && today() <= to ? today() : from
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
