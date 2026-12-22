import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase, errMsg } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { can } from '../lib/roles'
import { PAY_METHOD } from '../lib/finance'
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
const PAY_SELECT = 'id, paid_at, created_at, amount, method, notes, purchase:purchases!inner(id, number, supplier_invoice_no, payment_term, branch_id, supplier:suppliers(name))'
const DEBT_CATEGORY = 'Bayar hutang supplier'

// Nota tunai yang langsung lunas saat dibuat bukan pembayaran hutang (catatannya diisi otomatis oleh create_purchase).
const isDebtPayment = (x) => x.purchase.payment_term === 'tempo' || x.notes !== 'Dibayar saat pembelian'

// Biaya operasional bengkel (gaji, listrik, sewa, air, dll.). Dicatat Pemilik, Admin, Finance.
// Dipakai di laporan laba bersih (hanya Pemilik & Developer).
// Pembayaran hutang supplier ikut tampil sebagai uang keluar per nota, dibaca langsung dari pembayaran di menu
// Pembelian (tidak disalin ke operating_expenses). Tidak mengurangi laba lagi: harga beli barangnya sudah jadi modal.
export default function Expenses() {
  const { role, branch } = useAuth()
  const seeDebt = can(role, 'viewPurchasePayments')
  const toast = useToast()
  const [month, setMonth] = useState(thisMonth())
  const [rows, setRows] = useState(null)
  const [pays, setPays] = useState([])
  const [error, setError] = useState('')
  const [modal, setModal] = useState(null)   // { entry? }

  const load = useCallback(async () => {
    setError('')
    const [e, p] = await Promise.all([
      supabase.from('operating_expenses').select(EXP_SELECT).eq('branch_id', branch.id)
        .gte('expense_date', monthStart(month)).lte('expense_date', monthEnd(month))
        .order('expense_date', { ascending: false }).order('created_at', { ascending: false }).limit(2000),
      seeDebt ? supabase.from('purchase_payments').select(PAY_SELECT).eq('purchase.branch_id', branch.id).eq('is_cancelled', false)
        .gte('paid_at', monthStart(month)).lte('paid_at', monthEnd(month)).limit(2000) : { data: [] },
    ])
    if (e.error || p.error) setError(errMsg(e.error || p.error))
    setPays((p.data || []).filter(isDebtPayment))
    setRows(e.data || [])
  }, [branch.id, month, seeDebt])
  useEffect(() => { setRows(null); load() }, [load])

  const list = rows || []
  const total = list.reduce((s, r) => s + Number(r.amount), 0)
  const debtTotal = pays.reduce((s, x) => s + Number(x.amount), 0)
  // Biaya dan pembayaran hutang dalam satu daftar, terbaru di atas
  const entries = [
    ...list.map((r) => ({ key: r.id, date: r.expense_date, at: r.created_at, expense: r })),
    ...pays.map((x) => ({ key: x.id, date: x.paid_at, at: x.created_at, pay: x })),
  ].sort((a, b) => b.date.localeCompare(a.date) || b.at.localeCompare(a.at))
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
      <PageHead title="Biaya Operasional" sub="Catat biaya bengkel per bulan, misalnya gaji, listrik, sewa, dan air. Biaya ini mengurangi laba kotor di laporan laba bersih.">
        <button className="btn btn-primary" onClick={() => setModal({})}>+ Catat biaya</button>
      </PageHead>

      <div className="filters">
        <label className="row gap small">Bulan <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} /></label>
        <span className="grow" />
        {entries.length > 0 && <ReportButtons report={() => ({
          title: 'Biaya operasional ' + monthName(month), fileName: `biaya_operasional_${month}`,
          subtitle: `${tanggal(monthStart(month))} – ${tanggal(monthEnd(month))} · ${list.length} biaya${pays.length ? ` · ${pays.length} pembayaran hutang supplier` : ''}`,
          columns: [{ label: 'Tanggal', type: 'date' }, { label: 'Kategori' }, { label: 'Keterangan' }, { label: 'Dicatat oleh', excelOnly: true }, { label: 'Jumlah', type: 'money' }],
          rows: [
            ...[...entries].reverse().map(({ expense: r, pay: x }) => (r
              ? [r.expense_date, r.category, r.description, r.creator_name, Number(r.amount)]
              : [x.paid_at, DEBT_CATEGORY, payText(x), null, Number(x.amount)])),
            ...(pays.length ? [
              { bold: true, cells: [null, 'Total biaya operasional', null, null, total] },
              { bold: true, cells: [null, 'Total bayar hutang supplier', 'tidak mengurangi laba, sudah dihitung sebagai modal barang', null, debtTotal] },
            ] : []),
          ],
          totals: [pays.length ? 'TOTAL UANG KELUAR' : 'TOTAL', null, null, null, total + debtTotal],
        })} />}
      </div>
      <ErrorBox error={error} />

      {!rows ? <Loading /> : (
        <>
          <div className="stat-row stat-row-3">
            <div className="stat"><b className="stat-money">{rupiah(total)}</b><span>Total biaya {monthName(month)} ({list.length})</span></div>
            {seeDebt ? <>
              <div className="stat"><b className="stat-money">{rupiah(debtTotal)}</b><span>Bayar hutang supplier ({pays.length})</span></div>
              <div className="stat"><b className="stat-money">{rupiah(total + debtTotal)}</b><span>Total uang keluar</span></div>
            </> : cats.slice(0, 2).map(([c, v]) => <div key={c} className="stat"><b className="stat-money">{rupiah(v)}</b><span>{c}</span></div>)}
          </div>
          {pays.length > 0 && (
            <p className="small muted">Bayar hutang supplier tidak mengurangi laba lagi, karena harga beli barangnya sudah dihitung sebagai modal saat dipakai.</p>
          )}
          {cats.length > (seeDebt ? 0 : 2) && (
            <p className="small muted">Per kategori: {cats.map(([c, v]) => `${c} ${rupiah(v)}`).join(' · ')}</p>
          )}
          {!entries.length ? <Empty>Belum ada biaya yang dicatat di {monthName(month)}.</Empty> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Tanggal</th><th>Kategori</th><th>Keterangan</th><th className="r">Jumlah</th><th /></tr></thead>
                <tbody>
                  {entries.map(({ key, expense: r, pay: x }) => (x ? (
                    <tr key={key}>
                      <td className="nowrap">{tanggal(x.paid_at)}</td>
                      <td>{DEBT_CATEGORY}</td>
                      <td>{payText(x)}</td>
                      <td className="r nowrap"><b>{rupiah(x.amount)}</b></td>
                      <td className="r nowrap"><Link className="btn btn-sm" to={'/pembelian/' + x.purchase.id}>Lihat nota</Link></td>
                    </tr>
                  ) : (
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
                  )))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {modal && <ExpenseModal entry={modal.entry} month={month} branchId={branch.id} onClose={() => setModal(null)} onSaved={saved} />}
    </div>
  )
}

// Mis. "Toko Maju · PB/2026/0012 · Nota 8891 · Transfer · bukti 123"
const payText = (x) => [x.purchase.supplier?.name, x.purchase.number, x.purchase.supplier_invoice_no && 'Nota ' + x.purchase.supplier_invoice_no,
  PAY_METHOD[x.method], x.notes].filter(Boolean).join(' · ')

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
