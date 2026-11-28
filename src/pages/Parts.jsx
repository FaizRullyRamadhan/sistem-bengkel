import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase, errMsg } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { can } from '../lib/roles'
import { likeTerm, num, rupiah } from '../lib/format'
import { fetchStockMap } from '../lib/queries'
import { PageHead, Modal, Field, ErrorBox, Empty, Loading, NumberInput, useToast } from '../components/ui'

const EMPTY = { code: '', name: '', brand: '', category: '', unit: 'pcs', min_stock: 0, compatibility: '', ref_sell_price: '', photo_url: '', is_active: true }

export default function Parts() {
  const { role, branch } = useAuth()
  const [term, setTerm] = useState('')
  const [cat, setCat] = useState('')
  const [rows, setRows] = useState(null)
  const [stock, setStock] = useState({})
  const [cats, setCats] = useState([])
  const [editing, setEditing] = useState(null)
  const [showInactive, setShowInactive] = useState(false)
  const [view, setView] = useState(() => localGet('parts-view') || 'grid')

  const load = useCallback(async () => {
    let q = supabase.from('parts').select('*').order('name').limit(300)
    if (term.trim()) q = q.or(`name.ilike.${likeTerm(term)},code.ilike.${likeTerm(term)},brand.ilike.${likeTerm(term)},compatibility.ilike.${likeTerm(term)}`)
    if (cat) q = q.eq('category', cat)
    if (!showInactive) q = q.eq('is_active', true)
    const { data } = await q
    setRows(data || [])
  }, [term, cat, showInactive])

  useEffect(() => { const h = setTimeout(load, 250); return () => clearTimeout(h) }, [load])
  useEffect(() => {
    fetchStockMap(branch?.id).then(setStock)
    supabase.from('parts').select('category').not('category', 'is', null).then(({ data }) => {
      setCats([...new Set((data || []).map((x) => x.category))].sort())
    })
  }, [branch?.id, editing])

  const edit = can(role, 'editParts')
  const switchView = (v) => { setView(v); localSet('parts-view', v) }

  return (
    <div>
      <PageHead title="Katalog Sparepart" sub="Harga beli & jual dicatat per batch saat barang masuk (mulai Minggu 2)">
        {edit && <button className="btn btn-primary" onClick={() => setEditing(EMPTY)}>+ Sparepart</button>}
      </PageHead>
      <div className="filters">
        <input className="grow" placeholder="Cari nama, kode, merek, atau kecocokan…" value={term} onChange={(e) => setTerm(e.target.value)} />
        <select value={cat} onChange={(e) => setCat(e.target.value)}>
          <option value="">Semua kategori</option>
          {cats.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <label className="check"><input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Tampilkan nonaktif</label>
        <div className="seg seg-sm">
          <button className={view === 'grid' ? 'on' : ''} onClick={() => switchView('grid')}>Katalog</button>
          <button className={view === 'list' ? 'on' : ''} onClick={() => switchView('list')}>Daftar</button>
        </div>
      </div>
      {!rows ? <Loading /> : !rows.length ? <Empty>Belum ada sparepart.</Empty> : view === 'grid' ? (
        <div className="part-grid">
          {rows.map((p) => {
            const qty = stock[p.id] || 0
            const low = qty <= Number(p.min_stock)
            return (
              <button key={p.id} className={'part-card' + (p.is_active ? '' : ' inactive')} onClick={() => edit && setEditing(p)} disabled={!edit}>
                <div className="part-photo">{p.photo_url ? <img src={p.photo_url} alt="" loading="lazy" /> : <span>⚙</span>}</div>
                <div className="part-info">
                  <div className="muted small">{p.code}{p.category ? ' · ' + p.category : ''}</div>
                  <strong>{p.name}</strong>
                  <div className="small">{p.brand}</div>
                  <div className="part-meta">
                    <span>{p.ref_sell_price ? rupiah(p.ref_sell_price) : <span className="muted">harga per batch</span>}</span>
                    <span className={low ? 'stock-low' : 'stock-ok'}>Stok {num(qty)} {p.unit}</span>
                  </div>
                </div>
              </button>
            )
          })}
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Kode</th><th>Nama</th><th>Merek</th><th>Kategori</th><th className="r">Stok</th><th className="r">Min</th><th className="r">Harga acuan</th></tr></thead>
            <tbody>
              {rows.map((p) => {
                const qty = stock[p.id] || 0
                return (
                  <tr key={p.id} onClick={() => edit && setEditing(p)} className={edit ? 'clickable' : ''}>
                    <td>{p.code}</td><td>{p.name}{!p.is_active && <span className="muted"> (nonaktif)</span>}</td><td>{p.brand}</td><td>{p.category}</td>
                    <td className={'r ' + (qty <= Number(p.min_stock) ? 'stock-low' : '')}>{num(qty)} {p.unit}</td>
                    <td className="r">{num(p.min_stock)}</td><td className="r">{p.ref_sell_price ? rupiah(p.ref_sell_price) : '–'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {editing && <PartModal part={editing} categories={cats} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load() }} />}
    </div>
  )
}

function PartModal({ part, categories, onClose, onSaved }) {
  const toast = useToast()
  const [p, setP] = useState({ ...EMPTY, ...part, ref_sell_price: part.ref_sell_price ?? '' })
  const [file, setFile] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const isNew = !part.id
  const up = (k) => (e) => setP({ ...p, [k]: e.target.value })
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : p.photo_url), [file, p.photo_url])

  async function save(e) {
    e.preventDefault()
    setBusy(true); setError('')
    try {
      let photo_url = p.photo_url || null
      if (file) {
        const ext = (file.name.split('.').pop() || 'jpg').toLowerCase()
        const path = `${p.code.trim().replace(/[^\w-]/g, '_')}-${Date.now()}.${ext}`
        const { error } = await supabase.storage.from('part-photos').upload(path, file, { upsert: true, contentType: file.type })
        if (error) throw error
        photo_url = supabase.storage.from('part-photos').getPublicUrl(path).data.publicUrl
      }
      const payload = {
        code: p.code.trim().toUpperCase(), name: p.name.trim(), brand: p.brand || null, category: p.category?.trim() || null,
        unit: p.unit || 'pcs', min_stock: Number(p.min_stock) || 0, compatibility: p.compatibility || null,
        ref_sell_price: p.ref_sell_price === '' ? null : Number(p.ref_sell_price), photo_url, is_active: p.is_active,
      }
      const { error } = isNew
        ? await supabase.from('parts').insert(payload)
        : await supabase.from('parts').update(payload).eq('id', part.id)
      if (error) throw error
      toast('Sparepart disimpan')
      onSaved()
    } catch (err) { setError(errMsg(err)) }
    setBusy(false)
  }

  return (
    <Modal title={isNew ? 'Sparepart baru' : 'Ubah sparepart'} onClose={onClose} wide
      footer={<><button className="btn" onClick={onClose}>Batal</button><button className="btn btn-primary" form="part-form" disabled={busy}>{busy ? 'Menyimpan…' : 'Simpan'}</button></>}>
      <form id="part-form" onSubmit={save}>
        <ErrorBox error={error} />
        <div className="grid-2">
          <Field label="Kode" required><input value={p.code} onChange={up('code')} required /></Field>
          <Field label="Nama" required><input value={p.name} onChange={up('name')} required /></Field>
          <Field label="Merek"><input value={p.brand || ''} onChange={up('brand')} /></Field>
          <Field label="Kategori">
            <input list="part-cats" value={p.category || ''} onChange={up('category')} placeholder="Oli, Rem, Filter…" />
            <datalist id="part-cats">{categories.map((c) => <option key={c} value={c} />)}</datalist>
          </Field>
          <Field label="Satuan"><input value={p.unit} onChange={up('unit')} placeholder="pcs, botol, liter, set" /></Field>
          <Field label="Stok minimum"><NumberInput value={p.min_stock} onChange={(x) => setP({ ...p, min_stock: x })} /></Field>
          <Field label="Harga jual acuan (opsional)" hint="Dipakai jika belum ada batch stok. Harga sebenarnya mengikuti batch.">
            <NumberInput value={p.ref_sell_price} onChange={(x) => setP({ ...p, ref_sell_price: x })} />
          </Field>
          <Field label="Kecocokan kendaraan (opsional)"><input value={p.compatibility || ''} onChange={up('compatibility')} placeholder="Avanza 2015-2021, Xenia" /></Field>
          <Field label="Foto (opsional)">
            <input type="file" accept="image/*" capture="environment" onChange={(e) => setFile(e.target.files?.[0] || null)} />
          </Field>
          <div>{preview && <img className="photo-preview" src={preview} alt="Foto sparepart" />}</div>
        </div>
        {!isNew && <label className="check"><input type="checkbox" checked={p.is_active} onChange={(e) => setP({ ...p, is_active: e.target.checked })} /> Aktif (tampil di katalog & estimasi)</label>}
      </form>
    </Modal>
  )
}

function localGet(k) { try { return localStorage.getItem(k) } catch { return null } }
function localSet(k, v) { try { localStorage.setItem(k, v) } catch { /* abaikan */ } }
