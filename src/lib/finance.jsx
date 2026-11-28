import { today } from './format'

export const PAY_STATUS = { belum_bayar: 'Belum Bayar', sebagian: 'Sebagian', lunas: 'Lunas', terlambat: 'Terlambat' }
export const PAY_METHOD = { tunai: 'Tunai', transfer: 'Transfer' }

// Status bayar yang ditampilkan: "Terlambat" jika lewat jatuh tempo dan belum lunas.
export function payState(doc) {
  if (doc.is_cancelled || doc.status === 'batal') return 'batal'
  if (doc.pay_status !== 'lunas' && doc.due_date && doc.due_date < today()) return 'terlambat'
  return doc.pay_status
}

export function PayBadge({ doc }) {
  const s = payState(doc)
  if (s === 'batal') return <span className="badge badge-st-batal">Batal</span>
  return <span className={'badge badge-pay-' + s}>{PAY_STATUS[s]}</span>
}

// Selisih hari dari hari ini ke tanggal (positif = masih ke depan).
export function daysUntil(date) {
  if (!date) return null
  return Math.round((new Date(date + 'T00:00:00') - new Date(today() + 'T00:00:00')) / 86400000)
}

export function bankLabel(b) {
  if (!b) return ''
  return `${b.bank_name} ${b.account_number} a.n. ${b.account_name}`
}
