import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import './styles.css'
import { registerSW } from 'virtual:pwa-register'

// Begitu ada versi baru aplikasi, halaman otomatis dimuat ulang ke versi terbaru.
// Pengecekan versi baru dilakukan saat aplikasi dibuka, saat kembali ke tab, dan tiap 15 menit.
registerSW({
  immediate: true,
  onRegisteredSW(_url, reg) {
    if (!reg) return
    const check = () => navigator.onLine && reg.update().catch(() => {})
    setInterval(check, 15 * 60 * 1000)
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && check())
  },
})

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>
)
