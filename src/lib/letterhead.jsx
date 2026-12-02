import { useEffect, useState } from 'react'
import { supabase } from './supabase'

// Semua kop surat satu cabang (aktif & nonaktif), urut: utama dulu.
export function useLetterheads(branchId) {
  const [rows, setRows] = useState(null)
  useEffect(() => {
    if (!branchId) return
    let live = true
    supabase.from('letterheads').select('*').eq('branch_id', branchId)
      .order('is_default', { ascending: false }).order('sort_order').order('created_at')
      .then(({ data }) => { if (live) setRows(data || []) })
    return () => { live = false }
  }, [branchId])
  return rows
}

export const defaultLetterhead = (rows) => (rows || []).find((l) => l.is_default && l.is_active) || (rows || []).find((l) => l.is_active) || null

// Kop yang dipakai: yang dipilih, kalau tidak ada pakai kop utama, terakhir data cabang (sebelum 019).
export function resolveLetterhead(rows, id, branch) {
  const picked = (rows || []).find((l) => l.id === id) || defaultLetterhead(rows)
  if (picked) return picked
  if (!branch) return {}
  return {
    company_name: branch.company_name || branch.name, address: branch.address, postal_code: branch.postal_code, city: branch.city,
    phone: branch.phone, email: branch.email, logo_url: branch.logo_url, invoice_footer: branch.invoice_footer,
  }
}

// Pilihan kop: kop aktif, ditambah kop terpilih walau sudah dinonaktifkan.
export function LetterheadOptions({ rows, value }) {
  return (rows || []).filter((l) => l.is_active || l.id === value).map((l) => (
    <option key={l.id} value={l.id}>{l.company_name}{l.is_default ? ' (utama)' : ''}{l.is_active ? '' : ' (nonaktif)'}</option>
  ))
}
