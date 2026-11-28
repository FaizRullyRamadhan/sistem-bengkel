import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_ANON_KEY

export const isConfigured = Boolean(url && key)

export const supabase = isConfigured
  ? createClient(url, key)
  : null

// Klien terpisah tanpa menyimpan sesi, dipakai Pemilik untuk membuat akun pengguna baru
// tanpa ikut ter-logout dari akunnya sendiri.
export function createSignupClient() {
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, storageKey: 'signup-tmp' } })
}

// Terjemahkan pesan error Supabase/Postgres ke Bahasa Indonesia yang mudah dipahami.
export function errMsg(error) {
  if (!error) return ''
  const m = error.message || String(error)
  if (m.includes('vehicles_plate_uidx')) return 'No. polisi ini sudah terdaftar.'
  if (m.includes('parts_code_key')) return 'Kode sparepart ini sudah dipakai.'
  if (m.includes('row-level security')) return 'Anda tidak punya akses untuk tindakan ini.'
  if (m.includes('Invalid login credentials')) return 'Email atau password salah.'
  if (m.includes('User already registered')) return 'Email ini sudah terdaftar.'
  if (m.includes('Failed to fetch')) return 'Tidak bisa terhubung ke server. Periksa koneksi internet.'
  if (m.includes('violates foreign key')) return 'Data ini masih dipakai di data lain, jadi tidak bisa dihapus.'
  return m
}
