import { useEffect, useState } from 'react'
import { supabase, errMsg } from '../lib/supabase'
import { likeTerm, num, rupiah, tanggal, sellFollowsBuy } from '../lib/format'
import { WO_STATUS, can } from '../lib/roles'
import { useAuth } from '../lib/auth'
import { Modal, Field, ErrorBox, NumberInput, useToast, promptDialog, alertDialog } from './ui'

export const CATEGORY = { sparepart: 'Sparepart', material: 'Material' }

export const MOVE_LABEL = {
  saldo_awal: 'Stok awal',
  masuk_pembelian: 'Pembelian',
  masuk_retur: 'Kembali dari nopol',
  masuk_penyesuaian: 'Penyesuaian (masuk)',
  keluar_work_order: 'Keluar ke nopol',
  keluar_retur_supplier: 'Retur ke supplier',
  keluar_rusak: 'Rusak / hilang',
  keluar_penyesuaian: 'Penyesuaian (keluar)',
  transfer_keluar: 'Transfer keluar',
  transfer_masuk: 'Transfer masuk',
  opname: 'Stok opname',
}
const IN_TYPES = ['masuk_pembelian', 'saldo_awal', 'masuk_retur', 'masuk_penyesuaian']
const IN_LABEL = { masuk_pembelian: 'Dari supplier (nota menyusul)', masuk_retur: 'Retur / barang kembali' }
const OUT_OTHER = ['keluar_rusak', 'keluar_retur_supplier', 'keluar_penyesuaian']

// Barang keluar yang masih bisa dibatalkan / diubah (bukan bagian dari pembatalan pembelian)
export const canCancelMove = (m) => Number(m.qty) < 0 && !m.cancelled_at && m.ref_table !== 'purchases' &&
  ['keluar_work_order', ...OUT_OTHER].includes(m.movement_type)
// Barang masuk selain pembelian yang bisa diubah jumlahnya (bukan hasil pembatalan barang keluar)
export const canEditStockIn = (m) => Number(m.qty) > 0 && !m.reversal_of && !m.ref_table && IN_TYPES.includes(m.movement_type)

// Satuan barang yang sering dipakai (boleh diketik lain)
export const UNITS = ['pcs', 'set', 'unit', 'pasang', 'lembar', 'liter', 'kaleng', 'botol', 'tube', 'meter', 'roll', 'kg', 'gram', 'dus', 'pak']
export function UnitDatalist() {
  return <datalist id="unit-options">{UNITS.map((u) => <option key={u} value={u} />)}</datalist>
}

// Simpan satuan barang bila diubah di form barang masuk / pembelian
export async function saveItemUnit(item, unit) {
  const u = (unit || '').trim()
  if (!item || !u || u === item.unit) return null
  const { error } = await supabase.rpc('set_stock_item_unit', { p_item: item.id, p_unit: u })
  return error ? errMsg(error) : null
}

// Ambil teks keterangan yang diketik pengguna dari "Ke B 1234 XY (WO/..) · keterangan"
const stripWoPrefix = (notes) => (notes || '').replace(/^Ke .*? \([^)]*\)(?: · )?/, '')

export function CategoryTag({ category }) {
  return <span className={'tag tag-cat-' + category}>{CATEGORY[category] || category}</span>
}

// Sisa stok per barang di cabang ini
export async function fetchItemStock(branchId) {
  const { data } = await supabase.rpc('get_item_stock', { p_branch: branchId })
  const map = {}
  for (const r of data || []) map[r.item_id] = Number(r.qty)
  return map
}

