import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { likeTerm, rupiah, tanggal, num, SECTIONS, sectionLabel, TRUCK_SIZES, isTruckSize, vehicleTruckSize } from '../lib/format'
import { Modal, Field, ErrorBox, NumberInput } from './ui'

// Kunci untuk mengenali sparepart yang sama: sparepart katalog lewat part_id,
// sparepart di luar katalog lewat keterangannya (huruf besar/kecil & spasi diabaikan).
// Nomor part sebuah baris estimasi. Kolom part_no (029) bisa diedit per baris.
// Jika kosong (baris lama, migrasi 029 belum lengkap, atau tersimpan oleh versi aplikasi lama),
// nomor part diambil dari katalog supaya tidak hilang.
export function partNo(it) {
  if (!it || it.item_type !== 'sparepart') return ''
  return (it.part_no || it.part?.code || it._code || '').trim()
}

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
// section (opsional): hanya jenis mobil di kategori itu. Sparepart kabin memakai merek
// (HINO 500, HINO DUTRO, ...), sparepart boks memakai ukuran truk (TRUK BESAR / TRUK KECIL).
export async function vehicleMakes(section = null) {
  let q = supabase.from('parts').select('vehicle_make').not('vehicle_make', 'is', null)
  if (section) q = q.eq('section', section)
  const { data } = await q
  return [...new Set((data || []).map((x) => x.vehicle_make))].sort()
}

// Jenis mobil yang boleh untuk sparepart: kabin = merek (bukan ukuran truk), boks = TRUK BESAR / TRUK KECIL.
export function partMakeFits(section, make) {
  const m = (make || '').trim()
  return section === 'boks' ? isTruckSize(m) : !isTruckSize(m)
}
// Pesan error jika jenis mobil tidak sesuai kategori perbaikan (kosong = boleh disimpan).
export function partMakeError(section, make) {
  if (section === 'boks') return isTruckSize(make) ? '' : 'Sparepart boks wajib memilih TRUK BESAR atau TRUK KECIL.'
  return isTruckSize(make) ? 'Sparepart kabin memakai jenis mobil (mis. HINO 500), bukan TRUK BESAR / TRUK KECIL.' : ''
}

