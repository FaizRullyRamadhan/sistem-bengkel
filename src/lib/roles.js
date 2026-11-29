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
  editEstimates:  [P, KB, AD],
  editSpk:        [P, KB, AD],
  applyEstimate:  [P, KB, AD],
  viewWorkOrders: [P, KB, AD, FI, GU],
  editWorkOrders: [P, KB],
  viewParts:      [P, KB, AD, FI, GU],
  editParts:      [P, GU],
  viewServices:   [P, KB, AD, FI],
  editServices:   [P, FI],
  viewBuyPrice:   [P, KB, FI, GU],
  viewStock:      [P, KB, FI, GU],
  editStock:      [P, GU],
  viewSuppliers:  [P, KB, FI, GU],
  editSuppliers:  [P, FI, GU],
  viewPurchases:  [P, KB, FI, GU],
  editPurchases:  [P, FI, GU],
  payPurchases:   [P, FI],
  viewPurchasePayments: [P, KB, FI],
  bankAccounts:   [P, FI],
  viewInvoices:   [P, KB, AD, FI],
  editInvoices:   [P, KB, FI],
  payInvoices:    [P, FI],
  viewInvoicePayments: [P, KB, FI],
  viewReports:    [P, KB, FI],
  viewJasaOmzet:  [P, KB, FI],   // jasa per nopol yang dihitung ke omzet (bukan dari estimasi)
  editJasaOmzet:  [P, KB, FI],
  editMechanics:  [P, KB],
  settings:       [P],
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

// 'disetujui' sekarang berarti estimasi sudah dimasukkan ke work order (tanpa menunggu persetujuan pelanggan).
export const EST_STATUS = { draf: 'Draf', dikirim: 'Dikirim', disetujui: 'Masuk WO', ditolak: 'Ditolak' }

export const CUSTOMER_TYPE = { perorangan: 'Perorangan', perusahaan: 'Perusahaan', asuransi: 'Asuransi' }
