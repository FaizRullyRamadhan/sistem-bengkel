import { Link } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { can } from '../lib/roles'

// Nomor nota pembelian asal barang gudang. Bisa diklik ke detail nota oleh peran yang boleh melihat pembelian.
export function NotaLink({ purchaseId, no }) {
  const { role } = useAuth()
  if (!purchaseId) return <span className="muted small">belum ada nota</span>
  return can(role, 'viewPurchases') ? <Link to={'/pembelian/' + purchaseId}>{no}</Link> : no
}

// Kolom nota dari database baru ada setelah SQL 055 dijalankan
export const hasNota = (rows) => rows.some((r) => r.purchase_id !== undefined)
