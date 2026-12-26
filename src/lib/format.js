const rupiahFmt = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 })
const numFmt = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 })

export const rupiah = (n) => rupiahFmt.format(Number(n || 0))
export const num = (n) => numFmt.format(Number(n || 0))

export function tanggal(d) {
  if (!d) return '–'
  return new Date(d).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })
}
export function tanggalJam(d) {
  if (!d) return '–'
  return new Date(d).toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}
// Tanggal & jam singkat untuk kartu: tahun hanya ditulis bila bukan tahun ini
export function tanggalJamSingkat(d) {
  if (!d) return '–'
  const x = new Date(d)
  const opt = { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }
  if (x.getFullYear() !== new Date().getFullYear()) opt.year = 'numeric'
  return x.toLocaleString('id-ID', opt)
}
// Selisih hari kalender (jam lokal): masuk kemarin jam 16.00 = 1 hari, bukan "hari ini".
export function hariSejak(d) {
  if (!d) return 0
  const a = new Date(d); a.setHours(0, 0, 0, 0)
  const b = new Date(); b.setHours(0, 0, 0, 0)
  return Math.max(Math.round((b - a) / 86400000), 0)
}
export function today() {
  const d = new Date()
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset())
  return d.toISOString().slice(0, 10)
}
// Escape karakter khusus untuk filter ilike PostgREST
export function likeTerm(s) {
  return '%' + String(s).trim().replace(/[%_,()*]/g, ' ') + '%'
}
// Nilai untuk <input type="datetime-local"> (jam lokal HP/PC) dan sebaliknya
export function toLocalInput(d) {
  if (!d) return ''
  const x = new Date(d)
  x.setMinutes(x.getMinutes() - x.getTimezoneOffset())
  return x.toISOString().slice(0, 16)
}
export function fromLocalInput(s) {
  return s ? new Date(s).toISOString() : null
}
// Kategori perbaikan (katalog sparepart, daftar jasa, baris estimasi)
export const SECTIONS = [['kabin', 'Kabin'], ['boks', 'Boks']]
// Sparepart kabin memakai jenis mobil (merek, mis. HINO 500), sparepart boks memakai ukuran truk.
export const TRUCK_SIZES = ['TRUK BESAR', 'TRUK KECIL']
export const isTruckSize = (x) => TRUCK_SIZES.includes((x || '').trim().replace(/\s+/g, ' ').toUpperCase())
// Ukuran truk ditebak dari merek/tipe kendaraan: HINO DUTRO = TRUK KECIL, HINO 500 = TRUK BESAR. Kosong jika tidak bisa ditebak.
export function guessTruckSize(v) {
  const name = [v?.brand, v?.model].filter(Boolean).join(' ').toUpperCase()
  if (/DUTRO/.test(name)) return 'TRUK KECIL'
  if (/(^|[^0-9])500([^0-9]|$)/.test(name)) return 'TRUK BESAR'
  return ''
}
// Ukuran truk kendaraan: dari data kendaraan, kalau kosong ditebak dari merek/tipe.
export const vehicleTruckSize = (v) => (isTruckSize(v?.truck_size) ? v.truck_size : guessTruckSize(v))
export const sectionLabel = (s) => (s === 'boks' ? 'Boks' : 'Kabin')
// Harga jual ikut harga beli yang sedang diketik, selama harga jual masih kosong
// atau masih sama dengan harga beli sebelumnya. Harga jual yang sudah diisi berbeda tidak ditimpa.
// Rp 0 dianggap belum diisi. sellAuto = harga jual terisi otomatis (mis. dari batch lain saat harga
// belinya masih kosong) dan belum diubah pengguna, jadi tetap ikut harga beli.
const blankPrice = (v) => v === '' || v === null || v === undefined || Number(v) === 0
export const sellFollowsBuy = (prevBuy, sell, nextBuy, sellAuto = false) =>
  sellAuto || blankPrice(sell) || (!blankPrice(prevBuy) && Number(sell) === Number(prevBuy)) ? nextBuy : sell
// Harga jual belum berpasangan dengan harga beli (harga beli kosong / Rp 0)
export const sellIsAuto = (buy) => blankPrice(buy)
