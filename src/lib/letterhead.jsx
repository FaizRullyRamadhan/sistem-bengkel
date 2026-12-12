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

// Ambil kop surat satu cabang sekali (tanpa hook), dipakai saat tombol laporan ditekan.
export async function loadLetterheads(branchId) {
  if (!branchId) return []
  const { data } = await supabase.from('letterheads').select('*').eq('branch_id', branchId)
    .order('is_default', { ascending: false }).order('sort_order').order('created_at')
  return data || []
}

// Kop yang sudah dipakai sebuah kendaraan (per nopol): ikut estimasi pertamanya;
// kalau estimasinya belum punya kop, ikut invoice yang menagih work order itu.
export async function letterheadForWorkOrders(woIds) {
  const ids = (woIds || []).filter(Boolean)
  if (!ids.length) return null
  const est = await supabase.from('estimates').select('letterhead_id, is_additional, created_at')
    .in('work_order_id', ids).not('letterhead_id', 'is', null)
    .order('is_additional').order('created_at').limit(1)
  if (est.data?.[0]) return est.data[0].letterhead_id
  const inv = await supabase.from('invoice_work_orders').select('invoice:invoices(letterhead_id, status, created_at)').in('work_order_id', ids)
  const list = (inv.data || []).map((x) => x.invoice).filter((i) => i?.letterhead_id && i.status !== 'batal')
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
  return list[0]?.letterhead_id || null
}

// Baris kop untuk Excel / cetak: nama perusahaan, alamat, kontak.
export function letterheadLines(kop) {
  const addr = [kop.address, kop.postal_code, kop.city].filter(Boolean).join(', ')
  const contact = [kop.phone && 'No. HP: ' + kop.phone, kop.email && 'Email: ' + kop.email].filter(Boolean).join(' · ')
  return [kop.company_name, addr, contact].filter(Boolean)
}
