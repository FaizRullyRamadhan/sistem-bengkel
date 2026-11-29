import { supabase } from './supabase'
import { likeTerm } from './format'

export const VEHICLE_SELECT = '*, customer:customers!vehicles_customer_id_fkey(id, name, phone, type), insurer:customers!vehicles_insurer_id_fkey(id, name)'

// Cari kendaraan berdasarkan no. polisi, merek/tipe, atau nama pelanggan.
export async function searchVehicles(term, limit = 20) {
  const t = (term || '').trim()
  if (!t) {
    const { data, error } = await supabase.from('vehicles').select(VEHICLE_SELECT).order('updated_at', { ascending: false }).limit(limit)
    if (error) throw error
    return data
  }
  const like = likeTerm(t)
  const plateLike = likeTerm(t.replace(/\s+/g, '%'))
  const byVehicle = supabase.from('vehicles').select(VEHICLE_SELECT)
    .or(`plate_number.ilike.${plateLike},brand.ilike.${like},model.ilike.${like}`).limit(limit)
  const byCustomer = supabase.from('customers').select('id').ilike('name', like).limit(50)
  const [v, c] = await Promise.all([byVehicle, byCustomer])
  if (v.error) throw v.error
  let rows = v.data
  const custIds = (c.data || []).map((x) => x.id)
  if (custIds.length) {
    const { data } = await supabase.from('vehicles').select(VEHICLE_SELECT).in('customer_id', custIds).limit(limit)
    const seen = new Set(rows.map((r) => r.id))
    rows = rows.concat((data || []).filter((r) => !seen.has(r.id)))
  }
  return rows
}

// Kendaraan yang sudah Selesai dikerjakan (menunggu diambil) dan tidak punya pengerjaan lain yang masih jalan.
// Kendaraan seperti ini tidak bisa dibuatkan estimasi baru sampai diambil (aturan yang sama dijaga di database).
export async function finishedVehicleIds(ids) {
  const list = [...new Set((ids || []).filter(Boolean))]
  if (!list.length) return new Set()
  const { data } = await supabase.from('work_orders').select('vehicle_id, status').in('vehicle_id', list)
    .in('status', ['antri', 'dikerjakan', 'menunggu_sparepart', 'selesai'])
  const done = new Set(), active = new Set()
  for (const w of data || []) (w.status === 'selesai' ? done : active).add(w.vehicle_id)
  return new Set([...done].filter((v) => !active.has(v)))
}

export async function fetchInsurers() {
  const { data } = await supabase.from('customers').select('id, name').eq('type', 'asuransi').order('name')
  return data || []
}

export async function fetchMechanics(branchId) {
  let q = supabase.from('mechanics').select('*').eq('is_active', true).order('name')
  if (branchId) q = q.eq('branch_id', branchId)
  const { data } = await q
  return data || []
}

// Cari perusahaan asuransi berdasarkan nama; jika belum ada, dibuat otomatis (jenis "asuransi").
export async function resolveInsurer(name) {
  const n = (name || '').trim()
  if (!n) return null
  const { data: found } = await supabase.from('customers').select('id').eq('type', 'asuransi').ilike('name', n.replace(/[%_\\]/g, '\\$&')).limit(1)
  if (found?.length) return found[0].id
  const { data, error } = await supabase.from('customers').insert({ type: 'asuransi', name: n }).select('id').single()
  if (error) throw error
  return data.id
}
