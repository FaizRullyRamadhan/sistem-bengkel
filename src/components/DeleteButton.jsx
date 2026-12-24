import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { supabase, errMsg } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { can } from '../lib/roles'
import { removeNota } from '../lib/notaPhoto'
import { confirmDialog, alertDialog, promptDialog, useToast } from './ui'

// Jenis data yang bisa dihapus dari aplikasi (dicek juga di database: cek_hapus / hapus_data)
const KIND = {
  customers:   { label: 'pelanggan', hint: 'Riwayat servis, estimasi, dan invoice harus tetap tersimpan untuk laporan, jadi pelanggan ini tidak bisa dihapus. Jika ada estimasi yang salah input, hapus dulu estimasinya.' },
  vehicles:    { label: 'kendaraan', hint: 'Riwayat servis, estimasi, dan invoice harus tetap tersimpan untuk laporan, jadi kendaraan ini tidak bisa dihapus. Jika ada estimasi yang salah input, hapus dulu estimasinya.' },
  parts:       { label: 'sparepart', hint: 'Sparepart ini sudah dipakai di estimasi atau work order.' },
  services:    { label: 'jasa', hint: 'Jasa ini sudah dipakai di estimasi, work order, atau invoice.' },
  suppliers:   { label: 'supplier', hint: 'Supplier ini sudah punya riwayat pembelian.' },
  stock_items: { label: 'barang', hint: 'Barang ini sudah punya riwayat stok masuk / keluar atau pembelian.' },
}

function List({ items }) {
  return (
    <ul className="delete-list">
      {items.map((x, i) => (
        <li key={i}>{x.label}: <b>{x.n}</b>{x.detail && <span className="muted"> ({x.detail})</span>}</li>
      ))}
    </ul>
  )
}

// Tampilkan peringatan lalu hapus. Mengembalikan 'deleted', 'deactivated', atau null bila dibatalkan.
export async function deleteWithWarning(table, id, toast, { canForce = false } = {}) {
  const kind = KIND[table]
  const { data: c, error } = await supabase.rpc('cek_hapus', { p_table: table, p_id: id })
  if (error) { await alertDialog(errMsg(error), { error: true }); return null }

  if (!c.boleh) {
    const intro = <>
      <p><b>{c.nama}</b> tidak bisa dihapus karena masih dipakai di:</p>
      <List items={c.blokir} />
      <p className="muted">{kind.hint}</p>
    </>
    const force = canForce && FORCE.includes(table)
    if (c.bisa_nonaktif && c.aktif) {
      const ok = await confirmDialog(<>{intro}<p>Sebagai gantinya, {kind.label} ini bisa <b>dinonaktifkan</b>: riwayatnya tetap ada, tapi tidak muncul lagi di pilihan.</p>
        {force && <p>Jika ini data uji coba, akun Developer bisa <b>menghapus paksa</b>.</p>}</>,
        { title: `Tidak bisa menghapus ${kind.label}`, ok: 'Nonaktifkan', cancel: 'Tutup', ...(force ? { alt: 'Hapus paksa…', altDanger: true } : {}) })
      if (ok === 'alt') return forceDelete(table, id, toast)
      if (!ok) return null
      const { error: e2 } = await supabase.from(table).update({ is_active: false }).eq('id', id)
      if (e2) { await alertDialog(errMsg(e2), { error: true }); return null }
      toast?.(`${c.nama} dinonaktifkan`)
      return 'deactivated'
    }
    if (force) {
      const go = await confirmDialog(<>{intro}<p>Jika ini data uji coba, akun Developer bisa <b>menghapus paksa</b> {kind.label} ini beserta semua transaksinya.</p></>,
        { title: `Tidak bisa menghapus ${kind.label}`, ok: 'Hapus paksa…', cancel: 'Tutup', danger: true })
      return go ? forceDelete(table, id, toast) : null
    }
    await alertDialog(intro, { title: `Tidak bisa menghapus ${kind.label}` })
    return null
  }

  const ok = await confirmDialog(<>
    <p><b>{c.nama}</b> akan dihapus permanen dan <b>tidak bisa dikembalikan</b>.</p>
    {c.ikut.length > 0 && <><p>Ikut terhapus:</p><List items={c.ikut} /></>}
    {c.lepas.length > 0 && <><p>Ikut berubah:</p><List items={c.lepas} /></>}
    <p>Yakin ingin menghapus?</p>
  </>, { title: `Hapus ${kind.label}?`, danger: true, ok: 'Ya, hapus permanen' })
  if (!ok) return null

  const { error: e3 } = await supabase.rpc('hapus_data', { p_table: table, p_id: id })
  if (e3) { await alertDialog(errMsg(e3), { error: true }); return null }
  toast?.(`${c.nama} dihapus`)
  return 'deleted'
}

