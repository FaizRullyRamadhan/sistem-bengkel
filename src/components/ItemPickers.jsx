import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { likeTerm, rupiah, tanggal, num, SECTIONS, sectionLabel } from '../lib/format'
import { Modal } from './ui'

// Kunci untuk mengenali sparepart yang sama: sparepart katalog lewat part_id,
// sparepart di luar katalog lewat keterangannya (huruf besar/kecil & spasi diabaikan).
export function partKey(it) {
  if (!it || it.item_type !== 'sparepart') return null
  if (it.part_id) return 'p:' + it.part_id
  const d = (it.description || '').trim().replace(/\s+/g, ' ').toLowerCase()
  return d ? 'd:' + d : null
}

// Riwayat sparepart yang pernah dipasang di kendaraan ini: dari estimasi lain (versi terakhir)
// yang sudah Masuk WO. Hasil: Map partKey -> [{ number, date }] (terbaru dulu).
export async function partHistoryForVehicle(vehicleId, excludeNumber = null) {
  const map = new Map()
  if (!vehicleId) return map
  const { data } = await supabase.from('estimate_items')
    .select('part_id, item_type, description, estimate:estimates!inner(number, estimate_date, status, is_latest, vehicle_id)')
    .eq('item_type', 'sparepart')
    .eq('estimate.vehicle_id', vehicleId).eq('estimate.status', 'disetujui').eq('estimate.is_latest', true)
  for (const r of data || []) {
    if (!r.estimate || (excludeNumber && r.estimate.number === excludeNumber)) continue
    const k = partKey(r)
    if (!k) continue
    const list = map.get(k) || []
    if (!list.some((x) => x.number === r.estimate.number)) list.push({ number: r.estimate.number, date: r.estimate.estimate_date })
    map.set(k, list)
  }
  for (const list of map.values()) list.sort((a, b) => String(b.date).localeCompare(String(a.date)))
  return map
}

// Teks singkat riwayat pemasangan, mis. "Pernah dipasang 12 Nov 2026 (EST-0012)"
export function historyText(list) {
  if (!list?.length) return ''
  const [last] = list
  return `Pernah dipasang di kendaraan ini ${tanggal(last.date)}${last.number ? ` (${last.number})` : ''}${list.length > 1 ? `, total ${list.length}×` : ''}`
}

// Daftar jenis mobil yang sudah dipakai di katalog sparepart (urut abjad).
export async function vehicleMakes() {
  const { data } = await supabase.from('parts').select('vehicle_make').not('vehicle_make', 'is', null)
  return [...new Set((data || []).map((x) => x.vehicle_make))].sort()
}