// Pilih barang gudang dengan mengetik nama/kode. Barang yang belum ada bisa langsung ditambahkan.
export function ItemSearch({ value, onChange, autoFocus, branchId, allowNew = true }) {
  const [term, setTerm] = useState('')
  const [rows, setRows] = useState([])
  const [stock, setStock] = useState({})
  const [adding, setAdding] = useState(false)
  useEffect(() => { if (branchId) fetchItemStock(branchId).then(setStock) }, [branchId])
  // Daftar barang hanya muncul setelah pengguna mengetik (tidak ada saran awal)
  useEffect(() => {
    if (value) return
    if (!term.trim()) { setRows([]); return }
    const h = setTimeout(async () => {
      const { data } = await supabase.from('stock_items').select('id, code, name, category, unit, brand, min_stock').eq('is_active', true)
        .or(`name.ilike.${likeTerm(term)},code.ilike.${likeTerm(term)},brand.ilike.${likeTerm(term)}`).order('name').limit(15)
      setRows(data || [])
    }, 200)
    return () => clearTimeout(h)
  }, [term, value])

  if (value) {
    return (
      <div className="picked">
        <div className="grow"><CategoryTag category={value.category} /> <strong>{value.name}</strong> <span className="muted small">{value.code} · {value.unit}</span></div>
        <button type="button" className="btn btn-sm" onClick={() => onChange(null)}>Ganti</button>
      </div>
    )
  }
  return (
    <div>
      <input autoFocus={autoFocus} placeholder="Ketik nama atau kode barang…" value={term} onChange={(e) => setTerm(e.target.value)} aria-label="Barang" />
      {!term.trim() ? (allowNew && <button type="button" className="btn btn-sm" style={{ marginTop: 6 }} onClick={() => setAdding(true)}>+ Barang baru</button>) : <div className="list pick-list no-num">
        {rows.map((p) => (
          <button type="button" key={p.id} className="list-row" onClick={() => onChange(p)}>
            <div className="grow"><CategoryTag category={p.category} /> <strong>{p.name}</strong> <span className="muted small">{p.code}{p.brand ? ' · ' + p.brand : ''}</span></div>
            {branchId && <span className={'small nowrap ' + ((stock[p.id] || 0) > 0 ? 'stock-ok' : 'muted')}>Stok {num(stock[p.id] || 0)} {p.unit}</span>}
          </button>
        ))}
        {!rows.length && <div className="muted small pad">Tidak ada barang yang cocok.</div>}
        {allowNew && (
          <button type="button" className="list-row" onClick={() => setAdding(true)}>
            <div className="grow"><strong>+ Barang baru{term.trim() ? `: "${term.trim()}"` : ''}</strong><div className="muted small">Tambahkan ke daftar barang gudang</div></div>
          </button>
        )}
      </div>}
      {adding && <ItemModal item={{ name: term.trim() }} onClose={() => setAdding(false)} onSaved={(it) => { setAdding(false); onChange(it) }} />}
    </div>
  )
}

