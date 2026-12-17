import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { useEffect, useState } from 'react'
import {
  SquareKanban, ClipboardList, Calculator, ReceiptText, Wrench, ChartColumn, Users, Car, BookOpen,
  Warehouse, ShoppingCart, Truck, ListChecks, FileCog, Settings, Menu, LogOut, Wallet,
} from 'lucide-react'
import { useAuth } from '../lib/auth'
import { can, ROLE_LABEL } from '../lib/roles'

// Menu dikelompokkan supaya mudah dipindai; urutan dan hak akses tetap sama.
const MENU = [
  { group: 'Bengkel', items: [
    { to: '/', label: 'Papan Antrian', icon: SquareKanban, end: true },
    { to: '/work-order', label: 'Work Order', icon: ClipboardList },
    { to: '/estimasi', label: 'Estimasi', icon: Calculator, perm: 'viewEstimates' },
  ] },
  { group: 'Keuangan', items: [
    { to: '/invoice', label: 'Invoice', icon: ReceiptText, perm: 'viewInvoices' },
    { to: '/input-jasa', label: 'Input Jasa', icon: Wrench, perm: 'viewJasaOmzet' },
    { to: '/biaya-operasional', label: 'Biaya Operasional', icon: Wallet, perm: 'editExpenses' },
    { to: '/laporan', label: 'Laporan', icon: ChartColumn, perm: 'viewReports' },
  ] },
  { group: 'Data & gudang', items: [
    { to: '/pelanggan', label: 'Pelanggan', icon: Users, perm: 'viewCustomers' },
    { to: '/kendaraan', label: 'Kendaraan', icon: Car },
    { to: '/sparepart', label: 'Katalog Sparepart', icon: BookOpen },
    { to: '/stok', label: 'Gudang', icon: Warehouse, perm: 'viewStock' },
    { to: '/pembelian', label: 'Pembelian & Hutang', icon: ShoppingCart, perm: 'viewPurchases' },
    // Supplier biasanya dibuka dari Pembelian; menu sendiri untuk peran yang tidak bisa membuka Pembelian (Admin).
    { to: '/supplier', label: 'Supplier', icon: Truck, perm: 'viewSuppliers', unless: 'viewPurchases' },
    { to: '/jasa', label: 'Daftar Jasa', icon: ListChecks, perm: 'viewServices' },
  ] },
  { group: 'Pengaturan', items: [
    { to: '/pengaturan-invoice', label: 'Pengaturan Invoice', icon: FileCog, perm: 'invoiceSettings' },
    { to: '/pengaturan', label: 'Pengaturan', icon: Settings, perm: 'settings' },
  ] },
]

const initials = (name) => (name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase()

export default function Layout() {
  const { profile, role, branch, signOut } = useAuth()
  const [open, setOpen] = useState(false)
  const online = useOnline()
  const loc = useLocation()
  useEffect(() => setOpen(false), [loc.pathname])

  const allowed = (m) => (!m.perm || can(role, m.perm)) && !(m.unless && can(role, m.unless))
  const groups = MENU.map((g) => ({ ...g, items: g.items.filter(allowed) })).filter((g) => g.items.length)

  return (
    <div className={'shell' + (open ? ' nav-open' : '')}>
      <header className="topbar">
        <button className="btn-icon menu-btn" onClick={() => setOpen(!open)} aria-label="Menu" aria-expanded={open}><Menu size={22} strokeWidth={1.75} /></button>
        <div className="brand-sm"><img src="/icon.svg" alt="" width="26" height="26" />Sistem Bengkel</div>
      </header>
      <aside className="sidebar">
        <div className="brand">
          <img src="/icon.svg" alt="" width="34" height="34" />
          <div>
            <strong>Sistem Bengkel</strong>
            <small>{branch?.name || '–'}</small>
          </div>
        </div>
        <nav>
          {groups.map((g) => (
            <div key={g.group} className="nav-group">
              <div className="nav-label">{g.group}</div>
              {g.items.map((m) => (
                <NavLink key={m.to} to={m.to} end={m.end} className={({ isActive }) => 'nav-item' + (isActive ? ' active' : '')}>
                  <span className="nav-icon" aria-hidden><m.icon size={18} strokeWidth={1.6} /></span>{m.label}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-foot">
          <span className="avatar" aria-hidden>{initials(profile?.full_name)}</span>
          <div className="who">
            <strong>{profile?.full_name}</strong>
            <small>{ROLE_LABEL[role]}</small>
          </div>
          <button className="btn-icon" onClick={signOut} aria-label="Keluar" title="Keluar"><LogOut size={18} strokeWidth={1.6} /></button>
        </div>
      </aside>
      <div className="scrim" onClick={() => setOpen(false)} />
      <main className="content">
        {!online && <div className="offline-bar">Sedang offline. Data yang tampil adalah data terakhir dan belum bisa disimpan.</div>}
        <Outlet />
      </main>
    </div>
  )
}

function useOnline() {
  const [online, setOnline] = useState(navigator.onLine)
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])
  return online
}
