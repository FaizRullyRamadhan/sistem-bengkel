import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { useEffect, useState } from 'react'
import { useAuth } from '../lib/auth'
import { can, ROLE_LABEL } from '../lib/roles'

const MENU = [
  { to: '/', label: 'Papan Antrian', icon: '▦', end: true },
  { to: '/work-order', label: 'Work Order', icon: '☰' },
  { to: '/estimasi', label: 'Estimasi', icon: '✎', perm: 'viewEstimates' },
  { to: '/invoice', label: 'Invoice', icon: '◫', perm: 'viewInvoices' },
  { to: '/input-jasa', label: 'Input Jasa', icon: '✚', perm: 'viewJasaOmzet' },
  { to: '/laporan', label: 'Laporan', icon: '▥', perm: 'viewReports' },
  { to: '/pelanggan', label: 'Pelanggan', icon: '☺', perm: 'viewCustomers' },
  { to: '/kendaraan', label: 'Kendaraan', icon: '⛟' },
  { to: '/sparepart', label: 'Katalog Sparepart', icon: '⚙' },
  { to: '/stok', label: 'Gudang', icon: '▤', perm: 'viewStock' },
  { to: '/pembelian', label: 'Pembelian & Hutang', icon: '⇩', perm: 'viewPurchases' },
  // Supplier biasanya dibuka dari Pembelian; menu sendiri untuk peran yang tidak bisa membuka Pembelian (Admin).
  { to: '/supplier', label: 'Supplier', icon: '⌂', perm: 'viewSuppliers', unless: 'viewPurchases' },
  { to: '/jasa', label: 'Daftar Jasa', icon: '✦', perm: 'viewServices' },
  { to: '/mekanik', label: 'Mekanik', icon: '✋', perm: 'editMechanics' },
  { to: '/pengaturan-invoice', label: 'Pengaturan Invoice', icon: '▭', perm: 'invoiceSettings' },
  { to: '/pengaturan', label: 'Pengaturan', icon: '⚑', perm: 'settings' },
]

export default function Layout() {
  const { profile, role, branch, signOut } = useAuth()
  const [open, setOpen] = useState(false)
  const online = useOnline()
  const loc = useLocation()
  useEffect(() => setOpen(false), [loc.pathname])

  const items = MENU.filter((m) => (!m.perm || can(role, m.perm)) && !(m.unless && can(role, m.unless)))

  return (
    <div className={'shell' + (open ? ' nav-open' : '')}>
      <header className="topbar">
        <button className="btn-icon menu-btn" onClick={() => setOpen(!open)} aria-label="Menu">☰</button>
        <div className="brand-sm">Sistem Bengkel</div>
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
          {items.map((m) => (
            <NavLink key={m.to} to={m.to} end={m.end} className={({ isActive }) => 'nav-item' + (isActive ? ' active' : '')}>
              <span className="nav-icon" aria-hidden>{m.icon}</span>{m.label}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="who">
            <strong>{profile?.full_name}</strong>
            <small>{ROLE_LABEL[role]}</small>
          </div>
          <button className="btn btn-ghost-dark btn-sm" onClick={signOut}>Keluar</button>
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
