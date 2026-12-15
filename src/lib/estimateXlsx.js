// Excel estimasi dengan format yang sama seperti file estimasi bengkel (ESTIMASI B xxxx.xlsx):
// kop + logo, tujuan surat, data kendaraan, rincian I part kabin, II part boks, III jasa kabin, IV jasa boks,
// subtotal per bagian, note, subtotal semua, PPN, grand total, dan tanda tangan.
// Jumlah tiap baris dan subtotal memakai rumus Excel, jadi tetap terhitung ulang kalau angkanya diubah di Excel.
// ExcelJS dimuat hanya saat tombol ditekan supaya aplikasi tetap ringan.

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI']
const DASH = '-'.repeat(143)
const FONT = { name: 'Verdana', size: 10 }
const NUM = '_-* #,##0_-;\\-* #,##0_-;_-* "-"_-;_-@_-'
const TOT = '_(* #,##0_);_(* \\(#,##0\\);_(* "-"??_);_(@_)'
const tglPanjang = (d) => (d ? new Date(String(d).slice(0, 10) + 'T00:00:00').toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }) : '')

// Ambil gambar (logo) sebagai base64; kalau gagal (CORS / offline) Excel tetap dibuat tanpa logo.
async function loadImage(url) {
  if (!url) return null
  try {
    const res = await fetch(url)
    if (!res.ok) return null
    const blob = await res.blob()
    const ext = /png/i.test(blob.type) ? 'png' : /jpe?g/i.test(blob.type) ? 'jpeg' : /gif/i.test(blob.type) ? 'gif' : null
    if (!ext) return null
    const base64 = await new Promise((ok, fail) => {
      const r = new FileReader()
      r.onload = () => ok(String(r.result).split(',')[1])
      r.onerror = fail
      r.readAsDataURL(blob)
    })
    // ukuran asli gambar, supaya logo tidak gepeng
    const size = await new Promise((ok) => {
      const img = new Image()
      img.onload = () => ok({ w: img.naturalWidth, h: img.naturalHeight })
      img.onerror = () => ok(null)
      img.src = 'data:' + blob.type + ';base64,' + base64
    })
    return { base64, extension: ext, size }
  } catch {
    return null
  }
}

