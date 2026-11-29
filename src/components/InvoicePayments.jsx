import { useCallback, useEffect, useState } from 'react'
import { supabase, errMsg } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { can } from '../lib/roles'
import { rupiah, tanggal, today } from '../lib/format'
import { PAY_METHOD, bankLabel, daysUntil } from '../lib/finance'
import { Modal, Field, ErrorBox, NumberInput, useToast, confirmDialog } from './ui'

// Daftar pembayaran sebuah invoice + catat / batalkan pembayaran.
export function InvoicePayments({ inv, onChanged }) {
  const { role } = useAuth()
  const toast = useToast()
  const [rows, setRows] = useState(null)
  const [paying, setPaying] = useState(null) // true = bayar baru, objek = ubah pembayaran
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    const { data } = await supabase.from('invoice_payments').select('*, bank:bank_accounts(*)').eq('invoice_id', inv.id).order('paid_at').order('created_at')
    setRows(data || [])
  }, [inv.id])
  useEffect(() => { load() }, [load, inv.paid_amount])

  if (!can(role, 'viewInvoicePayments')) return null
  const sisa = Number(inv.total) - Number(inv.paid_amount)
  const canPay = can(role, 'payInvoices')
  const due = daysUntil(inv.due_date)

  async function cancel(p) {
    if (!(await confirmDialog(`Batalkan pembayaran ${rupiah(p.amount)} tanggal ${tanggal(p.paid_at)}?`, { title: 'Batalkan pembayaran', ok: 'Batalkan pembayaran', cancel: 'Kembali', danger: true }))) return
    setError('')
    const { error } = await supabase.rpc('cancel_invoice_payment', { p_payment: p.id })
    if (error) return setError(errMsg(error))
    toast('Pembayaran dibatalkan'); onChanged()
  }

  return (
    <div className="card">
      <div className="section-head tight">
        <h3 className="section-title">Pembayaran</h3>
        {canPay && sisa > 0 && <button className="btn btn-primary btn-sm" onClick={() => setPaying(true)}>Catat pembayaran</button>}
      </div>
      <ErrorBox error={error} />
      <div className="stat-row stat-row-3">
        <div className="stat"><b className="stat-money">{rupiah(inv.paid_amount)}</b><span>Sudah dibayar</span></div>
        <div className="stat"><b className="stat-money">{rupiah(sisa)}</b><span>Sisa tagihan</span></div>
        <div className={'stat' + (sisa > 0 && due < 0 ? ' stat-late' : '')}>
          <b className="stat-money">{tanggal(inv.due_date)}</b>
          <span>{inv.payment_term === 'tempo' ? 'Jatuh tempo' : 'Tunai'}{sisa > 0 && due !== null ? (due < 0 ? ` · lewat ${-due} hari` : due === 0 ? ' · hari ini' : ` · ${due} hari lagi`) : ''}</span>
        </div>
      </div>
      {rows && !rows.length && <p className="muted">Belum ada pembayaran.</p>}
      {rows?.length > 0 && (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Tanggal</th><th>Cara</th><th>Rekening</th><th>Referensi</th><th className="r">Jumlah</th><th /></tr></thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id} className={p.is_cancelled ? 'inactive' : ''}>
                  <td className="nowrap">{tanggal(p.paid_at)}</td>
                  <td>{PAY_METHOD[p.method]}</td>
                  <td className="small">{p.bank ? bankLabel(p.bank) : '–'}</td>
                  <td className="small">{[p.reference, p.notes].filter(Boolean).join(' · ')}{p.is_cancelled && <> <span className="badge badge-st-batal">Dibatalkan</span></>}</td>
                  <td className="r nowrap">{rupiah(p.amount)}</td>
                  <td className="r nowrap">{!p.is_cancelled && canPay && <>
                    {inv.status === 'terbit' && <button className="btn btn-sm" onClick={() => setPaying(p)}>Ubah</button>}
                    <button className="btn btn-sm" onClick={() => cancel(p)}>Batalkan</button>
                  </>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {paying && <PayInvoiceModal inv={inv} sisa={sisa} payment={paying === true ? null : paying} onClose={() => setPaying(null)} onSaved={() => { setPaying(null); onChanged() }} />}
    </div>
  )
}

// Catat pembayaran baru, atau ubah pembayaran yang sudah dicatat (payment)
function PayInvoiceModal({ inv, sisa, payment, onClose, onSaved }) {
  const toast = useToast()
  const [banks, setBanks] = useState([])
  const max = payment ? sisa + Number(payment.amount) : sisa
  const [f, setF] = useState(payment
    ? { amount: Number(payment.amount), method: payment.method, bank: payment.bank_account_id || '', date: payment.paid_at, reference: payment.reference || '', notes: payment.notes || '' }
    : { amount: sisa, method: 'transfer', bank: inv.bank_account_id || '', date: today(), reference: '', notes: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    supabase.from('bank_accounts').select('*').eq('branch_id', inv.branch_id).eq('is_active', true).order('sort_order').then(({ data }) => {
      setBanks(data || [])
      const def = (data || []).find((b) => b.is_default) || data?.[0]
      if (def) setF((x) => ({ ...x, bank: x.bank || def.id }))
    })
  }, [inv.branch_id])

  async function save(e) {
    e.preventDefault()
    setBusy(true); setError('')
    const args = {
      p_amount: Number(f.amount), p_method: f.method, p_bank: f.method === 'transfer' ? f.bank || null : null,
      p_date: f.date, p_reference: f.reference || null, p_notes: f.notes || null,
    }
    const { error } = payment
      ? await supabase.rpc('update_invoice_payment', { p_payment: payment.id, ...args })
      : await supabase.rpc('pay_invoice', { p_invoice: inv.id, ...args })
    setBusy(false)
    if (error) return setError(errMsg(error))
    toast(payment ? 'Pembayaran diubah' : Number(f.amount) >= sisa ? 'Lunas' : 'Pembayaran dicatat')
    onSaved()
  }

  return (
    <Modal title={payment ? 'Ubah pembayaran' : 'Catat pembayaran'} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Batal</button><button className="btn btn-primary" form="pay-inv-form" disabled={busy}>{busy ? 'Menyimpan…' : 'Simpan'}</button></>}>
      <form id="pay-inv-form" onSubmit={save}>
        <ErrorBox error={error} />
        {payment
          ? <p>Pembayaran ini paling banyak <b>{rupiah(max)}</b> (sisa tagihan + jumlah pembayaran ini).</p>
          : <p>Sisa tagihan <b>{rupiah(sisa)}</b> dari {inv.bill_to_name}. Boleh dibayar sebagian (cicilan).</p>}
        <div className="grid-2">
          <Field label="Jumlah" required><NumberInput value={f.amount} onChange={(v) => setF({ ...f, amount: v })} min="1" max={max} required autoFocus /></Field>
          <Field label="Tanggal bayar" required><input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} required /></Field>
          <Field label="Cara bayar" required>
            <select value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>
              <option value="transfer">Transfer</option>
              <option value="tunai">Tunai</option>
            </select>
          </Field>
          {f.method === 'transfer' && (
            <Field label="Ke rekening" required>
              <select value={f.bank} onChange={(e) => setF({ ...f, bank: e.target.value })} required>
                <option value="">—</option>
                {banks.map((b) => <option key={b.id} value={b.id}>{bankLabel(b)}</option>)}
              </select>
            </Field>
          )}
        </div>
        <Field label="No. referensi / bukti"><input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} placeholder="Opsional" /></Field>
        <Field label="Catatan"><input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="Opsional" /></Field>
      </form>
    </Modal>
  )
}