// Pilih sparepart dari katalog (khusus estimasi, tidak terhubung ke stok gudang).
// section: kategori awal (kabin / boks). Katalog hanya menampilkan sparepart kategori itu.
// vehicle: kendaraan di estimasi; jika "merek tipe" (mis. HINO 500) atau mereknya cocok dengan
// jenis mobil di katalog, langsung jadi filter awal.
// existing: baris estimasi saat ini. Sparepart yang sudah ada diberi tanda, dan saat dipilih lagi
// pengguna memilih: tambah qty baris lama (onAddQty(index)) atau tetap buat baris baru.
// history: hasil partHistoryForVehicle, untuk info "pernah dipasang di kendaraan ini".
// Pop-up tetap terbuka setelah memilih, jadi bisa menambah banyak sparepart sekaligus.
// added: jumlah baris yang sudah ditambah selama pop-up terbuka (ditampilkan di bawah).
export function PartPickerModal({ onPick, onClose, onAddQty, existing = [], history = null, added = 0, section: initial = 'kabin', vehicle = null }) {
  const [term, setTerm] = useState('')
  const [dup, setDup] = useState(null) // { item, idx } menunggu pilihan pengguna
  const [flash, setFlash] = useState('') // nama item terakhir yang ditambahkan
  const inputRef = useRef(null)
  const [rows, setRows] = useState([])
  const [section, setSection] = useState(initial)
  const [make, setMake] = useState('')
  const [makes, setMakes] = useState([])

  useEffect(() => {
    vehicleMakes().then((list) => {
      setMakes(list)
      const norm = (x) => (x || '').trim().replace(/\s+/g, ' ').toUpperCase()
      const brand = norm(vehicle?.brand)
      const full = norm([vehicle?.brand, vehicle?.model].filter(Boolean).join(' '))
      const hit = [full, brand].find((x) => x && list.includes(x))
        || (brand && list.find((m) => full.startsWith(m + ' ') || m === brand))
      if (hit) setMake(hit)
    })
  }, [vehicle?.brand, vehicle?.model])

  // Daftar sparepart hanya muncul setelah pengguna mengetik (tidak ada saran awal)
  useEffect(() => {
    if (!term.trim()) { setRows([]); return }
    const h = setTimeout(async () => {
      let q = supabase.from('parts').select('*').eq('is_active', true).eq('section', section)
        .or(`name.ilike.${likeTerm(term)},code.ilike.${likeTerm(term)},category.ilike.${likeTerm(term)},compatibility.ilike.${likeTerm(term)}`)
      if (make) q = q.eq('vehicle_make', make)
      const { data } = await q.order('name').limit(40)
      setRows(data || [])
    }, 200)
    return () => clearTimeout(h)
  }, [term, section, make])

  const findExisting = (it) => { const k = partKey(it); return k ? existing.findIndex((x) => partKey(x) === k) : -1 }
  const histOf = (it) => history?.get(partKey(it))

  // Setelah menambah: tampilkan konfirmasi singkat, kosongkan isian manual, dan kembali ke kolom cari
  function done(text, clear) {
    setDup(null); setFlash(text)
    if (clear) setTerm('')
    setTimeout(() => inputRef.current?.focus(), 0)
  }
  function choose(item) {
    const idx = findExisting(item)
    if (idx >= 0) return setDup({ item, idx })
    onPick(item)
    done(`${item.description || 'Baris manual'} ditambahkan`, !item.part_id)
  }
  function pick(part) {
    choose({
      item_type: 'sparepart', part_id: part.id, batch_id: null, service_id: null,
      description: part.name, unit: part.unit, qty: 1,
      unit_price: Number(part.ref_sell_price || 0), discount_percent: 0, _code: part.code, section: part.section || section,
    })
  }
  const base = { item_type: 'sparepart', part_id: null, batch_id: null, service_id: null, unit: 'pcs', qty: 1, discount_percent: 0, unit_price: 0, section }

  if (dup) {
    const old = existing[dup.idx]
    const hist = histOf(dup.item)
    return (
      <Modal title="Sparepart sudah ada di estimasi" onClose={() => setDup(null)} size="sm"
        footer={<>
          <button type="button" className="btn" onClick={() => setDup(null)}>Batal</button>
          <button type="button" className="btn" onClick={() => { onPick(dup.item); done(`${dup.item.description} ditambahkan sebagai baris baru`, !dup.item.part_id) }}>Tetap buat baris baru</button>
          <button type="button" className="btn btn-primary" autoFocus onClick={() => { onAddQty?.(dup.idx); done(`Qty ${old.description} jadi ${num(Number(old.qty || 0) + 1)}`) }}>Tambah qty jadi {num(Number(old.qty || 0) + 1)}</button>
        </>}>
        <div className="dialog-msg">
          <strong>{dup.item.description}</strong> sudah ada di baris {dup.idx + 1} ({sectionLabel(old.section).toLowerCase()}, qty {num(old.qty)} {old.unit || ''}).
          Mau tambah qty baris itu, atau tetap buat baris baru?
        </div>
        {hist && <div className="alert alert-warn mt small">{historyText(hist)}.</div>}
      </Modal>
    )
  }

  return (
    <Modal title={'Pilih sparepart ' + sectionLabel(section).toLowerCase()} onClose={onClose} wide footer={<PickerFooter added={added} flash={flash} onClose={onClose} />}>
      <SectionSwitch value={section} onChange={setSection} />
      <div className="filters">
        <input ref={inputRef} className="grow" autoFocus placeholder="Cari nama, kode, kategori, atau kecocokan…" value={term} onChange={(e) => setTerm(e.target.value)} />
        {makes.length > 0 && (
          <select value={make} onChange={(e) => setMake(e.target.value)} aria-label="Jenis mobil">
            <option value="">Semua jenis mobil</option>
            {makes.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        )}
      </div>
      <div className="list mt">
        {term.trim() && !rows.length && <div className="muted small pad">Tidak ada sparepart {sectionLabel(section).toLowerCase()}{make ? ' ' + make : ''} yang cocok di katalog.</div>}
        {rows.map((p) => {
          const it = { item_type: 'sparepart', part_id: p.id }
          const inEst = findExisting(it) >= 0
          const hist = histOf(it)
          return (
          <button key={p.id} className="list-row" onClick={() => pick(p)}>
            <div className="grow">
              <strong>{p.name}</strong>
              {inEst && <> <span className="badge badge-nospk">Sudah ada di estimasi</span></>}
              <div className="muted small">{[p.code, p.vehicle_make, p.brand, p.category].filter(Boolean).join(' · ')}</div>
              {hist && <div className="warn-text small">{historyText(hist)}</div>}
            </div>
            <span className="r nowrap">{p.ref_sell_price ? rupiah(p.ref_sell_price) + ' / ' + p.unit : <span className="muted small">harga diisi manual</span>}</span>
          </button>
          )
        })}
        <button className="list-row" onClick={() => choose({ ...base, description: term.trim() })}>
          <div className="grow"><strong>+ Sparepart {sectionLabel(section).toLowerCase()} lain (ketik manual)</strong>{term.trim() && <div className="muted small">"{term.trim()}"</div>}</div>
        </button>
      </div>
    </Modal>
  )
}

// Pop-up tetap terbuka setelah memilih, jadi bisa menambah banyak jasa sekaligus.
export function ServicePickerModal({ onPick, onClose, existing = [], added = 0, section: initial = 'kabin' }) {
  const [term, setTerm] = useState('')
  const [flash, setFlash] = useState('')
  const inputRef = useRef(null)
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
  const inEst = (sid) => existing.some((x) => x.item_type === 'jasa' && x.service_id === sid)
  function add(item, clear) {
    onPick(item)
    setFlash(`${item.description || 'Baris manual'} ditambahkan`)
    if (clear) setTerm('')
    setTimeout(() => inputRef.current?.focus(), 0)
  }
  return (
    <Modal title={'Pilih jasa perbaikan ' + sectionLabel(section).toLowerCase()} onClose={onClose} footer={<PickerFooter added={added} flash={flash} onClose={onClose} />}>
      <SectionSwitch value={section} onChange={setSection} />
      <input ref={inputRef} autoFocus placeholder="Cari jasa…" value={term} onChange={(e) => setTerm(e.target.value)} />
      <div className="list mt">
        {rows.map((s) => (
          <button key={s.id} className="list-row" onClick={() => add({ ...base, service_id: s.id, description: s.name, unit_price: Number(s.standard_price) })}>
            <div className="grow"><strong>{s.name}</strong>{inEst(s.id) && <> <span className="badge badge-nospk">Sudah ada di estimasi</span></>}<div className="muted small">{s.category}</div></div>
            <span>{rupiah(s.standard_price)}</span>
          </button>
        ))}
        <button className="list-row" onClick={() => add({ ...base, service_id: null, description: term.trim() || '', unit_price: 0 }, true)}>
          <div className="grow"><strong>+ Jasa {sectionLabel(section).toLowerCase()} lain (ketik manual)</strong>{term.trim() && <div className="muted small">"{term.trim()}"</div>}</div>
        </button>
      </div>
    </Modal>
  )
}

// Bagian bawah pop-up pilih item: jumlah yang sudah ditambahkan + tombol selesai.
// Menutup pop-up (tombol ini, X, Esc, atau klik di luar) langsung menyimpan estimasi.
function PickerFooter({ added, flash, onClose }) {
  return (
    <>
      <span className="picker-status" role="status" aria-live="polite">
        {added ? <><strong>{num(added)} item ditambahkan.</strong> {flash}</> : 'Klik item untuk menambah. Bisa pilih banyak sekaligus.'}
      </span>
      <button type="button" className="btn btn-primary" onClick={onClose}>{added ? 'Selesai & simpan' : 'Tutup'}</button>
    </>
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