// d: estimasi lengkap (fetchEstimate), groups: hasil estimateGroups (hanya yang berisi), kop: kop surat terpilih,
// signer: penandatangan (opsional), fileName tanpa .xlsx
export async function downloadEstimateTemplate({ d, groups, kop, signer, fileName }) {
  const { default: ExcelJS } = await import('exceljs')
  const wb = new ExcelJS.Workbook()
  const v = d.vehicle || {}
  const company = kop.company_name || d.branch?.name || ''
  const ws = wb.addWorksheet('1', {
    views: [{ showGridLines: false }],
    pageSetup: {
      paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0,
      margins: { left: 0.12, right: 0.12, top: 0.16, bottom: 0.16, header: 0.3, footer: 0.3 },
    },
    properties: { defaultRowHeight: 12.75 },
  })
  ws.columns = [5.78, 4.55, 16.89, 1.44, 36.78, 17.66, 2.89, 20.89, 6.11, 17.33].map((width) => ({ width, style: { font: FONT } }))

  let r = 0
  const at = (ref, value, style = {}) => {
    const c = ws.getCell(ref)
    c.value = value
    c.font = { ...FONT, ...(style.font || {}) }
    if (style.align) c.alignment = style.align
    if (style.numFmt) c.numFmt = style.numFmt
    return c
  }
  const merge = (range) => ws.mergeCells(range)
  const left = { horizontal: 'left', vertical: 'middle' }
  const center = { horizontal: 'center', vertical: 'middle' }

  // ---- Kop ----
  merge('D1:J2'); at('D1', company.toUpperCase(), { font: { name: 'Amasis MT Pro Black', size: 20, bold: true }, align: center })
  const addr = kop.address ? 'Alamat : ' + kop.address + (kop.postal_code ? ' ' + kop.postal_code : '') : ''
  ;[[3, addr], [4, kop.email ? 'Email : ' + kop.email : ''], [5, kop.phone ? 'No. HP : ' + kop.phone : '']].forEach(([row, text]) => {
    merge(`D${row}:J${row}`); at('D' + row, text, { font: { name: 'Calibri', size: 10, bold: true }, align: center })
  })
  for (let i = 1; i <= 5; i++) ws.getRow(i).height = 15
  at('A6', DASH, { align: { vertical: 'middle' } }); ws.getRow(6).height = 15

  const logo = await loadImage(kop.logo_url)
  if (logo) {
    const id = wb.addImage({ base64: logo.base64, extension: logo.extension })
    // area logo seperti file asli: kolom A–C, baris 1–5 (± 192 x 129 px)
    const maxW = 192, maxH = 95
    const ratio = logo.size ? Math.min(maxW / logo.size.w, maxH / logo.size.h) : 1
    const w = logo.size ? Math.round(logo.size.w * ratio) : maxW
    const h = logo.size ? Math.round(logo.size.h * ratio) : maxH
    ws.addImage(id, { tl: { col: 0.35, row: 0.15 }, ext: { width: w, height: h }, editAs: 'oneCell' })
  }

  // ---- Tujuan surat ----
  merge('A7:E7'); at('A7', (kop.city ? kop.city + ', ' : '') + tglPanjang(d.estimate_date), { align: left }); ws.getRow(7).height = 15.6
  merge('A8:E8'); at('A8', 'Kepada Yth.', { align: left })
  merge('A9:E9'); at('A9', d.insurer?.name || d.customer?.name || '', { align: left })
  merge('G8:H8'); at('G8', 'Nomor', { align: left }); merge('I8:J8'); at('I8', ': ' + d.number + (d.revision > 0 ? ` (Revisi ${d.revision})` : ''), { align: left })
  merge('G9:H9'); at('G9', 'Perihal', { align: left }); merge('I9:J9'); at('I9', ': ESTIMASI PERBAIKAN', { align: left })
  merge('G10:H10'); at('G10', 'Lampiran', { align: left }); at('I10', ':  - - - ', { align: left })
  ws.getRow(9).height = 14.4; ws.getRow(10).height = 14.4

  // ---- Data kendaraan ----
  merge('A12:E12'); at('A12', 'UNTUK KENDARAAN :', { font: { bold: true }, align: { vertical: 'middle' } })
  const owner = d.insured_name || d.customer?.name
  const vehicleRows = [
    ['NOPOL / Nama Pemilik', [v.plate_number, owner].filter(Boolean).join(' / ')],
    ['No.Rangka / No.Mesin', [v.chassis_number, v.engine_number].filter(Boolean).join(' / ')],
    ['Merk & Type Kendaraan', [v.brand, v.model].filter(Boolean).join(' / ')],
    ['No. Polis / Surveyor', ''],
    ['OR/DP(Pribadi)', ''],
    ['NO SPK/REG/REF/LKS', d.work_order?.spk_number || ''],
    ['Nomor LK', ''],
  ]
  vehicleRows.forEach(([k, val], i) => {
    const row = 13 + i
    merge(`A${row}:C${row}`); at('A' + row, k, { align: left })
    at('D' + row, ':', { align: left })
    merge(`E${row}:H${row}`); at('E' + row, val, { align: left })
  })
  merge('A21:J21'); at('A21', 'Bersama surat ini kami kirimkan perincian biaya perbaikan kendaraan sebagai berikut :', { align: left })

  // ---- Rincian per bagian ----
  r = 22
  const subtotalRefs = []
  groups.forEach((g, gi) => {
    const no = ROMAN[gi]
    r += 1
    merge(`A${r}:J${r}`); at('A' + r, g.title + ' :', { font: { bold: true }, align: { vertical: 'middle' } })
    const first = r + 1
    g.items.forEach((it, n) => {
      r += 1
      const disc = Number(it.discount_percent) || 0
      const qty = Number(it.qty), price = Number(it.unit_price)
      at('A' + r, `${no}.${n + 1}`, { align: { vertical: 'middle' } })
      at('B' + r, qty, { align: center })
      merge(`C${r}:E${r}`); at('C' + r, it.description, { align: { horizontal: 'left', vertical: 'top', wrapText: true } })
      at('F' + r, it.item_type === 'sparepart' ? (it.part_no || it.part?.code || it.unit || '') : '', { align: { horizontal: 'left', vertical: 'top', wrapText: true } })
      at('H' + r, price, { numFmt: NUM, align: { horizontal: 'right', vertical: 'top' } })
      at('I' + r, disc ? disc / 100 : null, { numFmt: '0%', align: { horizontal: 'right', vertical: 'top' } })
      // dibulatkan seperti di aplikasi supaya grand total sama persis
      // Jumlah akhir hasil nego ditulis sebagai angka, bukan rumus harga x qty - diskon
      const nego = it.final_total !== null && it.final_total !== undefined
      at('J' + r, nego ? Number(it.line_total) : { formula: `ROUND((H${r}-(H${r}*I${r}))*B${r},0)`, result: Number(it.line_total) }, { numFmt: NUM, align: { horizontal: 'right', vertical: 'top' } })
    })
    const last = r
    r += 2
    at('A' + r, DASH, { align: { vertical: 'middle' } })
    r += 1
    const sub = g.items.reduce((s, i) => s + Number(i.line_total), 0)
    merge(`A${r}:H${r}`); at('A' + r, (no === 'III' || no === 'IV' ? 'SUB TOTAL ' : 'SUBTOTAL ') + no, { font: { bold: true }, numFmt: TOT, align: { horizontal: 'right', vertical: 'middle' } })
    at('J' + r, { formula: `SUM(J${first}:J${last})`, result: sub }, { font: { bold: true }, numFmt: TOT, align: { vertical: 'middle' } })
    subtotalRefs.push('J' + r)
    r += 1
  })
  if (!groups.length) { r += 1; at('A' + r, 'Belum ada rincian.') ; r += 1 }

  // ---- Note & total (langsung di bawah subtotal terakhir, seperti file asli) ----
  const noteTop = r
  const subtotal = Number(d.subtotal)
  const diskon = Number(d.discount_total) || 0
  let notes = 'Note : Estimasi ini hanya mencakup kerusakan fisik luar yang terlihat secara visual, Untuk sparepart bagian dalam atau sparepart yang sulit terlihat diperlukan proses pembongkaran terlebih dahulu.'
  let noteRows = 3 // teks note bawaan pas di 3 baris (kolom A–F)
  for (const [label, text] of [['Keluhan', d.complaint], ['Catatan', d.notes]]) {
    if (!text) continue
    notes += `\n${label}: ${text}`
    noteRows += String(text).split('\n').reduce((n, line) => n + Math.max(1, Math.ceil((line.length + label.length + 2) / 80)), 0)
  }
  const totalRows = [
    ['SUBTOTAL ' + groups.map((_, i) => ROMAN[i]).join(', '), subtotalRefs.length ? { formula: `SUM(${subtotalRefs.join(',')})`, result: subtotal } : 0, false],
  ]
  if (diskon > 0) totalRows.push(['DISKON', -diskon, false])
  totalRows.push(['PPN', null, false])
  const firstTot = r
  totalRows.forEach(([label, value, bold]) => {
    merge(`G${r}:H${r}`); at('G' + r, label, { font: { bold }, numFmt: TOT, align: left })
    merge(`I${r}:J${r}`); at('I' + r, value, { font: { bold }, numFmt: TOT, align: center })
    r += 1
  })
  const sumRefs = totalRows.map((_, i) => 'I' + (firstTot + i)).join(',')
  merge(`G${r}:H${r}`); at('G' + r, 'GRAND TOTAL', { font: { bold: true }, numFmt: TOT, align: left })
  merge(`I${r}:J${r}`); at('I' + r, { formula: `SUM(${sumRefs})`, result: Number(d.total) }, { font: { bold: true }, numFmt: TOT, align: center })
  const noteBottom = Math.max(r, noteTop + noteRows - 1)
  merge(`A${noteTop}:F${noteBottom}`)
  at('A' + noteTop, notes, { font: { bold: true }, numFmt: TOT, align: { horizontal: 'left', vertical: 'top', wrapText: true } })
  ws.getRow(noteTop).height = 15
  r = noteBottom + 1

  // ---- Tanda tangan ----
  merge(`A${r}:E${r}`); at('A' + r, company, { align: center })
  r += 7
  merge(`A${r}:E${r}`); at('A' + r, '(' + (signer ? signer.name.toUpperCase() : '...........................') + ')', { align: center })
  if (signer?.title) { r += 1; merge(`A${r}:E${r}`); at('A' + r, signer.title, { align: center }) }

  ws.pageSetup.printArea = `A1:J${r}`

  const buf = await wb.xlsx.writeBuffer()
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
  a.download = fileName.replace(/[\\/:*?"<>|]/g, '-') + '.xlsx'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}
