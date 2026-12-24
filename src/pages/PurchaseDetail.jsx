import { NotaPhotoView } from '../components/NotaPhotos'
import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { supabase, errMsg } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { can } from '../lib/roles'
import { num, rupiah, tanggal, today } from '../lib/format'
import { PayBadge, PAY_METHOD, bankLabel, daysUntil } from '../lib/finance'
import { PageHead, Modal, Field, ErrorBox, Loading, NumberInput, useToast, confirmDialog } from '../components/ui'
import { CATEGORY, MOVE_LABEL } from '../components/StockModals'
import { deleteNota } from '../components/DeleteButton'

export default function PurchaseDetail() {
  const { id } = useParams()
  const { role } = useAuth()
  const toast = useToast()
  const nav = useNavigate()
  const [p, setP] = useState(null)
  const [batches, setBatches] = useState({})
  const [outs, setOuts] = useState({}) // barang keluar per batch
  const [paying, setPaying] = useState(null) // true = bayar baru, objek = ubah pembayaran
  const [cancelling, setCancelling] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    const { data } = await supabase.from('purchases')
      .select('*, supplier:suppliers(*), purchase_items(*, item:stock_items(code, name, unit, category)), purchase_payments(*, bank:bank_accounts(*))')
      .eq('id', id).single()
    setP(data)
    const ids = (data?.purchase_items || []).map((i) => i.id)
    if (ids.length) {
      const { data: b } = await supabase.from('stock_batches').select('id, purchase_item_id, batch_code, qty_remaining').in('purchase_item_id', ids)
      const { data: m, error: e2 } = b?.length ? await supabase.from('stock_movements')
        .select('id, batch_id, qty, movement_type, created_at, work_order_id, work_order:work_orders(number, vehicle:vehicles(plate_number))')
        .in('batch_id', b.map((x) => x.id)).lt('qty', 0).is('cancelled_at', null).order('created_at') : { data: [] }
      if (e2) setError(errMsg(e2))
      const by = {}
      for (const x of m || []) (by[x.batch_id] ||= []).push(x)
      setOuts(by)
      setBatches(Object.fromEntries((b || []).map((x) => [x.purchase_item_id, x])))
    }
  }, [id])
  useEffect(() => { load() }, [load])

  async function cancelPayment(pay) {
    if (!(await confirmDialog(`Batalkan pembayaran ${rupiah(pay.amount)} tanggal ${tanggal(pay.paid_at)}?`, { title: 'Batalkan pembayaran', ok: 'Batalkan pembayaran', cancel: 'Kembali', danger: true }))) return
    setError('')
    const { error } = await supabase.rpc('cancel_purchase_payment', { p_payment: pay.id })
    if (error) return setError(errMsg(error))
    toast('Pembayaran dibatalkan'); load()
  }

  async function removeNotaFinal() {
    if (await deleteNota(id, toast)) nav('/pembelian', { replace: true })
  }

  if (!p) return <Loading />
  // Barang yang sudah keluar ke nopol mengunci notanya (dijaga juga di database, 057)
  const nopol = [...new Set(Object.values(outs).flat().filter((m) => m.work_order_id).map((m) => m.work_order?.vehicle?.plate_number || 'work order'))]
  const canCancel = !p.is_cancelled && can(role, 'editPurchases') && can(role, 'removeEntries')
  const sisa = Number(p.total) - Number(p.paid_amount)
  const canPay = can(role, 'payPurchases') && !p.is_cancelled && sisa > 0
  const due = daysUntil(p.due_date)
  const pays = (p.purchase_payments || []).sort((a, b) => (a.paid_at + a.created_at).localeCompare(b.paid_at + b.created_at))

  return (
    <div>
      <p className="small"><Link to="/pembelian">← Pembelian</Link></p>
      <PageHead title={p.number} sub={`${p.supplier?.name} · ${tanggal(p.purchase_date)}${p.supplier_invoice_no ? ' · Nota ' + p.supplier_invoice_no : ''}`}>
        {canPay && <button className="btn btn-primary" onClick={() => setPaying(true)}>Bayar hutang</button>}
        {!p.is_cancelled && can(role, 'editPurchases') && <Link className="btn" to={`/pembelian/${p.id}/ubah`}>Ubah pembelian</Link>}
        {canCancel && !nopol.length && <button className="btn btn-danger-o" onClick={() => setCancelling(true)}>Batalkan pembelian</button>}
        {can(role, 'deletePurchases') && <button className="btn btn-danger-o" onClick={removeNotaFinal}>Hapus nota</button>}
      </PageHead>
      <ErrorBox error={error} />
      {canCancel && nopol.length > 0 && <p className="muted small">Nota ini tidak bisa dibatalkan karena barangnya sudah keluar ke nopol {nopol.join(', ')}. Harga dan jumlah tetap bisa diperbaiki lewat Ubah pembelian.</p>}
      {p.is_cancelled && <div className="alert alert-error">Pembelian ini dibatalkan {tanggal(p.cancelled_at)}. Alasan: {p.cancel_reason}</div>}

      <div className="stat-row stat-row-3">
        <div className="stat"><b className="stat-money">{rupiah(p.total)}</b><span>Total · {p.payment_term === 'tempo' ? 'Tempo' : 'Tunai'}</span></div>
        <div className="stat"><b className="stat-money">{rupiah(sisa)}</b><span>Sisa hutang <PayBadge doc={p} /></span></div>
        <div className={'stat' + (p.due_date && sisa > 0 && due < 0 ? ' stat-late' : '')}>
          <b className="stat-money">{p.due_date ? tanggal(p.due_date) : '–'}</b>
          <span>Jatuh tempo{p.due_date && sisa > 0 && !p.is_cancelled ? (due < 0 ? ` · lewat ${-due} hari` : due === 0 ? ' · hari ini' : ` · ${due} hari lagi`) : ''}</span>
        </div>
      </div>

      <h2 className="section-title">Foto nota</h2>
      <div className="card"><NotaPhotoView paths={p.photo_paths} /></div>

      <h2 className="section-title">Barang</h2>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Barang</th><th>Batch</th><th className="r">Jumlah</th><th className="r">Harga beli</th>{can(role, 'viewSellPrice') && <th className="r">Harga jual</th>}<th className="r">Subtotal</th></tr></thead>
          <tbody>
            {p.purchase_items.map((i) => (
              <tr key={i.id}>
                <td><Link to={'/stok/' + i.item_id}>{i.item?.name}</Link><div className="muted small">{i.item?.code} · {CATEGORY[i.item?.category]}{i.from_stock_in && <> · <span className="tag">dari barang masuk Gudang</span></>}</div></td>
                <td className="nowrap">{batches[i.id]?.batch_code || '–'}</td>
                <td className="r nowrap">{num(i.qty)} {i.item?.unit}</td>
                <td className="r nowrap">{rupiah(i.buy_price)}</td>
                {can(role, 'viewSellPrice') && <td className="r nowrap">{rupiah(i.sell_price)}</td>}
                <td className="r nowrap">{rupiah(i.line_total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="totals">
        <div><span>Subtotal</span><span>{rupiah(p.subtotal)}</span></div>
        {Number(p.discount) > 0 && <div><span>Diskon</span><span>− {rupiah(p.discount)}</span></div>}
        {Number(p.tax) > 0 && <div><span>Pajak</span><span>{rupiah(p.tax)}</span></div>}
        <div className="grand"><span>Total</span><span>{rupiah(p.total)}</span></div>
      </div>
      {p.notes && <p className="muted">Catatan: {p.notes}</p>}

      {!p.is_cancelled && (
        <>
          <h2 className="section-title mt">Barang keluar ke nopol</h2>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Barang</th><th>Keluar ke</th><th className="r">Sisa stok</th></tr></thead>
              <tbody>
                {p.purchase_items.map((i) => {
                  const b = batches[i.id]
                  const list = (b && outs[b.id]) || []
                  return (
                    <tr key={i.id}>
                      <td>{i.item?.name}<div className="muted small">masuk {num(i.qty)} {i.item?.unit}</div></td>
                      <td>
                        {!list.length && <span className="muted">Belum ada yang keluar</span>}
                        {list.map((m) => (
                          <div key={m.id} className="nota-out">
                            {m.work_order
                              ? <Link to={'/work-order/' + m.work_order_id} title={m.work_order.number}><b className="plate">{m.work_order.vehicle?.plate_number}</b></Link>
                              : <span>{MOVE_LABEL[m.movement_type] || m.movement_type}</span>}
                            <b className="nowrap">{num(-m.qty)} {i.item?.unit}</b>
                            <span className="muted small nowrap">{tanggal(m.created_at)}</span>
                          </div>
                        ))}
                      </td>
                      <td className="r nowrap">{b ? <><b>{num(b.qty_remaining)}</b> {i.item?.unit}</> : '–'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {can(role, 'viewPurchasePayments') && (
        <>
          <h2 className="section-title mt">Pembayaran</h2>
          {!pays.length ? <p className="muted">Belum ada pembayaran.</p> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Tanggal</th><th>Cara</th><th>Rekening</th><th>Catatan</th><th className="r">Jumlah</th><th /></tr></thead>
                <tbody>
                  {pays.map((x) => (
                    <tr key={x.id} className={x.is_cancelled ? 'inactive' : ''}>
                      <td className="nowrap">{tanggal(x.paid_at)}</td>
                      <td>{PAY_METHOD[x.method]}</td>
                      <td className="small">{x.bank ? bankLabel(x.bank) : '–'}</td>
                      <td>{x.notes}{x.is_cancelled && <span className="badge badge-st-batal">Dibatalkan</span>}</td>
                      <td className="r nowrap">{rupiah(x.amount)}</td>
                      <td className="r nowrap">{!x.is_cancelled && !p.is_cancelled && can(role, 'payPurchases') && <>
                        <button className="btn btn-sm" onClick={() => setPaying(x)}>Ubah</button>
                        <button className="btn btn-sm" onClick={() => cancelPayment(x)}>Batalkan</button>
                      </>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {paying && <PayModal purchase={p} sisa={sisa} payment={paying === true ? null : paying} onClose={() => setPaying(null)} onSaved={() => { setPaying(null); load() }} />}
      {cancelling && <CancelModal purchase={p} onClose={() => setCancelling(false)} onSaved={() => { setCancelling(false); load() }} />}
    </div>
  )
}

// Bayar hutang, atau ubah pembayaran yang sudah dicatat (payment)
function PayModal({ purchase, sisa, payment, onClose, onSaved }) {
  const toast = useToast()
  const [banks, setBanks] = useState([])
  const max = payment ? sisa + Number(payment.amount) : sisa
  const [f, setF] = useState(payment
    ? { amount: Number(payment.amount), method: payment.method, bank: payment.bank_account_id || '', date: payment.paid_at, notes: payment.notes || '' }
    : { amount: sisa, method: 'transfer', bank: '', date: today(), notes: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    supabase.from('bank_accounts').select('*').eq('branch_id', purchase.branch_id).eq('is_active', true).order('sort_order')
      .then(({ data }) => {
        setBanks(data || [])
        const def = (data || []).find((b) => b.is_default) || data?.[0]
        if (def) setF((x) => ({ ...x, bank: x.bank || def.id }))
      })
  }, [purchase.branch_id])

  async function save(e) {
    e.preventDefault()
    setBusy(true); setError('')
    const args = { p_amount: Number(f.amount), p_method: f.method, p_bank: f.method === 'transfer' ? f.bank || null : null, p_date: f.date, p_notes: f.notes || null }
    const { error } = payment
      ? await supabase.rpc('update_purchase_payment', { p_payment: payment.id, ...args })
      : await supabase.rpc('pay_purchase', { p_purchase: purchase.id, ...args })
    setBusy(false)
    if (error) return setError(errMsg(error))
    toast(payment ? 'Pembayaran diubah' : 'Pembayaran dicatat')
    onSaved()
  }

  return (
    <Modal title={(payment ? 'Ubah pembayaran ' : 'Bayar hutang ') + purchase.number} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Batal</button><button className="btn btn-primary" form="pay-form" disabled={busy}>{busy ? 'Menyimpan…' : 'Simpan'}</button></>}>
      <form id="pay-form" onSubmit={save}>
        <ErrorBox error={error} />
        {payment
          ? <p>Pembayaran ini paling banyak <b>{rupiah(max)}</b> (sisa hutang + jumlah pembayaran ini).</p>
          : <p>Sisa hutang ke {purchase.supplier?.name}: <b>{rupiah(sisa)}</b>. Boleh dibayar sebagian (cicilan).</p>}
        <div className="grid-2">
          <Field label="Jumlah bayar" required><NumberInput value={f.amount} onChange={(v) => setF({ ...f, amount: v })} min="1" max={max} required autoFocus /></Field>
          <Field label="Tanggal bayar" required><input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} required /></Field>
          <Field label="Cara bayar" required>
            <select value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>
              <option value="transfer">Transfer</option>
              <option value="tunai">Tunai</option>
            </select>
          </Field>
          {f.method === 'transfer' && (
            <Field label="Dari rekening" required hint={!banks.length ? 'Belum ada rekening. Tambahkan di menu Pengaturan Invoice.' : null}>
              <select value={f.bank} onChange={(e) => setF({ ...f, bank: e.target.value })} required>
                <option value="">—</option>
                {banks.map((b) => <option key={b.id} value={b.id}>{bankLabel(b)}</option>)}
              </select>
            </Field>
          )}
        </div>
        <Field label="Catatan"><input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="Opsional, mis. no. bukti transfer" /></Field>
      </form>
    </Modal>
  )
}

function CancelModal({ purchase, onClose, onSaved }) {
  const toast = useToast()
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function save(e) {
    e.preventDefault()
    setBusy(true); setError('')
    const { error } = await supabase.rpc('cancel_purchase', { p_purchase: purchase.id, p_reason: reason })
    setBusy(false)
    if (error) return setError(errMsg(error))
    toast('Pembelian dibatalkan')
    onSaved()
  }
  return (
    <Modal title={'Batalkan ' + purchase.number} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Tutup</button><button className="btn btn-danger-o" form="cancel-form" disabled={busy}>Batalkan pembelian</button></>}>
      <form id="cancel-form" onSubmit={save}>
        <ErrorBox error={error} />
        <p>Batch stok dari pembelian ini akan dikosongkan. Hanya bisa jika barangnya belum terpakai dan belum ada pembayaran hutang. Barang yang ditarik dari barang masuk Gudang hanya dilepas dari nota (stoknya tetap) dan bisa ditarik lagi ke nota lain. Jejak tetap tersimpan.</p>
        <Field label="Alasan" required><input value={reason} onChange={(e) => setReason(e.target.value)} required autoFocus placeholder="Mis. salah input harga" /></Field>
      </form>
    </Modal>
  )
}