// Hapus paksa (khusus Developer, untuk data uji coba):
// - kendaraan / pelanggan beserta semua WO, estimasi, invoice, pembayaran, dan barang keluarnya
//   (stok yang pernah keluar dikembalikan ke gudang) -> cek_hapus_paksa / hapus_paksa
// - barang gudang, sparepart, jasa, supplier beserta riwayat stok & pembeliannya; baris di
//   estimasi / WO / invoice tetap ada -> cek_hapus_paksa_master / hapus_paksa_master
const FORCE = ['vehicles', 'customers', 'stock_items', 'parts', 'services', 'suppliers']
const FORCE_RPC = (table) => (['vehicles', 'customers'].includes(table) ? 'hapus_paksa' : 'hapus_paksa_master')
async function forceDelete(table, id, toast) {
  const kind = KIND[table]
  const { data: c, error } = await supabase.rpc('cek_' + FORCE_RPC(table), { p_table: table, p_id: id })
  if (error) { await alertDialog(errMsg(error), { error: true }); return null }
  if (!c.boleh) {
    await alertDialog(<><p><b>{c.nama}</b> tidak bisa dihapus paksa:</p><List items={c.blokir} /></>, { title: 'Tidak bisa hapus paksa' })
    return null
  }
  const typed = await promptDialog(<>
    <p className="dialog-msg-error"><b>Hapus paksa hanya untuk data uji coba.</b> Semua data di bawah ini terhapus permanen dan tidak bisa dikembalikan. Laporan (stok, pembelian, laba) bisa ikut berubah.</p>
    <p><b>{c.nama}</b> beserta:</p>
    {c.ikut.length ? <List items={c.ikut} /> : <p className="muted">Tidak ada data lain yang ikut terhapus.</p>}
    {c.lepas.length > 0 && <><p>Ikut berubah:</p><List items={c.lepas} /></>}
    <p>Ketik <b>{c.nama}</b> untuk melanjutkan.</p>
  </>, { title: `Hapus paksa ${kind.label}?`, label: 'Ketik untuk konfirmasi', placeholder: c.nama, required: true, ok: 'Hapus paksa', danger: true })
  if (typed == null) return null
  const norm = (x) => String(x).replace(/\s/g, '').toUpperCase()
  if (norm(typed) !== norm(c.nama)) { await alertDialog(`Tulisan tidak cocok. Data tidak dihapus.`, { error: true }); return null }
  const { error: e2 } = await supabase.rpc(FORCE_RPC(table), { p_table: table, p_id: id, p_konfirmasi: typed })
  if (e2) { await alertDialog(errMsg(e2), { error: true }); return null }
  toast?.(`${c.nama} dihapus paksa`)
  return 'deleted'
}

// Hapus nota pembelian (khusus Developer). Barang yang sudah keluar ke nopol tetap ada, hanya tanpa nota
// -> cek_hapus_nota / hapus_nota. Mengembalikan true bila nota dihapus.
export async function deleteNota(id, toast) {
  const { data: c, error } = await supabase.rpc('cek_hapus_nota', { p_id: id })
  if (error) { await alertDialog(errMsg(error), { error: true }); return false }
  const typed = await promptDialog(<>
    <p className="dialog-msg-error"><b>{c.nama}</b> akan dihapus permanen dan tidak bisa dikembalikan. Laporan pembelian dan hutang supplier ikut berubah.</p>
    <p>Terhapus:</p>
    <List items={c.ikut} />
    {c.tetap.length > 0 && <>
      <p>Tetap ada, tetapi tanpa nota:</p>
      <List items={c.tetap} />
    </>}
    <p>Ketik <b>{c.nama}</b> untuk melanjutkan.</p>
  </>, { title: 'Hapus nota pembelian?', label: 'Ketik untuk konfirmasi', placeholder: c.nama, required: true, ok: 'Hapus nota', danger: true })
  if (typed == null) return false
  const { data: photos, error: e2 } = await supabase.rpc('hapus_nota', { p_id: id, p_konfirmasi: typed })
  if (e2) { await alertDialog(errMsg(e2), { error: true }); return false }
  removeNota(photos || [])
  toast?.(`${c.nama} dihapus`)
  return true
}

// Tombol "Hapus" (hanya tampil untuk Pemilik / Developer).
// onDone(hasil) dipanggil setelah data dihapus ('deleted') atau dinonaktifkan ('deactivated').
export function DeleteButton({ table, id, onDone, className = 'btn btn-danger-o', children = 'Hapus' }) {
  const { role } = useAuth()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  if (!id || !can(role, 'deleteData')) return null
  async function run() {
    setBusy(true)
    const res = await deleteWithWarning(table, id, toast, { canForce: can(role, 'forceDelete') })
    setBusy(false)
    if (res) onDone?.(res)
  }
  return (
    <button type="button" className={className} onClick={run} disabled={busy}>
      <Trash2 size={15} strokeWidth={1.75} /> {children}
    </button>
  )
}
