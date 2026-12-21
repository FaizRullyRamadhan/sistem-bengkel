import { Navigate, Route, Routes, useParams } from 'react-router-dom'
import { isConfigured } from './lib/supabase'
import { AuthProvider, useAuth } from './lib/auth'
import { can } from './lib/roles'
import { ToastProvider, DialogHost, Loading } from './components/ui'
import { DropdownHost } from './components/Dropdown'
import Layout from './components/Layout'
import Login from './pages/Login'
import NoAccess from './pages/NoAccess'
import Board from './pages/Board'
import WorkOrders from './pages/WorkOrders'
import WorkOrderNew from './pages/WorkOrderNew'
import WorkOrderDetail from './pages/WorkOrderDetail'
import Customers from './pages/Customers'
import CustomerDetail from './pages/CustomerDetail'
import Vehicles from './pages/Vehicles'
import VehicleDetail from './pages/VehicleDetail'
import Parts from './pages/Parts'
import Services from './pages/Services'
import Estimates from './pages/Estimates'
import EstimateEditor from './pages/EstimateEditor'
import Settings from './pages/Settings'
import Stock from './pages/Stock'
import StockCard from './pages/StockCard'
import StockOutHistory from './pages/StockOutHistory'
import Suppliers from './pages/Suppliers'
import Purchases from './pages/Purchases'
import PurchaseNew from './pages/PurchaseNew'
import PurchaseDetail from './pages/PurchaseDetail'
import InvoiceSettings from './pages/InvoiceSettings'
import Invoices from './pages/Invoices'
import InvoiceEdit from './pages/InvoiceEdit'
import Reports, { PlateRevenue } from './pages/Reports'
import JasaOmzet from './pages/JasaOmzet'
import Expenses from './pages/Expenses'

export default function App() {
  if (!isConfigured) return <NotConfigured />
  return (
    <AuthProvider>
      <ToastProvider>
        <Gate />
        <DialogHost />
        <DropdownHost />
      </ToastProvider>
    </AuthProvider>
  )
}

function Gate() {
  const { session, loading, role, branch } = useAuth()
  if (session === undefined || (session && loading)) return <Loading />
  if (!session) return <Login />
  if (!role || !branch) return <NoAccess noBranch={Boolean(role)} />
  const guard = (perm, el) => (can(role, perm) ? el : <Navigate to="/" replace />)
  return (
    <Routes>
      {/* Alamat cetak lama: cetak sekarang lewat pratinjau pop-up di halaman dokumennya */}
      <Route path="/estimasi/:id/cetak" element={<ToDoc base="estimasi" />} />
      <Route path="/invoice/:id/cetak" element={<ToDoc base="invoice" />} />
      <Route element={<Layout />}>
        <Route index element={<Board />} />
        <Route path="work-order" element={<WorkOrders />} />
        <Route path="work-order/baru" element={guard('createWorkOrders', <WorkOrderNew />)} />
        <Route path="work-order/:id" element={<WorkOrderDetail />} />
        <Route path="estimasi" element={guard('viewEstimates', <Estimates />)} />
        <Route path="estimasi/baru" element={guard('editEstimates', <EstimateEditor />)} />
        <Route path="estimasi/:id" element={guard('viewEstimates', <EstimateEditor />)} />
        <Route path="pelanggan" element={guard('viewCustomers', <Customers />)} />
        <Route path="pelanggan/:id" element={guard('viewCustomers', <CustomerDetail />)} />
        <Route path="kendaraan" element={<Vehicles />} />
        <Route path="kendaraan/:id" element={<VehicleDetail />} />
        <Route path="sparepart" element={<Parts />} />
        <Route path="stok" element={guard('viewStock', <Stock />)} />
        <Route path="stok/keluar" element={guard('viewStock', <StockOutHistory />)} />
        <Route path="stok/:id" element={guard('viewStock', <StockCard />)} />
        <Route path="supplier" element={guard('viewSuppliers', <Suppliers />)} />
        <Route path="pembelian" element={guard('viewPurchases', <Purchases />)} />
        <Route path="pembelian/baru" element={guard('editPurchases', <PurchaseNew />)} />
        <Route path="pembelian/:id" element={guard('viewPurchases', <PurchaseDetail />)} />
        <Route path="pembelian/:id/ubah" element={guard('editPurchases', <PurchaseNew />)} />
        <Route path="pengaturan-invoice" element={guard('invoiceSettings', <InvoiceSettings />)} />
        <Route path="invoice" element={guard('viewInvoices', <Invoices />)} />
        <Route path="invoice/:id" element={guard('viewInvoices', <InvoiceEdit />)} />
        <Route path="laporan" element={guard('viewReports', <Reports />)} />
        <Route path="laporan/nopol/:plate" element={guard('viewReports', <PlateRevenue />)} />
        <Route path="input-jasa" element={guard('viewJasaOmzet', <JasaOmzet />)} />
        <Route path="biaya-operasional" element={guard('editExpenses', <Expenses />)} />
        <Route path="jasa" element={guard('viewServices', <Services />)} />
        <Route path="pengaturan" element={guard('settings', <Settings />)} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}

function ToDoc({ base }) {
  const { id } = useParams()
  return <Navigate to={`/${base}/${id}`} replace />
}

function NotConfigured() {
  return (
    <div className="center-page">
      <div className="card narrow">
        <h1>Aplikasi belum tersambung ke Supabase</h1>
        <p>Isi <code>VITE_SUPABASE_URL</code> dan <code>VITE_SUPABASE_ANON_KEY</code> di file <code>.env</code> (saat di laptop) atau di
          Environment variables Cloudflare Pages, lalu build ulang. Lihat langkahnya di <code>docs/SETUP.md</code>.</p>
      </div>
    </div>
  )
}