// Tambah / ubah barang gudang (sparepart atau material)
export function ItemModal({ item, onClose, onSaved }) {
  const toast = useToast()
  const isNew = !item.id
  const [f, setF] = useState({
    category: item.category || 'sparepart', name: item.name || '', code: item.code || '', brand: item.brand || '',
    unit: item.unit || 'pcs', min_stock: item.min_stock ?? 0, notes: item.notes || '', is_active: item.is_active ?? true,
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const up = (k) => (e) => setF({ ...f, [k]: e.target.value })

  async function save(e) {
    e.preventDefault()
    setBusy(true); setError('')
    const payload = {
      category: f.category, name: f.name.trim(), code: f.code.trim() || null, brand: f.brand.trim() || null,
      unit: f.unit.trim() || 'pcs', min_stock: Number(f.min_stock) || 0, notes: f.notes.trim() || null, is_active: f.is_active,
    }
    const q = isNew
      ? supabase.from('stock_items').insert(payload).select('id, code, name, category, unit, brand, min_stock').single()
      : supabase.from('stock_items').update(payload).eq('id', item.id).select('id, code, name, category, unit, brand, min_stock').single()
    const { data, error } = await q
    setBusy(false)
    if (error) return setError(/duplicate|unique/i.test(error.message) ? 'Kode barang sudah dipakai barang lain.' : errMsg(error))
    toast(isNew ? `Barang baru: ${data.name} (${data.code})` : 'Barang disimpan')
    onSaved(data)
  }

  return (
    <Modal title={isNew ? 'Barang gudang baru' : 'Ubah barang gudang'} onClose={onClose}
      footer={<><button type="button" className="btn" onClick={onClose}>Batal</button><button className="btn btn-primary" form="item-form" disabled={busy}>{busy ? 'Menyimpan…' : 'Simpan'}</button></>}>
      <form id="item-form" onSubmit={save}>
        <ErrorBox error={error} />
        <Field label="Kategori" required>
          <div className="seg">
            {Object.entries(CATEGORY).map(([k, l]) => (
              <button type="button" key={k} className={f.category === k ? 'on' : ''} onClick={() => setF({ ...f, category: k })}>{l}</button>
            ))}
          </div>
        </Field>
        <Field label="Nama barang" required><input value={f.name} onChange={up('name')} required autoFocus /></Field>
        <div className="grid-2">
          <Field label="Kode" hint={isNew ? 'Kosongkan agar dibuat otomatis, mis. ' + (f.category === 'material' ? 'MT' : 'SP') + '-0001' : null}>
            <input value={f.code} onChange={up('code')} placeholder="Otomatis" />
          </Field>
          <Field label="Merek"><input value={f.brand} onChange={up('brand')} /></Field>
          <Field label="Satuan"><input value={f.unit} onChange={up('unit')} list="unit-options" placeholder="pcs, set, liter, kaleng" /><UnitDatalist /></Field>
          <Field label="Stok minimum" hint="Peringatan muncul bila stok di bawah angka ini"><NumberInput value={f.min_stock} onChange={(x) => setF({ ...f, min_stock: x })} /></Field>
        </div>
        <Field label="Catatan"><input value={f.notes} onChange={up('notes')} placeholder="Opsional" /></Field>
        {!isNew && <label className="check"><input type="checkbox" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} /> Aktif (muncul di pencarian barang)</label>}
      </form>
    </Modal>
  )
}

// Barang masuk selain pembelian: stok awal, retur, penyesuaian. Selalu jadi batch baru.
export function StockInModal({ item: initialItem, branchId, onClose, onSaved }) {
  const toast = useToast()
  const { role } = useAuth()
  const seeSell = can(role, 'viewSellPrice') // Gudang hanya mengisi harga beli
  const [item, setItemRaw] = useState(initialItem || null)
  const [unit, setUnit] = useState(initialItem?.unit || '')
  const setItem = (it) => { setItemRaw(it); setUnit(it?.unit || '') }
  const [f, setF] = useState({ type: 'masuk_pembelian', qty: '', buy: '', sell: '', notes: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [count, setCount] = useState(0)

  async function save(e, again) {
    e?.preventDefault()
    const form = document.getElementById('stock-in-form')
    if (!form.reportValidity()) return
    if (!item) { setError('Pilih barang dulu.'); return }
    setBusy(true); setError('')
    const unitErr = await saveItemUnit(item, unit)
    if (unitErr) { setBusy(false); setError(unitErr); return }
    const { error } = await supabase.rpc('stock_in', {
      p_item: item.id, p_qty: Number(f.qty), p_buy: f.buy === '' || f.buy === null ? null : Number(f.buy), // kosong = belum diisi (Finance mengisi nanti)
      p_sell: seeSell && f.sell !== '' && f.sell !== null ? Number(f.sell) : null, // kosong = ikut harga jual batch terakhir barang ini
      p_type: f.type, p_notes: f.notes || null,
    })
    setBusy(false)
    if (error) { setError(errMsg(error)); return }
    toast(`${item.name}: masuk ${num(f.qty)} ${unit.trim() || item.unit}`)
    if (again) {
      setCount((c) => c + 1)
      setItem(initialItem ? { ...initialItem, unit: unit.trim() || initialItem.unit } : null)
      setF({ ...f, qty: '', buy: '', sell: '', notes: '' })
    } else onSaved()
  }

  return (
    <Modal title="Barang masuk" onClose={count ? onSaved : onClose} wide
      footer={<>
        <button type="button" className="btn" onClick={count ? onSaved : onClose}>{count ? 'Selesai' : 'Batal'}</button>
        {!initialItem && <button type="button" className="btn" disabled={busy} onClick={(e) => save(e, true)}>Simpan & tambah lagi</button>}
        <button className="btn btn-primary" form="stock-in-form" disabled={busy}>{busy ? 'Menyimpan…' : 'Simpan'}</button>
      </>}>
      <form id="stock-in-form" onSubmit={save}>
        <ErrorBox error={error} />
        {count > 0 && <div className="alert alert-info">{count} barang sudah disimpan.</div>}
        <p className="muted small">Barang dari supplier: pilih jenis "Dari supplier (nota menyusul)". Stok langsung bertambah, lalu Finance menarik barang ini ke nota di menu Pembelian (stok tidak bertambah lagi). Setiap barang masuk menjadi batch baru dengan harganya sendiri; batch lama tidak berubah.</p>
        <div className="item-unit-row">
          <Field label="Barang" required><ItemSearch value={item} onChange={setItem} autoFocus={!initialItem} branchId={branchId} /></Field>
          <Field label="Satuan" required hint={item && unit.trim() && unit.trim() !== item.unit ? 'Satuan barang ini ikut diubah' : null}>
            <input value={unit} onChange={(e) => setUnit(e.target.value)} list="unit-options" placeholder="pcs, set" required disabled={!item} aria-label="Satuan" />
          </Field>
          <UnitDatalist />
        </div>
        <div className="grid-2">
          <Field label="Jenis" required>
            <select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
              {IN_TYPES.map((t) => <option key={t} value={t}>{IN_LABEL[t] || MOVE_LABEL[t]}</option>)}
            </select>
          </Field>
          <Field label={'Jumlah' + (item && unit.trim() ? ` (${unit.trim()})` : '')} required>
            <NumberInput value={f.qty} onChange={(x) => setF({ ...f, qty: x })} min="0.01" required />
          </Field>
          <Field label="Harga beli per satuan (Rp)" hint={f.type === 'masuk_pembelian' ? 'Opsional. Boleh dikosongkan; Finance mengisi harga dari nota saat menarik barang ini ke Pembelian.' : 'Boleh dikosongkan, lalu diisi nanti lewat Ubah harga di kartu stok.'}>
            <NumberInput value={f.buy} onChange={(x) => setF((v) => ({ ...v, buy: x, sell: seeSell ? sellFollowsBuy(v.buy, v.sell, x) : v.sell }))} placeholder="Belum diisi" />
          </Field>
          {seeSell && (
            <Field label="Harga jual per satuan (Rp)" hint="Opsional. Ikut terisi dari harga beli. Bila kosong, memakai harga jual batch terakhir barang ini. Omzet tetap dihitung dari estimasi.">
              <NumberInput value={f.sell} onChange={(x) => setF({ ...f, sell: x })} placeholder="Belum diisi" />
            </Field>
          )}
        </div>
        <Field label="Keterangan"><input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="Opsional" /></Field>
      </form>
    </Modal>
  )
}

// Cari nopol / work order tujuan barang keluar
export function WoSearch({ value, onChange, branchId }) {
  const [term, setTerm] = useState('')
  const [rows, setRows] = useState(null)
  // Daftar nopol hanya muncul setelah pengguna mengetik (tidak ada saran awal)
  useEffect(() => {
    if (value) return
    if (!term.trim()) { setRows(null); return }
    const h = setTimeout(async () => {
      const { data } = await supabase.rpc('stock_wo_options', { p_term: term.trim(), p_branch: branchId })
      setRows(data || [])
    }, 200)
    return () => clearTimeout(h)
  }, [term, value, branchId])

  if (value) {
    return (
      <div className="picked">
        <div className="grow"><b className="plate">{value.plate_number}</b> <span className="muted small">{value.number} · {WO_STATUS[value.status]}{value.customer_name ? ' · ' + value.customer_name : ''}</span></div>
        <button type="button" className="btn btn-sm" onClick={() => onChange(null)}>Ganti</button>
      </div>
    )
  }
  return (
    <div>
      <input placeholder="Ketik no. polisi, no. WO, atau no. SPK…" value={term} onChange={(e) => setTerm(e.target.value)} aria-label="Nopol tujuan" />
      {term.trim() !== '' && <div className="list pick-list no-num">
        {(rows || []).map((w) => (
          <button type="button" key={w.work_order_id} className="list-row" onClick={() => onChange(w)}>
            <div className="grow">
              <b className="plate">{w.plate_number}</b> <span className="small">{w.vehicle}</span>
              <div className="muted small">{w.number}{w.spk_number ? ' · SPK ' + w.spk_number : ''}{w.customer_name ? ' · ' + w.customer_name : ''}</div>
            </div>
            <span className="small muted nowrap">{WO_STATUS[w.status]}</span>
          </button>
        ))}
        {rows && !rows.length && <div className="muted small pad">Tidak ada work order yang cocok.</div>}
      </div>}
    </div>
  )
}

// Barang keluar: ke nopol (harga beli jadi modal) atau lainnya (retur supplier, rusak, penyesuaian).
export function StockOutModal({ item: initialItem, batch: initialBatch, wo: initialWo, branchId, onClose, onSaved }) {
  const toast = useToast()
  const { role } = useAuth()
  const seePrice = can(role, 'viewSellPrice') // Gudang tidak melihat harga jual saat barang keluar
  const [item, setItem] = useState(initialItem || null)
  const [batches, setBatches] = useState(null)
  const [batchId, setBatchId] = useState(initialBatch?.id || '')
  const [purpose, setPurpose] = useState('nopol')
  const [wo, setWo] = useState(initialWo || null)
  const [f, setF] = useState({ type: 'keluar_rusak', qty: '', sell: '', notes: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [count, setCount] = useState(0)

  useEffect(() => {
    setBatches(null)
    if (!item) return
    supabase.from('stock_batches').select('id, batch_code, received_at, qty_remaining, buy_price, sell_price')
      .eq('item_id', item.id).eq('branch_id', branchId).gt('qty_remaining', 0).order('received_at')
      .then(({ data }) => {
        setBatches(data || [])
        if (data?.length === 1 && !initialBatch) setBatchId(data[0].id)
      })
  }, [item, branchId]) // eslint-disable-line react-hooks/exhaustive-deps

  const batch = batches?.find((b) => b.id === batchId)
  // Harga jual mengikuti batch yang dipilih (bisa diubah)
  useEffect(() => { if (batch) setF((x) => ({ ...x, sell: Number(batch.sell_price) })) }, [batch?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  async function save(e, again) {
    e?.preventDefault()
    const form = document.getElementById('stock-out-form')
    if (!form.reportValidity()) return
    if (!item || !batchId) { setError('Pilih barang dan batch dulu.'); return }
    if (purpose === 'nopol' && !wo) { setError('Pilih nopol tujuan.'); return }
    setBusy(true); setError('')
    const { error } = await supabase.rpc('stock_out', purpose === 'nopol'
      ? { p_batch: batchId, p_qty: Number(f.qty), p_type: 'keluar_work_order', p_wo: wo.work_order_id, p_sell: seePrice ? Number(f.sell) || 0 : null, p_notes: f.notes || null }
      : { p_batch: batchId, p_qty: Number(f.qty), p_type: f.type, p_notes: f.notes })
    setBusy(false)
    if (error) { setError(errMsg(error)); return }
    toast(`${item.name}: keluar ${num(f.qty)} ${item.unit}` + (purpose === 'nopol' ? ` ke ${wo.plate_number}` : ''))
    if (again) {
      setCount((c) => c + 1)
      setItem(initialItem || null); setBatchId(''); setBatches(null)
      setF({ ...f, qty: '', sell: '', notes: '' })
    } else onSaved()
  }

  const close = count ? onSaved : onClose
  return (
    <Modal title="Barang keluar" onClose={close} wide
      footer={<>
        <button type="button" className="btn" onClick={close}>{count ? 'Selesai' : 'Batal'}</button>
        {!initialItem && <button type="button" className="btn" disabled={busy} onClick={(e) => save(e, true)}>Simpan & tambah lagi</button>}
        <button className="btn btn-primary" form="stock-out-form" disabled={busy}>{busy ? 'Menyimpan…' : 'Simpan'}</button>
      </>}>
      <form id="stock-out-form" onSubmit={save}>
        <ErrorBox error={error} />
        {count > 0 && <div className="alert alert-info">{count} barang sudah dicatat keluar{purpose === 'nopol' && wo ? ` ke ${wo.plate_number}` : ''}.</div>}
        <Field label="Keluar untuk" required>
          <div className="seg">
            <button type="button" className={purpose === 'nopol' ? 'on' : ''} onClick={() => setPurpose('nopol')}>Kendaraan (nopol)</button>
            <button type="button" className={purpose === 'lain' ? 'on' : ''} onClick={() => setPurpose('lain')}>Lainnya</button>
          </div>
        </Field>
        {purpose === 'nopol'
          ? <Field label="Nopol tujuan" required hint={seePrice ? 'Harga beli barang ini jadi modal kendaraan tersebut. Omzet tetap dari estimasi.' : null}><WoSearch value={wo} onChange={setWo} branchId={branchId} /></Field>
          : (
            <Field label="Jenis" required>
              <select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
                {OUT_OTHER.map((t) => <option key={t} value={t}>{MOVE_LABEL[t]}</option>)}
              </select>
            </Field>
          )}
        <Field label="Barang" required><ItemSearch value={item} onChange={(p) => { setItem(p); setBatchId('') }} branchId={branchId} allowNew={false} /></Field>
        {item && (
          <Field label="Batch" required>
            {batches === null ? <span className="muted">Memuat batch…</span> : !batches.length ? <span className="warn-text">Stok barang ini kosong. Catat barang masuk dulu.</span> : (
              <div className="list no-num">
                {batches.map((b) => (
                  <label key={b.id} className={'list-row' + (batchId === b.id ? ' picked' : '')}>
                    <input type="radio" name="batch" checked={batchId === b.id} onChange={() => setBatchId(b.id)} style={{ width: 'auto' }} />
                    <div className="grow">
                      <strong>{b.batch_code || 'Batch'}</strong> <span className="muted small">masuk {tanggal(b.received_at)}</span>
                      {seePrice && <div className="small muted">Beli {b.buy_price === null ? 'belum diisi' : rupiah(b.buy_price)} · Jual {rupiah(b.sell_price)}</div>}
                    </div>
                    <span className="stock-ok">Sisa {num(b.qty_remaining)}</span>
                  </label>
                ))}
              </div>
            )}
          </Field>
        )}
        <div className="grid-2">
          <Field label={'Jumlah' + (item ? ` (${item.unit})` : '')} required hint={batch ? `Maksimal ${num(batch.qty_remaining)}` : null}>
            <NumberInput value={f.qty} onChange={(x) => setF({ ...f, qty: x })} min="0.01" max={batch ? Number(batch.qty_remaining) : undefined} required />
          </Field>
          {purpose === 'nopol' && seePrice && (
            <Field label="Harga jual per satuan (Rp)" required
              hint={f.qty && f.sell !== '' ? `Total harga jual ${rupiah(Number(f.qty) * Number(f.sell))}` : 'Terisi dari harga jual batch'}>
              <NumberInput value={f.sell} onChange={(x) => setF({ ...f, sell: x })} required />
            </Field>
          )}
        </div>
        <Field label="Keterangan" required={purpose !== 'nopol'}>
          <input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} required={purpose !== 'nopol'}
            placeholder={purpose === 'nopol' ? 'Opsional' : 'Misalnya: pecah saat bongkar, retur ke Toko ABC'} />
        </Field>
      </form>
    </Modal>
  )
}

// Batalkan barang keluar yang salah input (barang kembali ke batchnya)
export async function cancelStockOut(m, toast) {
  const what = m.item_name ? `${num(Math.abs(m.qty))} ${m.unit || ''} ${m.item_name}` : `${num(Math.abs(m.qty))} barang`
  const reason = await promptDialog(`Batalkan barang keluar ${what}? Barang kembali ke stok.`,
    { title: 'Batalkan barang keluar', label: 'Alasan (opsional)', placeholder: 'mis. salah input nopol', ok: 'Batalkan barang keluar', cancel: 'Kembali', danger: true })
  if (reason === null) return false
  const { error } = await supabase.rpc('cancel_stock_out', { p_movement: m.movement_id || m.id, p_reason: reason || null })
  if (error) { await alertDialog(errMsg(error), { error: true }); return false }
  toast('Barang keluar dibatalkan, stok kembali')
  return true
}

// Ubah barang keluar yang salah input: jumlah, nopol tujuan, harga jual, keterangan.
// Selisih jumlah diambil dari / dikembalikan ke batch yang sama.
export function StockOutEditModal({ moveId, branchId, onClose, onSaved }) {
  const toast = useToast()
  const { role } = useAuth()
  const seePrice = can(role, 'viewSellPrice')
  const [m, setM] = useState(null)
  const [wo, setWo] = useState(null)
  const [f, setF] = useState({ qty: '', sell: '', notes: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    supabase.from('stock_movements')
      .select('id, qty, movement_type, work_order_id, unit_sell_price, notes, cancelled_at, item:stock_items(name, unit), batch:stock_batches(batch_code, qty_remaining)')
      .eq('id', moveId).single()
      .then(async ({ data, error }) => {
        if (!alive) return
        if (error) { setError(errMsg(error)); return }
        const isWo = data.movement_type === 'keluar_work_order'
        setM(data)
        setF({ qty: Math.abs(Number(data.qty)), sell: Number(data.unit_sell_price ?? 0), notes: isWo ? stripWoPrefix(data.notes) : (data.notes || '') })
        if (isWo && data.work_order_id) {
          const { data: w } = await supabase.from('work_orders').select('id, number, status, vehicle:vehicles(plate_number)').eq('id', data.work_order_id).single()
          if (alive && w) setWo({ work_order_id: w.id, number: w.number, status: w.status, plate_number: w.vehicle?.plate_number })
        }
      })
    return () => { alive = false }
  }, [moveId])

  const isWo = m?.movement_type === 'keluar_work_order'
  const max = m ? Number(m.batch?.qty_remaining || 0) + Math.abs(Number(m.qty)) : undefined
  const unit = m?.item?.unit || ''

  async function save(e) {
    e.preventDefault()
    if (isWo && !wo) { setError('Pilih nopol tujuan.'); return }
    setBusy(true); setError('')
    const { error } = await supabase.rpc('update_stock_out', {
      p_movement: m.id, p_qty: Number(f.qty), p_wo: isWo ? wo.work_order_id : null,
      p_sell: isWo && seePrice ? Number(f.sell) || 0 : null, p_notes: f.notes || null,
    })
    setBusy(false)
    if (error) { setError(errMsg(error)); return }
    toast(`${m.item?.name}: barang keluar diubah`)
    onSaved()
  }

  return (
    <Modal title="Ubah barang keluar" onClose={onClose}
      footer={<><button type="button" className="btn" onClick={onClose}>Batal</button><button className="btn btn-primary" form="stock-out-edit-form" disabled={busy || !m}>{busy ? 'Menyimpan…' : 'Simpan'}</button></>}>
      <form id="stock-out-edit-form" onSubmit={save}>
        <ErrorBox error={error} />
        {!m ? (!error && <span className="muted">Memuat…</span>) : (
          <>
            <p><strong>{m.item?.name}</strong> <span className="muted small">· batch {m.batch?.batch_code || '–'}</span></p>
            <Field label="Jenis" required hint={f.type === 'masuk_pembelian' && m.movement_type !== 'masuk_pembelian' ? 'Setelah disimpan, barang ini muncul di daftar tarikan Finance di menu Pembelian. Stok tidak berubah.' : null}>
              <select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
                {IN_TYPES.map((t) => <option key={t} value={t}>{IN_LABEL[t] || MOVE_LABEL[t]}</option>)}
              </select>
            </Field>
            {isWo && <Field label="Nopol tujuan" required><WoSearch value={wo} onChange={setWo} branchId={branchId} /></Field>}
            <div className="grid-2">
              <Field label={`Jumlah (${unit})`} required hint={`Maksimal ${num(max)} (sisa batch + jumlah ini)`}>
                <NumberInput value={f.qty} onChange={(x) => setF({ ...f, qty: x })} min="0.01" max={max} required autoFocus />
              </Field>
              {isWo && seePrice && (
                <Field label="Harga jual per satuan (Rp)" required hint={f.qty && f.sell !== '' ? `Total harga jual ${rupiah(Number(f.qty) * Number(f.sell))}` : null}>
                  <NumberInput value={f.sell} onChange={(x) => setF({ ...f, sell: x })} required />
                </Field>
              )}
            </div>
            <Field label="Keterangan" required={!isWo}>
              <input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} required={!isWo} placeholder={isWo ? 'Opsional' : ''} />
            </Field>
          </>
        )}
      </form>
    </Modal>
  )
}

// Ubah barang masuk (dari supplier / stok awal / retur / penyesuaian) yang salah input, termasuk jenisnya.
// Jumlah tidak boleh kurang dari yang sudah keluar dari batch itu.
export function StockInEditModal({ moveId, onClose, onSaved }) {
  const toast = useToast()
  const [m, setM] = useState(null)
  const [f, setF] = useState({ qty: '', notes: '', type: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let alive = true
    supabase.from('stock_movements')
      .select('id, qty, movement_type, notes, item:stock_items(name, unit), batch:stock_batches(batch_code, qty_in, qty_remaining)')
      .eq('id', moveId).single()
      .then(({ data, error }) => {
        if (!alive) return
        if (error) { setError(errMsg(error)); return }
        setM(data)
        setF({ qty: Number(data.qty), notes: data.notes || '', type: data.movement_type })
      })
    return () => { alive = false }
  }, [moveId])
  const used = m ? Math.max(Number(m.batch?.qty_in || 0) - Number(m.batch?.qty_remaining || 0), 0) : 0

  async function save(e) {
    e.preventDefault()
    setBusy(true); setError('')
    const { error } = await supabase.rpc('update_stock_in', { p_movement: m.id, p_qty: Number(f.qty), p_notes: f.notes || null, p_type: f.type || null })
    setBusy(false)
    if (error) { setError(errMsg(error)); return }
    toast(`${m.item?.name}: barang masuk diubah`)
    onSaved()
  }

  return (
    <Modal title="Ubah barang masuk" onClose={onClose}
      footer={<><button type="button" className="btn" onClick={onClose}>Batal</button><button className="btn btn-primary" form="stock-in-edit-form" disabled={busy || !m}>{busy ? 'Menyimpan…' : 'Simpan'}</button></>}>
      <form id="stock-in-edit-form" onSubmit={save}>
        <ErrorBox error={error} />
        {!m ? (!error && <span className="muted">Memuat…</span>) : (
          <>
            <p><strong>{m.item?.name}</strong> <span className="muted small">· batch {m.batch?.batch_code || '–'}</span></p>
            <Field label="Jenis" required hint={f.type === 'masuk_pembelian' && m.movement_type !== 'masuk_pembelian' ? 'Setelah disimpan, barang ini muncul di daftar tarikan Finance di menu Pembelian. Stok tidak berubah.' : null}>
              <select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
                {IN_TYPES.map((t) => <option key={t} value={t}>{IN_LABEL[t] || MOVE_LABEL[t]}</option>)}
              </select>
            </Field>
            <Field label={`Jumlah masuk (${m.item?.unit || ''})`} required hint={used > 0 ? `Sudah keluar ${num(used)}, jadi minimal ${num(used)}` : null}>
              <NumberInput value={f.qty} onChange={(x) => setF({ ...f, qty: x })} min={used > 0 ? used : '0.01'} required autoFocus />
            </Field>
            <Field label="Keterangan"><input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="Opsional" /></Field>
            <p className="muted small">Harga batch diubah lewat tombol "Ubah harga" di daftar batch.</p>
          </>
        )}
      </form>
    </Modal>
  )
}

// Ubah harga satu batch. Harga jual: Pemilik. Harga beli (modal): Pemilik / Kepala Bengkel / Finance / Gudang.
export function BatchPriceModal({ batch, unit, canBuy, canSell, onClose, onSaved }) {
  const toast = useToast()
  const [buy, setBuy] = useState(batch.buy_price === null ? '' : Number(batch.buy_price))
  const [sell, setSell] = useState(Number(batch.sell_price))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function save(e) {
    e.preventDefault()
    setBusy(true); setError('')
    const changed = []
    if (canBuy && buy !== '' && buy !== null && (batch.buy_price === null || Number(buy) !== Number(batch.buy_price))) {
      const { error } = await supabase.rpc('set_batch_buy_price', { p_batch: batch.id, p_buy: Number(buy) })
      if (error) { setBusy(false); setError(errMsg(error)); return }
      changed.push('harga beli')
    }
    if (canSell && Number(sell) !== Number(batch.sell_price)) {
      const { error } = await supabase.rpc('set_batch_sell_price', { p_batch: batch.id, p_sell: Number(sell) })
      if (error) { setBusy(false); setError(errMsg(error)); return }
      changed.push('harga jual')
    }
    setBusy(false)
    toast(changed.length ? `Batch ${batch.batch_code || ''}: ${changed.join(' & ')} diubah` : 'Tidak ada perubahan')
    onSaved()
  }
  const per = unit || 'satuan'
  return (
    <Modal title={'Ubah harga batch ' + (batch.batch_code || '')} onClose={onClose}
      footer={<><button type="button" className="btn" onClick={onClose}>Batal</button><button className="btn btn-primary" form="batch-price-form" disabled={busy}>{busy ? 'Menyimpan…' : 'Simpan'}</button></>}>
      <form id="batch-price-form" onSubmit={save}>
        <ErrorBox error={error} />
        {canBuy && (
          <Field label={'Harga beli / modal per ' + per + ' (Rp)'} required={batch.buy_price !== null}
            hint={(batch.buy_price === null ? 'Harga beli batch ini belum diisi saat barang masuk. ' : '') + 'Modal barang yang sudah keluar dari batch ini ikut diperbarui, jadi laporan laba ikut berubah. Nilai nota pembelian dan hutang supplier tidak berubah.'}>
            <NumberInput value={buy} onChange={(x) => { if (canSell) setSell(sellFollowsBuy(buy, sell, x)); setBuy(x) }} required={batch.buy_price !== null} autoFocus placeholder="Belum diisi" />
          </Field>
        )}
        {canSell && (
          <Field label={'Harga jual per ' + per + ' (Rp)'} required hint="Barang yang sudah keluar ke nopol dari batch ini ikut diperbarui, kecuali yang harga jualnya sudah diubah sendiri.">
            <NumberInput value={sell} onChange={setSell} required autoFocus={!canBuy} />
          </Field>
        )}
      </form>
    </Modal>
  )
}