// Isian jenis mobil sparepart. Boks: pilih TRUK BESAR / TRUK KECIL. Kabin: ketik / pilih merek.
export function PartMakeField({ section, value, onChange, makes = [], listId }) {
  if (section === 'boks') {
    return (
      <Field label="Ukuran truk" required>
        <select value={isTruckSize(value) ? value : ''} onChange={(e) => onChange(e.target.value)} required>
          <option value="">Pilih…</option>
          {TRUCK_SIZES.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
      </Field>
    )
  }
  return (
    <Field label="Jenis mobil" hint="Kosongkan jika berlaku untuk semua jenis mobil">
      <input list={listId} value={value || ''} onChange={(e) => onChange(e.target.value)} placeholder="HINO 500, HINO DUTRO…" />
      <datalist id={listId}>{makes.filter((m) => !isTruckSize(m)).map((m) => <option key={m} value={m} />)}</datalist>
    </Field>
  )
}

// Pilihan jenis mobil terakhir di pemilih jasa, dipakai juga untuk sparepart boks.
export const CLASS_KEY = 'jasa-jenis-mobil'

// Filter awal ukuran truk di pemilih jasa / sparepart boks: ikut kendaraan, kalau tidak diketahui pakai pilihan terakhir
function initialClass(vehicle, only = null) {
  const v = vehicleTruckSize(vehicle) || localStorage.getItem(CLASS_KEY) || ''
  return !only || only(v) ? v : ''
}

// Daftar jenis mobil yang sudah dipakai di daftar jasa (mis. TRUK BESAR, MOBIL KECIL).
export async function serviceClasses() {
  const { data } = await supabase.from('services').select('vehicle_class').not('vehicle_class', 'is', null)
  return [...new Set((data || []).map((x) => x.vehicle_class))].sort()
}
export const normClass = (x) => (x || '').trim().replace(/\s+/g, ' ').toUpperCase() || null

// Jenis mobil di katalog yang cocok dengan kendaraan ("merek tipe" atau mereknya saja)
export function matchMake(list, vehicle) {
  const norm = (x) => (x || '').trim().replace(/\s+/g, ' ').toUpperCase()
  const brand = norm(vehicle?.brand)
  const full = norm([vehicle?.brand, vehicle?.model].filter(Boolean).join(' '))
  return [full, brand].find((x) => x && list.includes(x))
    || (brand && list.find((m) => full.startsWith(m + ' ') || m === brand)) || ''
}

// Pilih sparepart dari katalog (khusus estimasi, tidak terhubung ke stok gudang).
// section: kategori awal (kabin / boks). Katalog hanya menampilkan sparepart kategori itu.
// vehicle: kendaraan di estimasi; jika "merek tipe" (mis. HINO 500) atau mereknya cocok dengan
// jenis mobil di katalog, langsung jadi filter awal sparepart kabin.
// Sparepart boks difilter per ukuran truk (TRUK BESAR / TRUK KECIL); pilihannya sama dengan
// pilihan jenis mobil di pemilih jasa, dan sparepart boks tanpa jenis mobil tetap tampil.
// existing: baris estimasi saat ini. Sparepart yang sudah ada diberi tanda, dan saat dipilih lagi
// pengguna memilih: tambah qty baris lama (onAddQty(index)) atau tetap buat baris baru.
// history: hasil partHistoryForVehicle, untuk info "pernah dipasang di kendaraan ini".
// Pop-up tetap terbuka setelah memilih, jadi bisa menambah banyak sparepart sekaligus.
// added: jumlah baris yang sudah ditambah selama pop-up terbuka (ditampilkan di bawah).
export function PartPickerModal({ onPick, onClose, onAddQty, existing = [], history = null, added = 0, section: initial = 'kabin', vehicle = null, canAddCatalog = false }) {
  const [term, setTerm] = useState('')
  const [adding, setAdding] = useState(null) // isian awal pop-up tambah ke katalog
  const [dup, setDup] = useState(null) // { item, idx } menunggu pilihan pengguna
  const [flash, setFlash] = useState('') // nama item terakhir yang ditambahkan
  const inputRef = useRef(null)
  const [rows, setRows] = useState([])
  const [section, setSection] = useState(initial)
  const [make, setMake] = useState('')
  const [makes, setMakes] = useState([])
  const [cls, setCls] = useState(() => initialClass(vehicle, isTruckSize))
  const isBoks = section === 'boks'

  useEffect(() => {
    vehicleMakes('kabin').then((list) => {
      list = list.filter((m) => !isTruckSize(m))
      setMakes(list)
      const hit = matchMake(list, vehicle)
      if (hit) setMake(hit)
    })
  }, [vehicle?.brand, vehicle?.model])
  function pickClass(v) { setCls(v); localStorage.setItem(CLASS_KEY, v) }
  const filter = isBoks ? cls : make
  const options = isBoks ? TRUCK_SIZES : makes

  // Daftar sparepart hanya muncul setelah pengguna mengetik (tidak ada saran awal)
  useEffect(() => {
    if (!term.trim()) { setRows([]); return }
    const h = setTimeout(async () => {
      let q = supabase.from('parts').select('*').eq('is_active', true).eq('section', section)
        .or(`name.ilike.${likeTerm(term)},code.ilike.${likeTerm(term)},category.ilike.${likeTerm(term)},compatibility.ilike.${likeTerm(term)}`)
      // Jenis mobil kosong = berlaku untuk semua jenis, jadi tetap ikut tampil
      if (isBoks) { if (cls) q = q.or(`vehicle_make.eq.${JSON.stringify(cls)},vehicle_make.is.null`) }
      else if (make) q = q.or(`vehicle_make.eq.${JSON.stringify(make)},vehicle_make.is.null`)
      const { data } = await q.order('name').limit(40)
      setRows(data || [])
    }, 200)
    return () => clearTimeout(h)
  }, [term, section, make, cls])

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
      unit_price: Number(part.ref_sell_price || 0), discount_percent: 0, _code: part.code, part_no: part.code || '', section: part.section || section,
    })
  }
  const base = { item_type: 'sparepart', part_id: null, batch_id: null, service_id: null, part_no: '', unit: 'pcs', qty: 1, discount_percent: 0, unit_price: 0, section }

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
        {options.length > 0 && (
          <select value={filter} onChange={(e) => (isBoks ? pickClass(e.target.value) : setMake(e.target.value))} aria-label="Jenis mobil">
            <option value="">Semua jenis mobil</option>
            {filter && !options.includes(filter) && <option value={filter}>{filter}</option>}
            {options.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        )}
      </div>
      <div className="list mt no-num">
        {term.trim() && !rows.length && <div className="muted small pad">Tidak ada sparepart {sectionLabel(section).toLowerCase()}{filter ? ' ' + filter : ''} yang cocok di katalog.</div>}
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
        {canAddCatalog && (
          <button className="list-row" onClick={() => setAdding({ name: term.trim(), section, vehicle_make: filter })}>
            <div className="grow"><strong>+ Tambah sparepart baru ke katalog</strong><div className="muted small">Tersimpan di katalog dan langsung masuk ke estimasi ini</div></div>
          </button>
        )}
        <button className="list-row" onClick={() => choose({ ...base, description: term.trim() })}>
          <div className="grow"><strong>+ Sparepart {sectionLabel(section).toLowerCase()} lain (ketik manual)</strong><div className="muted small">{term.trim() ? `"${term.trim()}" · ` : ''}hanya untuk estimasi ini, tidak masuk katalog</div></div>
        </button>
      </div>
      {adding && <CatalogAddModal type="sparepart" initial={adding} vehicle={vehicle} onClose={() => setAdding(null)}
        onSaved={(row) => { setAdding(null); setTerm(''); pick(row) }} />}
    </Modal>
  )
}

