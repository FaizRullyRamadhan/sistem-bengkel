import { X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { supabase, errMsg } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { can } from '../lib/roles'
import { num, rupiah, tanggal, today, sellFollowsBuy, sellIsAuto } from '../lib/format'
import { bankLabel } from '../lib/finance'
import { PageHead, Field, ErrorBox, Loading, NumberInput, Modal, useToast } from '../components/ui'
import { ItemSearch, CategoryTag, UnitDatalist, saveItemUnit } from '../components/StockModals'
import { SupplierModal } from './Suppliers'
import { NotaPhotoField } from '../components/NotaPhotos'
import { notaUrls, removeNota } from '../lib/notaPhoto'
import { useFormDraft, DraftNotice } from '../lib/draft'

function addDays(date, n) {
  const d = new Date(date + 'T00:00:00')
  d.setDate(d.getDate() + Number(n || 0))
  return d.toISOString().slice(0, 10)
}

// Pembelian baru, atau ubah pembelian yang sudah ada (/pembelian/:id/ubah)
export default function PurchaseNew() {
  const { id } = useParams()
  const isEdit = !!id
  const { branch, role } = useAuth()
  const nav = useNavigate()
  const toast = useToast()
  const [orig, setOrig] = useState(isEdit ? null : {})
  const autoDue = useRef(!isEdit) // jatuh tempo dihitung ulang dari termin supplier
  const seePay = !isEdit || can(role, 'viewPurchasePayments')
  // Gudang hanya mengisi harga beli. Harga jual tidak tampil; nilainya tetap ikut dari batch terakhir / data lama.
  const seeSell = can(role, 'viewSellPrice')
  const canRemove = can(role, 'removeEntries') // Gudang tidak bisa menghapus baris / foto yang sudah tersimpan
  const [suppliers, setSuppliers] = useState([])
  const [banks, setBanks] = useState([])
  const [h, setH] = useState({
    supplier_id: '', purchase_date: today(), supplier_invoice_no: '', payment_term: 'tunai', due_date: '',
    discount: 0, tax: 0, notes: '', pay_method: 'tunai', bank_account_id: '',
  })
  const [items, setItems] = useState([])
  const [adding, setAdding] = useState(null) // part yang sedang ditambahkan
  const [newSupplier, setNewSupplier] = useState(false)
  const [pulling, setPulling] = useState(false) // pilih barang masuk Gudang
  const [photos, setPhotos] = useState([]) // foto nota: [{ path, url, size?, fresh? }]
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // Isian yang belum disimpan tetap ada walau keluar halaman lalu kembali
  const draft = useFormDraft(orig && !orig.is_cancelled ? (isEdit ? 'pembelian:' + id : 'pembelian:baru') : null,
    { h, items, photos: photos.map(({ path, size, fresh }) => ({ path, size, fresh })), autoDue: autoDue.current }, {
      strict: isEdit,
      onRestore: (d) => applyDraft(d),
      onDiscard: (base) => {
        // Foto yang baru diunggah ke draf (belum masuk nota) ikut dihapus
        const keep = new Set(base.photos.map((p) => p.path))
        removeNota(photos.filter((p) => p.fresh && !keep.has(p.path)).map((p) => p.path))
        applyDraft(base)
      },
    })
  async function applyDraft(d) {
    autoDue.current = d.autoDue
    setH(d.h); setItems(d.items)
    const urls = await notaUrls(d.photos.map((p) => p.path))
    setPhotos(d.photos.map((p) => ({ ...p, url: urls[p.path] || '' })))
  }

  const loadSuppliers = () => supabase.from('suppliers').select('*').order('name').then(({ data }) => setSuppliers(data || []))
  useEffect(() => {
    loadSuppliers()
    supabase.from('bank_accounts').select('*').eq('branch_id', branch.id).eq('is_active', true).order('sort_order').then(({ data }) => setBanks(data || []))
  }, [branch.id])

  // Ubah: muat pembelian, barisnya, dan berapa yang sudah keluar dari batch tiap baris
  useEffect(() => {
    if (!isEdit) return
    let alive = true
    ;(async () => {
      const { data: p, error } = await supabase.from('purchases')
        .select('*, purchase_items(*, item:stock_items(id, code, name, category, unit, brand, min_stock))').eq('id', id).single()
      if (!alive) return
      if (error) { setError(errMsg(error)); setOrig({}); return }
      const ids = p.purchase_items.map((i) => i.id)
      const [{ data: b }, pays] = await Promise.all([
        ids.length ? supabase.from('stock_batches').select('id, purchase_item_id, qty_in, qty_remaining').in('purchase_item_id', ids) : Promise.resolve({ data: [] }),
        seePay ? supabase.from('purchase_payments').select('method, bank_account_id').eq('purchase_id', id).eq('is_cancelled', false).order('created_at').limit(1) : Promise.resolve({ data: [] }),
      ])
      if (!alive) return
      const used = Object.fromEntries((b || []).map((x) => [x.purchase_item_id, Math.max(Number(x.qty_in) - Number(x.qty_remaining), 0)]))
      // Barang yang sudah keluar ke nopol tidak bisa dilepas dari nota
      const { data: outs } = b?.length ? await supabase.from('stock_movements').select('batch_id')
        .in('batch_id', b.map((x) => x.id)).lt('qty', 0).is('cancelled_at', null).not('work_order_id', 'is', null) : { data: [] }
      if (!alive) return
      const outBatch = new Set((outs || []).map((m) => m.batch_id))
      const toNopol = new Set((b || []).filter((x) => outBatch.has(x.id)).map((x) => x.purchase_item_id))
      const pay = pays.data?.[0]
      setH({
        supplier_id: p.supplier_id, purchase_date: p.purchase_date, supplier_invoice_no: p.supplier_invoice_no || '',
        payment_term: p.payment_term, due_date: p.due_date || '', discount: Number(p.discount), tax: Number(p.tax), notes: p.notes || '',
        pay_method: pay?.method || 'tunai', bank_account_id: pay?.bank_account_id || '',
      })
      setItems(p.purchase_items.map((i) => ({
        key: i.id, id: i.id, item: i.item, unit: i.item?.unit || '', qty: Number(i.qty), fromGudang: i.from_stock_in,
        buy_price: Number(i.buy_price), sell_price: Number(i.sell_price), used: used[i.id] || 0, toNopol: toNopol.has(i.id),
      })))
      const urls = await notaUrls(p.photo_paths || [])
      if (!alive) return
      setPhotos((p.photo_paths || []).map((path) => ({ path, url: urls[path] })))
      setOrig(p)
    })()
    return () => { alive = false }
  }, [id]) // eslint-disable-line react-hooks/exhaustive-deps

  const supplier = suppliers.find((s) => s.id === h.supplier_id)
  // Jatuh tempo ikut termin supplier, selama belum diubah manual
  useEffect(() => {
    if (!autoDue.current) return
    if (h.payment_term === 'tempo' && supplier) setH((x) => ({ ...x, due_date: addDays(x.purchase_date, supplier.payment_term_days) }))
  }, [h.supplier_id, h.payment_term, h.purchase_date]) // eslint-disable-line react-hooks/exhaustive-deps

  async function pickItem(p) {
    if (!p) return
    // Harga awal: dari batch terakhir barang ini (bisa diubah)
    const { data } = await supabase.from('stock_batches').select('buy_price, sell_price').eq('item_id', p.id)
      .order('received_at', { ascending: false }).limit(1)
    const last = data?.[0]
    setItems((xs) => [...xs, {
      key: Math.random(), item: p, unit: p.unit || '', qty: 1, used: 0,
      buy_price: last && last.buy_price !== null ? Number(last.buy_price) : '', sell_price: last ? Number(last.sell_price) : '',
      sellAuto: !last || sellIsAuto(last.buy_price),
    }])
    setAdding(null)
  }
  // Barang masuk Gudang yang ditarik ke nota: stok tidak bertambah lagi
  function pullBatches(rows) {
    setItems((xs) => [...xs, ...rows.map((b) => ({
      key: b.batch_id, batch_id: b.batch_id, fromGudang: true, received_at: b.received_at,
      item: { id: b.item_id, code: b.item_code, name: b.item_name, category: b.category, unit: b.unit },
      unit: b.unit || '', qty: Number(b.qty_in), used: Math.max(Number(b.qty_in) - Number(b.qty_remaining), 0),
      buy_price: b.buy_price === null ? '' : Number(b.buy_price), sell_price: b.sell_price === null ? '' : Number(b.sell_price),
      sellAuto: sellIsAuto(b.buy_price), // harga jual dari batch lain selama harga beli belum diisi
    }))])
    setPulling(false)
  }
  const upItem = (key, patch) => setItems((xs) => xs.map((x) => (x.key === key ? { ...x, ...patch } : x)))

  const subtotal = items.reduce((s, x) => s + Math.round(Number(x.qty || 0) * Number(x.buy_price || 0)), 0)
  const total = Math.max(subtotal - Number(h.discount || 0), 0) + Number(h.tax || 0)

  async function save(e) {
    e.preventDefault()
    if (!items.length) return setError('Tambahkan minimal satu barang.')
    setBusy(true); setError('')
    // Satuan yang diubah di baris ikut disimpan ke data barang
    const units = new Map()
    for (const x of items) if ((x.unit || '').trim() && x.unit.trim() !== x.item.unit) units.set(x.item.id, x)
    for (const x of units.values()) {
      const err = await saveItemUnit(x.item, x.unit)
      if (err) { setBusy(false); return setError(`${x.item.name}: ${err}`) }
    }
    const rows = items.map((x) => ({
      id: x.id || null, item_id: x.item.id, batch_id: (!x.id && x.batch_id) || null, qty: Number(x.qty), buy_price: Number(x.buy_price) || 0,
      // baris tarikan Gudang: harga jual kosong = tetap harga jual batchnya
      sell_price: x.batch_id && !x.id && (x.sell_price === '' || x.sell_price === null) ? null : Number(x.sell_price) || 0,
    }))
    const header = { ...h, discount: Number(h.discount) || 0, tax: Number(h.tax) || 0 }
    if (isEdit && (!seePay || h.payment_term !== 'tunai')) { delete header.pay_method; delete header.bank_account_id }
    const { data, error } = isEdit
      ? await supabase.rpc('update_purchase', { p_id: id, p_header: header, p_items: rows })
      : await supabase.rpc('create_purchase', { p_header: header, p_items: rows })
    if (error) { setBusy(false); return setError(errMsg(error)) }
    const pid = isEdit ? id : data
    const paths = photos.map((x) => x.path)
    const before = orig.photo_paths || []
    if (paths.join() !== before.join()) {
      const { error: e2 } = await supabase.rpc('set_purchase_photos', { p_id: pid, p_paths: paths })
      if (e2) toast('Pembelian tersimpan, tetapi foto nota gagal disimpan: ' + errMsg(e2))
      else removeNota(before.filter((x) => !paths.includes(x))) // foto lama yang dihapus
    }
    setBusy(false)
    draft.clear()
    toast(isEdit ? 'Pembelian diubah' : items.every((x) => x.fromGudang) ? 'Pembelian disimpan (stok tidak berubah, barang sudah dicatat Gudang)' : 'Pembelian disimpan, stok bertambah')
    nav('/pembelian/' + (isEdit ? id : data), { replace: true })
  }

  if (!orig) return <Loading />
  const back = isEdit ? '/pembelian/' + id : '/pembelian'
  const shownSuppliers = suppliers.filter((x) => x.is_active || x.id === h.supplier_id)

  return (
    <form onSubmit={save}>
      <p className="small"><Link to={back}>← {isEdit ? orig.number || 'Pembelian' : 'Pembelian'}</Link></p>
      {isEdit
        ? <PageHead title={'Ubah pembelian ' + (orig.number || '')} sub="Perubahan jumlah & harga ikut memperbarui batch stoknya. Barang yang sudah keluar tidak bisa dikurangi di bawah jumlah keluarnya." />
        : <PageHead title="Pembelian baru" sub="Catat nota dari supplier. Barang yang sudah dicatat Gudang ditarik ke nota (stok tidak bertambah lagi); barang yang ditambahkan langsung di sini menjadi batch stok baru." />}
      <ErrorBox error={error} />
      <DraftNotice draft={draft} />
      {orig.is_cancelled && <div className="alert alert-error">Pembelian ini sudah dibatalkan, jadi tidak bisa diubah.</div>}

      <div className="card">
        <div className="grid-2">
          <Field label="Supplier" required>
            <div className="row gap">
              <select className="grow" value={h.supplier_id} onChange={(e) => { autoDue.current = true; setH({ ...h, supplier_id: e.target.value }) }} required>
                <option value="">— pilih supplier —</option>
                {shownSuppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <button type="button" className="btn" onClick={() => setNewSupplier(true)}>+ Baru</button>
            </div>
          </Field>
          <Field label="No. nota supplier"><input value={h.supplier_invoice_no} onChange={(e) => setH({ ...h, supplier_invoice_no: e.target.value })} /></Field>
          <Field label="Tanggal pembelian" required><input type="date" value={h.purchase_date} onChange={(e) => { autoDue.current = true; setH({ ...h, purchase_date: e.target.value }) }} required /></Field>
          <Field label="Pembayaran" required hint={isEdit ? 'Tunai / tempo tidak bisa diubah. Jika salah, batalkan pembelian lalu catat ulang.' : null}>
            <div className="seg">
              <button type="button" className={h.payment_term === 'tunai' ? 'on' : ''} disabled={isEdit} onClick={() => setH({ ...h, payment_term: 'tunai' })}>Tunai (lunas)</button>
              <button type="button" className={h.payment_term === 'tempo' ? 'on' : ''} disabled={isEdit} onClick={() => setH({ ...h, payment_term: 'tempo' })}>Tempo (hutang)</button>
            </div>
          </Field>
          {h.payment_term === 'tempo' ? (
            <Field label="Jatuh tempo" required hint={supplier ? `Termin ${supplier.name}: ${supplier.payment_term_days} hari` : null}>
              <input type="date" value={h.due_date} min={h.purchase_date} onChange={(e) => setH({ ...h, due_date: e.target.value })} required />
            </Field>
          ) : seePay && (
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
              <thead><tr><th>Barang</th><th>Satuan</th><th className="r">Jumlah</th><th className="r">Harga beli / satuan</th>{seeSell && <th className="r">Harga jual / satuan</th>}<th className="r">Subtotal</th><th /></tr></thead>
              <tbody>
                {items.map((x) => (
                  <tr key={x.key}>
                    <td><CategoryTag category={x.item.category} /> <strong>{x.item.name}</strong><div className="muted small">{x.item.code}{x.fromGudang && <> · <span className="tag">dari barang masuk Gudang{x.received_at ? ' ' + tanggal(x.received_at) : ''}</span></>}{x.used > 0 && <> · <span className="warn-text">sudah keluar {num(x.used)}</span></>}</div></td>
                    <td><input className="unit-in" value={x.unit} onChange={(e) => upItem(x.key, { unit: e.target.value })} list="unit-options" placeholder="pcs" required aria-label="Satuan" /></td>
                    <td className="r"><NumberInput className="num-in" value={x.qty} onChange={(v) => upItem(x.key, { qty: v })} min={x.used > 0 ? x.used : '0.01'} required aria-label="Jumlah" /></td>
                    <td className="r"><NumberInput className="num-in" value={x.buy_price} onChange={(v) => upItem(x.key, seeSell ? { buy_price: v, sell_price: sellFollowsBuy(x.buy_price, x.sell_price, v, x.sellAuto) } : { buy_price: v })} required aria-label="Harga beli" /></td>
                    {seeSell && <td className="r"><NumberInput className="num-in" value={x.sell_price} onChange={(v) => upItem(x.key, { sell_price: v, sellAuto: false })} required={!x.fromGudang} aria-label="Harga jual" /></td>}
                    <td className="r nowrap">{rupiah(Math.round(Number(x.qty || 0) * Number(x.buy_price || 0)))}</td>
                    <td className="r">{x.id && !canRemove ? null : (x.id && x.toNopol) || (x.used > 0 && !x.fromGudang)
                      ? <span className="muted small" title="Barang dari baris ini sudah keluar, jadi barisnya tidak bisa dihapus">–</span>
                      : <button type="button" className="btn-icon" onClick={() => setItems(items.filter((i) => i.key !== x.key))} aria-label="Hapus" title={x.fromGudang ? 'Lepas dari nota (stok di gudang tetap)' : 'Hapus'}><X size={16} strokeWidth={1.75} /></button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <UnitDatalist />
          </div>
        )}
        {adding ? (
          <div className="mt">
            <ItemSearch value={null} onChange={pickItem} autoFocus branchId={branch.id} />
            <button type="button" className="btn btn-sm mt" onClick={() => setAdding(null)}>Batal</button>
          </div>
        ) : (
          <div className="row gap mt">
            <button type="button" className="btn btn-primary" onClick={() => setPulling(true)}>+ Tarik dari barang masuk Gudang</button>
            <button type="button" className="btn" onClick={() => setAdding(true)}>+ Tambah barang baru</button>
          </div>
        )}
        <p className="muted small"><b>Tarik dari barang masuk Gudang</b>: barang yang sudah dicatat Gudang sebagai "Dari supplier (nota menyusul)". Stoknya sudah masuk, jadi tidak bertambah lagi; harga beli dari Gudang (bila ada) terisi dan bisa ditimpa sesuai nota. <b>Tambah barang baru</b>: untuk barang yang belum dicatat Gudang, stok bertambah. Barang yang belum ada di gudang bisa langsung ditambahkan dari pencarian. Satuan (pcs, set, liter, ...) berlaku untuk barang itu. {seeSell ? 'Harga' : 'Harga beli'} terisi dari batch terakhir barang itu (bisa diubah); batch lama tetap memakai harganya sendiri.</p>
      </div>

      <div className="section-head mt"><h2>Foto nota</h2></div>
      <div className="card">
        <NotaPhotoField branchId={orig.branch_id || branch.id} photos={photos} onChange={setPhotos} canRemoveSaved={canRemove} />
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
        <button type="button" className="btn" onClick={async () => { if (await draft.leave()) nav(back) }}>Batal</button>
        <button className="btn btn-primary" disabled={busy || orig.is_cancelled}>{busy ? 'Menyimpan…' : isEdit ? 'Simpan perubahan' : 'Simpan pembelian'}</button>
      </div>

      {pulling && <PullStockInModal branchId={branch.id} exclude={items.filter((x) => x.batch_id).map((x) => x.batch_id)}
        onClose={() => setPulling(false)} onPick={pullBatches} />}
      {newSupplier && <SupplierModal supplier={{}} onClose={() => setNewSupplier(false)}
        onSaved={(s) => { setNewSupplier(false); loadSuppliers(); setH((x) => ({ ...x, supplier_id: s.id })) }} />}
    </form>
  )
}

// Pilih barang masuk Gudang (dari supplier, belum masuk nota) untuk ditarik ke pembelian
function PullStockInModal({ branchId, exclude, onClose, onPick }) {
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const [sel, setSel] = useState(() => new Set())
  const [term, setTerm] = useState('')
  useEffect(() => {
    supabase.rpc('stock_in_unlinked', { p_branch: branchId }).then(({ data, error }) => {
      if (error) setError(errMsg(error))
      setRows((data || []).filter((r) => !exclude.includes(r.batch_id)))
    })
  }, [branchId]) // eslint-disable-line react-hooks/exhaustive-deps
  const t = term.trim().toLowerCase()
  const shown = (rows || []).filter((r) => !t || [r.item_name, r.item_code, r.notes, r.created_by_name].some((v) => (v || '').toLowerCase().includes(t)))
  const toggle = (id) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const allOn = shown.length > 0 && shown.every((r) => sel.has(r.batch_id))
  const toggleAll = () => setSel((s) => { const n = new Set(s); shown.forEach((r) => (allOn ? n.delete(r.batch_id) : n.add(r.batch_id))); return n })

  return (
    <Modal title="Tarik dari barang masuk Gudang" onClose={onClose} wide
      footer={<>
        <button type="button" className="btn" onClick={onClose}>Batal</button>
        <button type="button" className="btn btn-primary" disabled={!sel.size} onClick={() => onPick((rows || []).filter((r) => sel.has(r.batch_id)))}>
          Tarik {sel.size || ''} barang ke nota
        </button>
      </>}>
      <ErrorBox error={error} />
      <p className="muted small">Barang yang dicatat Gudang sebagai "Dari supplier (nota menyusul)" dan belum masuk nota mana pun. Stoknya sudah masuk, jadi tidak bertambah lagi.</p>
      {rows === null ? <span className="muted">Memuat…</span> : !rows.length ? (
        <p className="muted">Belum ada barang masuk Gudang yang menunggu nota.</p>
      ) : (
        <>
          <input value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Cari nama / kode barang, keterangan" aria-label="Cari" />
          <div className="table-wrap mt">
            <table className="table">
              <thead><tr>
                <th><input type="checkbox" checked={allOn} onChange={toggleAll} aria-label="Pilih semua" /></th>
                <th>Tanggal masuk</th><th>Barang</th><th className="r">Jumlah</th><th className="r">Harga beli (Gudang)</th><th>Keterangan</th>
              </tr></thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.batch_id} onClick={() => toggle(r.batch_id)} style={{ cursor: 'pointer' }}>
                    <td><input type="checkbox" checked={sel.has(r.batch_id)} onChange={() => toggle(r.batch_id)} onClick={(e) => e.stopPropagation()} aria-label={'Pilih ' + r.item_name} /></td>
                    <td className="nowrap">{tanggal(r.received_at)}</td>
                    <td><CategoryTag category={r.category} /> <strong>{r.item_name}</strong><div className="muted small">{[r.item_code, r.batch_code].filter(Boolean).join(' · ')}</div></td>
                    <td className="r nowrap">{num(r.qty_in)} {r.unit}{Number(r.qty_remaining) < Number(r.qty_in) && <div className="muted small">sisa {num(r.qty_remaining)}</div>}</td>
                    <td className="r nowrap">{r.buy_price === null ? <span className="warn-text small">Belum diisi</span> : rupiah(r.buy_price)}</td>
                    <td className="small">{[r.notes, r.created_by_name && 'oleh ' + r.created_by_name].filter(Boolean).join(' · ') || '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Modal>
  )
}
