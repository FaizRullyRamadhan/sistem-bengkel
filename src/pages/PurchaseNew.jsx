import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase, errMsg } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { rupiah, today } from '../lib/format'
import { bankLabel } from '../lib/finance'
import { PageHead, Field, ErrorBox, NumberInput, useToast } from '../components/ui'
import { ItemSearch, CategoryTag } from '../components/StockModals'
import { SupplierModal } from './Suppliers'

function addDays(date, n) {
  const d = new Date(date + 'T00:00:00')
  d.setDate(d.getDate() + Number(n || 0))
  return d.toISOString().slice(0, 10)
}

export default function PurchaseNew() {
  const { branch } = useAuth()
  const nav = useNavigate()
  const toast = useToast()
  const [suppliers, setSuppliers] = useState([])
  const [banks, setBanks] = useState([])
  const [h, setH] = useState({
    supplier_id: '', purchase_date: today(), supplier_invoice_no: '', payment_term: 'tunai', due_date: '',
    discount: 0, tax: 0, notes: '', pay_method: 'tunai', bank_account_id: '',
  })
  const [items, setItems] = useState([])
  const [adding, setAdding] = useState(null) // part yang sedang ditambahkan
  const [newSupplier, setNewSupplier] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const loadSuppliers = () => supabase.from('suppliers').select('*').eq('is_active', true).order('name').then(({ data }) => setSuppliers(data || []))
  useEffect(() => {
    loadSuppliers()
    supabase.from('bank_accounts').select('*').eq('branch_id', branch.id).eq('is_active', true).order('sort_order').then(({ data }) => setBanks(data || []))
  }, [branch.id])

  const supplier = suppliers.find((s) => s.id === h.supplier_id)
  // Jatuh tempo ikut termin supplier, selama belum diubah manual
  useEffect(() => {
    if (h.payment_term === 'tempo' && supplier) setH((x) => ({ ...x, due_date: addDays(x.purchase_date, supplier.payment_term_days) }))
  }, [h.supplier_id, h.payment_term, h.purchase_date]) // eslint-disable-line react-hooks/exhaustive-deps

  async function pickItem(p) {
    if (!p) return
    // Harga awal: dari batch terakhir barang ini (bisa diubah)
    const { data } = await supabase.from('stock_batches').select('buy_price, sell_price').eq('item_id', p.id)
      .order('received_at', { ascending: false }).limit(1)
    const last = data?.[0]
    setItems((xs) => [...xs, {
      key: Math.random(), item: p, qty: 1,
      buy_price: last ? Number(last.buy_price) : '', sell_price: last ? Number(last.sell_price) : '',
    }])
    setAdding(null)
  }
  const upItem = (key, patch) => setItems((xs) => xs.map((x) => (x.key === key ? { ...x, ...patch } : x)))

  const subtotal = items.reduce((s, x) => s + Math.round(Number(x.qty || 0) * Number(x.buy_price || 0)), 0)
  const total = Math.max(subtotal - Number(h.discount || 0), 0) + Number(h.tax || 0)

  async function save(e) {
    e.preventDefault()
    if (!items.length) return setError('Tambahkan minimal satu barang.')
    setBusy(true); setError('')
    const { data, error } = await supabase.rpc('create_purchase', {
      p_header: { ...h, discount: Number(h.discount) || 0, tax: Number(h.tax) || 0 },
      p_items: items.map((x) => ({ item_id: x.item.id, qty: Number(x.qty), buy_price: Number(x.buy_price) || 0, sell_price: Number(x.sell_price) || 0 })),
    })
    setBusy(false)
    if (error) return setError(errMsg(error))
    toast('Pembelian disimpan, stok bertambah')
    nav('/pembelian/' + data, { replace: true })
  }

  return (
    <form onSubmit={save}>
      <p className="small"><Link to="/pembelian">← Pembelian</Link></p>
      <PageHead title="Pembelian baru" sub="Catat nota dari supplier. Setiap baris menjadi batch stok baru di gudang." />
      <ErrorBox error={error} />

      <div className="card">
        <div className="grid-2">
          <Field label="Supplier" required>
            <div className="row gap">
              <select className="grow" value={h.supplier_id} onChange={(e) => setH({ ...h, supplier_id: e.target.value })} required>
                <option value="">— pilih supplier —</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <button type="button" className="btn" onClick={() => setNewSupplier(true)}>+ Baru</button>
            </div>
          </Field>
          <Field label="No. nota supplier"><input value={h.supplier_invoice_no} onChange={(e) => setH({ ...h, supplier_invoice_no: e.target.value })} /></Field>
          <Field label="Tanggal pembelian" required><input type="date" value={h.purchase_date} onChange={(e) => setH({ ...h, purchase_date: e.target.value })} required /></Field>
          <Field label="Pembayaran" required>
            <div className="seg">
              <button type="button" className={h.payment_term === 'tunai' ? 'on' : ''} onClick={() => setH({ ...h, payment_term: 'tunai' })}>Tunai (lunas)</button>
              <button type="button" className={h.payment_term === 'tempo' ? 'on' : ''} onClick={() => setH({ ...h, payment_term: 'tempo' })}>Tempo (hutang)</button>
            </div>
          </Field>
          {h.payment_term === 'tempo' ? (
            <Field label="Jatuh tempo" required hint={supplier ? `Termin ${supplier.name}: ${supplier.payment_term_days} hari` : null}>
              <input type="date" value={h.due_date} min={h.purchase_date} onChange={(e) => setH({ ...h, due_date: e.target.value })} required />
            </Field>
          ) : (
            <>
              <Field label="Dibayar dengan">
                <select value={h.pay_method} onChange={(e) => setH({ ...h, pay_method: e.target.value })}>
                  <option value="tunai">Tunai</option>
                  <option value="transfer">Transfer</option>
                </select>
              </Field>
              {h.pay_method === 'transfer' && (
                <Field label="Dari rekening" hint={!banks.length ? 'Belum ada rekening. Tambahkan di menu Pengaturan Invoice.' : null}>
                  <select value={h.bank_account_id} onChange={(e) => setH({ ...h, bank_account_id: e.target.value })}>
                    <option value="">—</option>
                    {banks.map((b) => <option key={b.id} value={b.id}>{bankLabel(b)}</option>)}
                  </select>
                </Field>
              )}
            </>
          )}
        </div>
      </div>

      <div className="section-head mt"><h2>Barang</h2></div>
      <div className="card">
        {items.length > 0 && (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Barang</th><th className="r">Jumlah</th><th className="r">Harga beli / satuan</th><th className="r">Harga jual / satuan</th><th className="r">Subtotal</th><th /></tr></thead>
              <tbody>
                {items.map((x) => (
                  <tr key={x.key}>
                    <td><CategoryTag category={x.item.category} /> <strong>{x.item.name}</strong><div className="muted small">{x.item.code} · {x.item.unit}</div></td>
                    <td className="r"><NumberInput className="num-in" value={x.qty} onChange={(v) => upItem(x.key, { qty: v })} min="0.01" required aria-label="Jumlah" /></td>
                    <td className="r"><NumberInput className="num-in" value={x.buy_price} onChange={(v) => upItem(x.key, { buy_price: v })} required aria-label="Harga beli" /></td>
                    <td className="r"><NumberInput className="num-in" value={x.sell_price} onChange={(v) => upItem(x.key, { sell_price: v })} required aria-label="Harga jual" /></td>
                    <td className="r nowrap">{rupiah(Math.round(Number(x.qty || 0) * Number(x.buy_price || 0)))}</td>
                    <td className="r"><button type="button" className="btn-icon" onClick={() => setItems(items.filter((i) => i.key !== x.key))} aria-label="Hapus">✕</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {adding ? (
          <div className="mt">
            <ItemSearch value={null} onChange={pickItem} autoFocus branchId={branch.id} />
            <button type="button" className="btn btn-sm mt" onClick={() => setAdding(null)}>Batal</button>
          </div>
        ) : (
          <button type="button" className="btn mt" onClick={() => setAdding(true)}>+ Tambah barang</button>
        )}
        <p className="muted small">Barang yang belum ada di gudang bisa langsung ditambahkan dari pencarian. Harga terisi dari batch terakhir barang itu (bisa diubah); batch lama tetap memakai harganya sendiri.</p>
      </div>

      <div className="card mt">
        <div className="grid-2">
          <Field label="Diskon dari supplier (Rp)"><NumberInput value={h.discount} onChange={(v) => setH({ ...h, discount: v })} /></Field>
          <Field label="PPN / pajak di nota (Rp)"><NumberInput value={h.tax} onChange={(v) => setH({ ...h, tax: v })} /></Field>
        </div>
        <Field label="Catatan"><input value={h.notes} onChange={(e) => setH({ ...h, notes: e.target.value })} /></Field>
        <div className="totals">
          <div><span>Subtotal</span><span>{rupiah(subtotal)}</span></div>
          {Number(h.discount) > 0 && <div><span>Diskon</span><span>− {rupiah(h.discount)}</span></div>}
          {Number(h.tax) > 0 && <div><span>Pajak</span><span>{rupiah(h.tax)}</span></div>}
          <div className="grand"><span>Total</span><span>{rupiah(total)}</span></div>
        </div>
      </div>

      <div className="action-bar">
        <Link className="btn" to="/pembelian">Batal</Link>
        <button className="btn btn-primary" disabled={busy}>{busy ? 'Menyimpan…' : 'Simpan pembelian'}</button>
      </div>

      {newSupplier && <SupplierModal supplier={{}} onClose={() => setNewSupplier(false)}
        onSaved={(s) => { setNewSupplier(false); loadSuppliers(); setH((x) => ({ ...x, supplier_id: s.id })) }} />}
    </form>
  )
}
