export const ROLE_LABEL = {
  developer: 'Developer',
  pemilik: 'Pemilik',
  kepala_bengkel: 'Kepala Bengkel',
  admin: 'Admin',
  finance: 'Finance',
  gudang: 'Gudang',
}

const DEV = 'developer', P = 'pemilik', KB = 'kepala_bengkel', AD = 'admin', FI = 'finance', GU = 'gudang'

// Sesuai matriks hak akses di PRD bagian 4. Aturan yang sama juga dijaga di database (RLS).
// Developer punya semua akses Pemilik, ditambah satu-satunya yang boleh mengelola akun pengguna.
const RULES = {
  viewCustomers:  [P, KB, AD, FI],
  editCustomers:  [P, KB, AD],
  viewEstimates:  [P, KB, AD, FI, GU],
  viewSellPrice:  [P, KB, AD, FI],   // semua harga jual: estimasi, work order, batch, pembelian, barang masuk/keluar (Gudang tidak)
  editEstimates:  [P, KB],
  editSpk:        [P, KB, AD],
  applyEstimate:  [P, KB],           // masukkan estimasi ke work order & pengerjaan tambahan
  viewWorkOrders: [P, KB, AD, FI, GU],
  createWorkOrders: [P, KB],         // kendaraan masuk
  editWorkOrders: [P, KB, AD],       // status, catatan, batalkan work order
  editParts:      [P, KB],
  viewServices:   [P, KB, AD, FI],
  editServices:   [P, KB, FI],
  viewBuyPrice:   [P, KB, FI, GU],
  editBuyPrice:   [P, KB, FI, GU],   // Gudang mengisi harga beli, tidak pernah harga jual
  viewStock:      [P, KB, AD, FI, GU],
  moveStock:      [P, KB, FI, GU],   // input & ubah barang masuk (termasuk barang baru) dan barang keluar
  cancelStockOut: [P, KB],           // batalkan / hapus barang keluar
  removeEntries:  [P, KB, FI],       // batalkan pembelian, hapus baris & foto nota tersimpan, nonaktifkan barang / supplier (Gudang tidak)
  editStock:      [P, GU],           // ubah data barang
  editSellPrice:  [P],               // ubah harga jual batch
  viewSuppliers:  [P, KB, AD, FI, GU],
  editSuppliers:  [P, KB, FI, GU],
  viewPurchases:  [P, KB, FI, GU],
  editPurchases:  [P, FI, GU],
  deletePurchases: [DEV],            // hapus nota pembelian permanen, termasuk yang barangnya sudah keluar ke nopol
  payPurchases:   [P, FI],
  viewPurchasePayments: [P, KB, FI],
  invoiceSettings: [P, KB, FI],      // menu Pengaturan Invoice
  editLetterhead: [P, KB],           // nomor & syarat, kolom tambahan invoice
  editKop:        [DEV],             // tambah / ubah kop surat & logo (hanya Developer)
  bankAccounts:   [P, KB, FI],       // rekening bank & penandatangan
  viewInvoices:   [P, KB, AD, FI],
  editInvoices:   [P, KB, FI],
  payInvoices:    [P, FI],
  viewInvoicePayments: [P, KB, FI],
  viewReports:    [P, KB, FI],
  viewJasaOmzet:  [P, KB, FI],   // biaya jasa per nopol (modal di laporan laba)
  editJasaOmzet:  [P, KB, FI],
  editExpenses:   [P, AD, FI],       // menu Biaya Operasional: catat / ubah / hapus biaya & biaya rutin
  viewNetProfit:  [P],               // laporan laba bersih (omzet - modal - biaya operasional): Pemilik & Developer
  settings:       [DEV],             // halaman Pengaturan (cabang, PPN cabang, akun pengguna): hanya Developer
  deleteData:     [P],               // hapus pelanggan, kendaraan, sparepart, jasa, supplier, barang gudang
  forceDelete:    [DEV],             // hapus paksa kendaraan / pelanggan beserta transaksinya (data uji coba)
  manageUsers:    [DEV],
}

export function can(role, action) {
  const allowed = RULES[action]
  if (!role || !allowed) return false
  return allowed.includes(role) || (role === DEV && allowed.includes(P))
}

export const WO_STATUS = {
  antri: 'Antri',
  dikerjakan: 'Dikerjakan',
  menunggu_sparepart: 'Menunggu Sparepart',
  selesai: 'Selesai',
  diambil: 'Diambil',
  batal: 'Batal',
}
export const WO_ACTIVE = ['antri', 'dikerjakan', 'menunggu_sparepart', 'selesai']
export const NEEDS_SPK = ['dikerjakan', 'menunggu_sparepart', 'selesai', 'diambil']

// Tahapan di dalam status Dikerjakan (body repair). Tahap ke-7 "Selesai/Siap Diambil" = status Selesai.
export const WO_STAGE = {
  bongkar: 'Bongkar',
  ketok_las: 'Ketok dan Las',
  dempul: 'Pendempulan',
  cat: 'Pengecatan',
  poles_pasang: 'Poles & Pasang',
  finishing: 'Finishing',
}
export const WO_STAGES = Object.keys(WO_STAGE)
// Tahap ditampilkan selama kendaraan Dikerjakan atau Menunggu Sparepart (berhenti di tahap itu)
export const SHOWS_STAGE = ['dikerjakan', 'menunggu_sparepart']

// 'disetujui' sekarang berarti estimasi sudah dimasukkan ke work order (tanpa menunggu persetujuan pelanggan).
export const EST_STATUS = { draf: 'Draf', dikirim: 'Dikirim', disetujui: 'Masuk WO', ditolak: 'Ditolak' }

export const CUSTOMER_TYPE = { perorangan: 'Perorangan', perusahaan: 'Perusahaan', asuransi: 'Asuransi' }