// Pop-up tetap terbuka setelah memilih, jadi bisa menambah banyak jasa sekaligus.
export function ServicePickerModal({ onPick, onClose, existing = [], added = 0, section: initial = 'kabin', vehicle = null, canAddCatalog = false }) {
  const [term, setTerm] = useState('')
  const [adding, setAdding] = useState(null)
  const [flash, setFlash] = useState('')
  const inputRef = useRef(null)
  const [rows, setRows] = useState([])
  const [section, setSection] = useState(initial)
  const [cls, setCls] = useState(() => initialClass(vehicle))
  const [classes, setClasses] = useState([])
  useEffect(() => { serviceClasses().then(setClasses) }, [])
  function pickClass(v) { setCls(v); localStorage.setItem(CLASS_KEY, v) }
  useEffect(() => {
    const h = setTimeout(async () => {
      let q = supabase.from('services').select('*').eq('is_active', true).eq('section', section).order('name').limit(50)
      if (term.trim()) q = q.or(`name.ilike.${likeTerm(term)},category.ilike.${likeTerm(term)}`)
      // Jasa tanpa jenis mobil berlaku untuk semua jenis, jadi tetap ikut tampil
      if (cls) q = q.or(`vehicle_class.eq.${JSON.stringify(cls)},vehicle_class.is.null`)
      const { data } = await q
      setRows(data || [])
    }, 200)
    return () => clearTimeout(h)
  }, [term, section, cls])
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
      <div className="filters">
        <input ref={inputRef} className="grow" autoFocus placeholder="Cari jasa…" value={term} onChange={(e) => setTerm(e.target.value)} />
        {classes.length > 0 && (
          <select value={classes.includes(cls) ? cls : ''} onChange={(e) => pickClass(e.target.value)} aria-label="Jenis mobil">
            <option value="">Semua jenis mobil</option>
            {classes.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        )}
      </div>
      <div className="list mt no-num">
        {rows.map((s) => (
          <button key={s.id} className="list-row" onClick={() => add({ ...base, service_id: s.id, description: s.name, unit_price: Number(s.standard_price) })}>
            <div className="grow"><strong>{s.name}</strong>{inEst(s.id) && <> <span className="badge badge-nospk">Sudah ada di estimasi</span></>}<div className="muted small">{[s.vehicle_class, s.category].filter(Boolean).join(' · ')}</div></div>
            <span>{rupiah(s.standard_price)}</span>
          </button>
        ))}
        {canAddCatalog && (
          <button className="list-row" onClick={() => setAdding({ name: term.trim(), section, vehicle_class: classes.includes(cls) ? cls : '' })}>
            <div className="grow"><strong>+ Tambah jasa baru ke katalog</strong><div className="muted small">Tersimpan di daftar jasa dan langsung masuk ke estimasi ini</div></div>
          </button>
        )}
        <button className="list-row" onClick={() => add({ ...base, service_id: null, description: term.trim() || '', unit_price: 0 }, true)}>
          <div className="grow"><strong>+ Jasa {sectionLabel(section).toLowerCase()} lain (ketik manual)</strong><div className="muted small">{term.trim() ? `"${term.trim()}" · ` : ''}hanya untuk estimasi ini, tidak masuk daftar jasa</div></div>
        </button>
      </div>
      {adding && <CatalogAddModal type="jasa" initial={adding} onClose={() => setAdding(null)}
        onSaved={(s) => { setAdding(null); add({ ...base, section: s.section || section, service_id: s.id, description: s.name, unit_price: Number(s.standard_price) }, true) }} />}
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

// Jumlah baris. Jumlah akhir hasil nego (final_total) bila diisi, kalau kosong qty x harga - diskon.
export const hasFinal = (it) => it.final_total !== null && it.final_total !== undefined && it.final_total !== ''
export function lineTotal(it) {
  if (hasFinal(it)) return Math.round(Number(it.final_total))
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

// Tambah sparepart / jasa baru ke katalog langsung dari estimasi.
// type: 'sparepart' | 'jasa'. initial: isian awal (nama, nomor part, harga, kategori perbaikan, ...).
// onSaved(row, reused): row = baris katalog yang baru disimpan (parts / services).
// Jika sparepart dengan nomor part + nama yang sama (atau jasa dengan nama yang sama di kategori
// perbaikan yang sama) sudah ada, baris katalog itu yang dipakai, supaya katalog tidak dobel.
export function CatalogAddModal({ type, initial = {}, vehicle = null, onClose, onSaved }) {
  const isPart = type === 'sparepart'
  const [f, setF] = useState({
    code: initial.code || '', name: initial.name || '', section: initial.section || 'kabin',
    vehicle_make: initial.vehicle_make || '', vehicle_class: initial.vehicle_class || '', category: initial.category || '', unit: initial.unit || 'pcs',
    price: initial.price ?? '',
  })
  const [makes, setMakes] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!isPart) { serviceClasses().then(setMakes); return }
    vehicleMakes().then((list) => {
      setMakes(list)
      // Jenis mobil belum diisi: pakai jenis mobil katalog yang cocok dengan kendaraan di estimasi
      const hit = matchMake(list, vehicle)
      if (hit) setF((x) => (x.vehicle_make || x.section === 'boks' ? x : { ...x, vehicle_make: hit }))
      setF((x) => (partMakeFits(x.section, x.vehicle_make) ? x : { ...x, vehicle_make: '' }))
    })
  }, [isPart, vehicle])
  const up = (k) => (e) => setF({ ...f, [k]: e.target.value })

  async function save(e) {
    e.preventDefault()
    const name = f.name.trim()
    if (!name) return setError('Nama wajib diisi.')
    setBusy(true); setError('')
    try {
      let row, reused = false
      const exact = (x) => x.replace(/[\\%_]/g, '\\$&')
      if (isPart) {
        // Bahan tanpa nomor part memakai satuan sebagai kode (lihat 023), mis. NPN / METER / PCS
        const code = (f.code.trim() || f.unit.trim() || 'NPN').toUpperCase()
        const makeErr = partMakeError(f.section, f.vehicle_make)
        if (makeErr) throw new Error(makeErr)
        const make = f.vehicle_make.trim().toUpperCase() || null
        let pq = supabase.from('parts').select('*').eq('section', f.section).ilike('code', exact(code)).ilike('name', exact(name))
        pq = make ? pq.eq('vehicle_make', make) : pq.is('vehicle_make', null)
        const { data: same } = await pq.limit(1)
        if (same?.length) { row = same[0]; reused = true }
        else {
          const { data, error } = await supabase.from('parts').insert({
            code, name, section: f.section, vehicle_make: make,
            category: f.category.trim() || null, unit: f.unit.trim() || 'pcs',
            ref_sell_price: f.price === '' || f.price === null ? null : Number(f.price), is_active: true,
          }).select('*').single()
          if (error) throw error
          row = data
        }
      } else {
        const vclass = normClass(f.vehicle_class)
        let sq = supabase.from('services').select('*').eq('section', f.section).ilike('name', exact(name))
        sq = vclass ? sq.eq('vehicle_class', vclass) : sq.is('vehicle_class', null)
        const { data: same } = await sq.limit(1)
        if (same?.length) { row = same[0]; reused = true }
        else {
          const { data, error } = await supabase.from('services').insert({
            name, section: f.section, vehicle_class: vclass, category: f.category.trim() || null, standard_price: Number(f.price) || 0, is_active: true,
          }).select('*').single()
          if (error) throw error
          row = data
        }
      }
      onSaved(row, reused)
    } catch (err) {
      setError(/row-level security|permission/i.test(err?.message || '') ? 'Anda tidak punya akses menambah katalog.' : (err?.message || String(err)))
    }
    setBusy(false)
  }

  return (
    <Modal title={isPart ? 'Tambah sparepart ke katalog' : 'Tambah jasa ke katalog'} onClose={onClose}
      footer={<><button type="button" className="btn" onClick={onClose}>Batal</button><button className="btn btn-primary" form="catalog-add-form" disabled={busy}>{busy ? 'Menyimpan…' : 'Simpan ke katalog & pakai'}</button></>}>
      <form id="catalog-add-form" onSubmit={save}>
        <ErrorBox error={error} />
        <div className="grid-2">
          {isPart && <Field label="No. part" hint="Kosongkan untuk bahan tanpa nomor part (memakai satuan)"><input value={f.code} onChange={up('code')} autoFocus={!f.code} placeholder="53813-JAA110" /></Field>}
          <Field label={isPart ? 'Nama sparepart' : 'Nama jasa'} required><input value={f.name} onChange={up('name')} required autoFocus={!isPart || Boolean(f.code)} /></Field>
          <Field label="Kategori perbaikan" required>
            <select value={f.section} onChange={(e) => {
              const sec = e.target.value
              setF({ ...f, section: sec, ...(isPart && !partMakeFits(sec, f.vehicle_make) ? { vehicle_make: '' } : {}) })
            }}>
              {SECTIONS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
          </Field>
          {isPart && (
            <PartMakeField section={f.section} value={f.vehicle_make} onChange={(v) => setF({ ...f, vehicle_make: v })} makes={makes} listId="catalog-add-makes" />
          )}
          {!isPart && (
            <Field label="Jenis mobil" hint="Kosongkan jika berlaku untuk semua jenis mobil">
              <input list="catalog-add-classes" value={f.vehicle_class} onChange={up('vehicle_class')} placeholder="TRUK BESAR, MOBIL KECIL…" />
              <datalist id="catalog-add-classes">{makes.map((m) => <option key={m} value={m} />)}</datalist>
            </Field>
          )}
          <Field label="Kategori"><input value={f.category} onChange={up('category')} placeholder={isPart ? 'Body, Lampu, Filter…' : 'Las, Cat, Ketok…'} /></Field>
          {isPart && <Field label="Satuan"><input value={f.unit} onChange={up('unit')} placeholder="pcs, set, meter" /></Field>}
          <Field label={isPart ? 'Harga untuk estimasi (Rp)' : 'Harga standar (Rp)'}>
            <NumberInput value={f.price} onChange={(x) => setF({ ...f, price: x })} step={500} />
          </Field>
        </div>
      </form>
    </Modal>
  )
}
