import { useCallback, useEffect, useState } from 'react'
import { supabase, errMsg } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { can } from '../lib/roles'
import { likeTerm, rupiah, SECTIONS, sectionLabel, TRUCK_SIZES, isTruckSize } from '../lib/format'
import { vehicleMakes, PartMakeField, partMakeFits, partMakeError } from '../components/ItemPickers'
import { PageHead, Modal, Field, ErrorBox, Empty, Loading, NumberInput, useToast } from '../components/ui'
import { DeleteButton } from '../components/DeleteButton'

const EMPTY = { code: '', name: '', brand: '', category: '', unit: 'pcs', min_stock: 0, compatibility: '', vehicle_make: '', ref_sell_price: '', section: 'kabin', is_active: true }

export default function Parts() {
  const { role } = useAuth()
  const seePrice = can(role, 'viewSellPrice') // Gudang tidak melihat harga jual
  const [term, setTerm] = useState('')
  const [cat, setCat] = useState('')
  const [section, setSection] = useState('')
  const [make, setMake] = useState('')
  const [makes, setMakes] = useState([])
  const [rows, setRows] = useState(null)
  const [cats, setCats] = useState([])
  const [editing, setEditing] = useState(null)
  const [showInactive, setShowInactive] = useState(false)

  const load = useCallback(async () => {
    let q = supabase.from('parts').select('*').order('name').limit(300)
    if (term.trim()) q = q.or(`name.ilike.${likeTerm(term)},code.ilike.${likeTerm(term)},brand.ilike.${likeTerm(term)},compatibility.ilike.${likeTerm(term)},vehicle_make.ilike.${likeTerm(term)}`)
    if (make) q = q.eq('vehicle_make', make)
    if (cat) q = q.eq('category', cat)
    if (section) q = q.eq('section', section)
    if (!showInactive) q = q.eq('is_active', true)
    const { data } = await q
    setRows(data || [])
  }, [term, cat, section, make, showInactive])

  useEffect(() => { const h = setTimeout(load, 250); return () => clearTimeout(h) }, [load])
  useEffect(() => {
    supabase.from('parts').select('category').not('category', 'is', null).then(({ data }) => {
      setCats([...new Set((data || []).map((x) => x.category))].sort())
    })
    vehicleMakes().then(setMakes)
  }, [editing])

  const edit = can(role, 'editParts')

  return (
    <div>
      <PageHead title="Katalog Sparepart" sub="Daftar sparepart & harga untuk estimasi. Tidak terhubung ke stok gudang.">
        {edit && <button className="btn btn-primary" onClick={() => setEditing(EMPTY)}>+ Sparepart</button>}
      </PageHead>
      <div className="filters">
        <input className="grow" placeholder="Cari nama, kode, merek, jenis mobil, atau kecocokan…" value={term} onChange={(e) => setTerm(e.target.value)} />
        <select value={section} onChange={(e) => { const v = e.target.value; setSection(v); if (make && v && !partMakeFits(v, make)) setMake('') }} aria-label="Kategori perbaikan">
          <option value="">Kabin & Boks</option>
          {SECTIONS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
        <select value={make} onChange={(e) => setMake(e.target.value)} aria-label="Jenis mobil">
          <option value="">Semua jenis mobil</option>
          {(section === 'boks' ? TRUCK_SIZES : section === 'kabin' ? makes.filter((m) => !isTruckSize(m)) : makes).map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
        <select value={cat} onChange={(e) => setCat(e.target.value)}>
          <option value="">Semua kategori</option>
          {cats.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <label className="check"><input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Tampilkan nonaktif</label>
      </div>
      {!rows ? <Loading /> : !rows.length ? <Empty>{term.trim() || cat || section || make ? 'Tidak ada sparepart yang cocok.' : 'Belum ada sparepart.'}</Empty> : (
        <div className="list">
          {rows.map((p) => {
            const Row = edit ? 'button' : 'div'
            return (
              <Row key={p.id} className={'list-row' + (p.is_active ? '' : ' inactive')} {...(edit ? { type: 'button', onClick: () => setEditing(p) } : {})}>
                <div className="grow">
                  <span className={'tag tag-sec-' + (p.section || 'kabin')}>{sectionLabel(p.section)}</span>{' '}
                  {p.vehicle_make && <><span className="tag">{p.vehicle_make}</span>{' '}</>}
                  <strong>{p.name}</strong>{!p.is_active && <span className="muted"> (nonaktif)</span>}
                  <div className="muted small">{[p.code, p.brand, p.category].filter(Boolean).join(' · ')}</div>
                  {p.compatibility && <div className="small">Cocok: {p.compatibility}</div>}
                </div>
                {seePrice && (
                  <div className="r nowrap">
                    {p.ref_sell_price ? <b>{rupiah(p.ref_sell_price)}</b> : <span className="muted small">belum ada harga</span>}
                    <div className="muted small">/ {p.unit}</div>
                  </div>
                )}
              </Row>
            )
          })}
        </div>
      )}
      {editing && <PartModal part={editing} categories={cats} makes={makes} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load() }} />}
    </div>
  )
}

function PartModal({ part, categories, makes, onClose, onSaved }) {
  const toast = useToast()
  const [p, setP] = useState({ ...EMPTY, ...part, ref_sell_price: part.ref_sell_price ?? '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const isNew = !part.id
  const up = (k) => (e) => setP({ ...p, [k]: e.target.value })

  async function save(e) {
    e.preventDefault()
    setBusy(true); setError('')
    try {
      const makeErr = partMakeError(p.section || 'kabin', p.vehicle_make)
      if (makeErr) throw new Error(makeErr)
      const payload = {
        code: p.code.trim().toUpperCase(), name: p.name.trim(), brand: p.brand || null, category: p.category?.trim() || null,
        unit: p.unit || 'pcs', vehicle_make: p.vehicle_make?.trim().toUpperCase() || null, compatibility: p.compatibility || null, section: p.section || 'kabin',
        ref_sell_price: p.ref_sell_price === '' ? null : Number(p.ref_sell_price), is_active: p.is_active,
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
      footer={<><DeleteButton table="parts" id={part.id} className="btn btn-danger-o foot-left" onDone={onSaved} /><button className="btn" onClick={onClose}>Batal</button><button className="btn btn-primary" form="part-form" disabled={busy}>{busy ? 'Menyimpan…' : 'Simpan'}</button></>}>
      <form id="part-form" onSubmit={save}>
        <ErrorBox error={error} />
        <div className="grid-2">
          <Field label="Kode" required><input value={p.code} onChange={up('code')} required /></Field>
          <Field label="Nama" required><input value={p.name} onChange={up('name')} required /></Field>
          <Field label="Kategori perbaikan" required>
            <select value={p.section || 'kabin'} onChange={(e) => {
              const sec = e.target.value
              setP({ ...p, section: sec, ...(!partMakeFits(sec, p.vehicle_make) ? { vehicle_make: '' } : {}) })
            }}>
              {SECTIONS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
          </Field>
          <PartMakeField section={p.section || 'kabin'} value={p.vehicle_make} onChange={(v) => setP({ ...p, vehicle_make: v })} makes={makes} listId="part-makes" />
          <Field label="Merek"><input value={p.brand || ''} onChange={up('brand')} /></Field>
          <Field label="Kategori">
            <input list="part-cats" value={p.category || ''} onChange={up('category')} placeholder="Oli, Rem, Filter…" />
            <datalist id="part-cats">{categories.map((c) => <option key={c} value={c} />)}</datalist>
          </Field>
          <Field label="Satuan"><input value={p.unit} onChange={up('unit')} placeholder="pcs, botol, liter, set" /></Field>
          <Field label="Harga untuk estimasi (Rp)" hint="Terisi otomatis saat sparepart ini dipilih di estimasi (bisa diubah di estimasi)">
            <NumberInput value={p.ref_sell_price} onChange={(x) => setP({ ...p, ref_sell_price: x })} />
          </Field>
          <Field label="Kecocokan kendaraan (opsional)"><input value={p.compatibility || ''} onChange={up('compatibility')} placeholder="Avanza 2015-2021, Xenia" /></Field>
        </div>
        {!isNew && <label className="check"><input type="checkbox" checked={p.is_active} onChange={(e) => setP({ ...p, is_active: e.target.checked })} /> Aktif (tampil di katalog & estimasi)</label>}
      </form>
    </Modal>
  )
}
