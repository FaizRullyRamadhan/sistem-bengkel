import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { likeTerm, rupiah, SECTIONS, sectionLabel } from '../lib/format'
import { Modal } from './ui'

// Pilih sparepart dari katalog (khusus estimasi, tidak terhubung ke stok gudang).
// section: kategori awal (kabin / boks). Katalog hanya menampilkan sparepart kategori itu.
export function PartPickerModal({ onPick, onClose, section: initial = 'kabin' }) {
  const [term, setTerm] = useState('')
  const [rows, setRows] = useState([])
  const [section, setSection] = useState(initial)

  // Daftar sparepart hanya muncul setelah pengguna mengetik (tidak ada saran awal)
  useEffect(() => {
    if (!term.trim()) { setRows([]); return }
    const h = setTimeout(async () => {
      const { data } = await supabase.from('parts').select('*').eq('is_active', true).eq('section', section)
        .or(`name.ilike.${likeTerm(term)},code.ilike.${likeTerm(term)},category.ilike.${likeTerm(term)},compatibility.ilike.${likeTerm(term)}`)
        .order('name').limit(40)
      setRows(data || [])
    }, 200)
    return () => clearTimeout(h)
  }, [term, section])

  function pick(part) {
    onPick({
      item_type: 'sparepart', part_id: part.id, batch_id: null, service_id: null,
      description: part.name, unit: part.unit, qty: 1,
      unit_price: Number(part.ref_sell_price || 0), discount_percent: 0, _code: part.code, section: part.section || section,
    })
  }
  const base = { item_type: 'sparepart', part_id: null, batch_id: null, service_id: null, unit: 'pcs', qty: 1, discount_percent: 0, unit_price: 0, section }

  return (
    <Modal title={'Pilih sparepart ' + sectionLabel(section).toLowerCase()} onClose={onClose} wide>
      <SectionSwitch value={section} onChange={setSection} />
      <input autoFocus placeholder="Cari nama, kode, kategori, atau kecocokan…" value={term} onChange={(e) => setTerm(e.target.value)} />
      <div className="list mt">
        {term.trim() && !rows.length && <div className="muted small pad">Tidak ada sparepart {sectionLabel(section).toLowerCase()} yang cocok di katalog.</div>}
        {rows.map((p) => (
          <button key={p.id} className="list-row" onClick={() => pick(p)}>
            <div className="grow">
              <strong>{p.name}</strong>
              <div className="muted small">{[p.code, p.brand, p.category].filter(Boolean).join(' · ')}</div>
            </div>
            <span className="r nowrap">{p.ref_sell_price ? rupiah(p.ref_sell_price) + ' / ' + p.unit : <span className="muted small">harga diisi manual</span>}</span>
          </button>
        ))}
        <button className="list-row" onClick={() => onPick({ ...base, description: term.trim() })}>
          <div className="grow"><strong>+ Sparepart {sectionLabel(section).toLowerCase()} lain (ketik manual)</strong>{term.trim() && <div className="muted small">"{term.trim()}"</div>}</div>
        </button>
      </div>
    </Modal>
  )
}

export function ServicePickerModal({ onPick, onClose, section: initial = 'kabin' }) {
  const [term, setTerm] = useState('')
  const [rows, setRows] = useState([])
  const [section, setSection] = useState(initial)
  useEffect(() => {
    const h = setTimeout(async () => {
      let q = supabase.from('services').select('*').eq('is_active', true).eq('section', section).order('name').limit(50)
      if (term.trim()) q = q.or(`name.ilike.${likeTerm(term)},category.ilike.${likeTerm(term)}`)
      const { data } = await q
      setRows(data || [])
    }, 200)
    return () => clearTimeout(h)
  }, [term, section])
  const base = { item_type: 'jasa', part_id: null, batch_id: null, unit: null, qty: 1, discount_percent: 0, section }
  return (
    <Modal title={'Pilih jasa perbaikan ' + sectionLabel(section).toLowerCase()} onClose={onClose}>
      <SectionSwitch value={section} onChange={setSection} />
      <input autoFocus placeholder="Cari jasa…" value={term} onChange={(e) => setTerm(e.target.value)} />
      <div className="list mt">
        {rows.map((s) => (
          <button key={s.id} className="list-row" onClick={() => onPick({ ...base, service_id: s.id, description: s.name, unit_price: Number(s.standard_price) })}>
            <div className="grow"><strong>{s.name}</strong><div className="muted small">{s.category}</div></div>
            <span>{rupiah(s.standard_price)}</span>
          </button>
        ))}
        <button className="list-row" onClick={() => onPick({ ...base, service_id: null, description: term.trim() || '', unit_price: 0 })}>
          <div className="grow"><strong>+ Jasa {sectionLabel(section).toLowerCase()} lain (ketik manual)</strong>{term.trim() && <div className="muted small">"{term.trim()}"</div>}</div>
        </button>
      </div>
    </Modal>
  )
}

// Pilihan kategori perbaikan: Kabin / Boks
export function SectionSwitch({ value, onChange, className = '' }) {
  return (
    <div className={'seg ' + className} role="group" aria-label="Kategori perbaikan">
      {SECTIONS.map(([k, label]) => (
        <button key={k} type="button" className={value === k ? 'on' : ''} aria-pressed={value === k} onClick={() => onChange(k)}>{label}</button>
      ))}
    </div>
  )
}

export function lineTotal(it) {
  return Math.round(Number(it.qty || 0) * Number(it.unit_price || 0) * (1 - Number(it.discount_percent || 0) / 100))
}

// Pembagian baris estimasi seperti format cetak: I part kabin, II part boks, III jasa kabin, IV jasa boks.
export const ESTIMATE_GROUPS = [
  { key: 'sparepart-kabin', type: 'sparepart', section: 'kabin', title: 'PENGGANTIAN PART KABIN' },
  { key: 'sparepart-boks', type: 'sparepart', section: 'boks', title: 'PENGGANTIAN PART BOKS' },
  { key: 'jasa-kabin', type: 'jasa', section: 'kabin', title: 'JASA PERBAIKAN KABIN' },
  { key: 'jasa-boks', type: 'jasa', section: 'boks', title: 'JASA PERBAIKAN BOKS' },
]
export function estimateGroups(items) {
  return ESTIMATE_GROUPS.map((g) => ({ ...g, items: items.filter((i) => i.item_type === g.type && (i.section || 'kabin') === g.section) }))
}
