import { useEffect, useRef, useState } from 'react'
import { useAuth } from './auth'
import { confirmDialog } from '../components/ui'

// Draf isian form yang belum disimpan, disimpan di perangkat ini (localStorage).
// Keluar halaman lalu kembali lagi: isian dipulihkan, tidak mulai dari awal.
const PREFIX = 'draf:'
const MAX_AGE = 14 * 24 * 3600 * 1000 // draf lebih dari 14 hari dibuang

function hash(s) {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
  return String(h)
}
function read(key) {
  try {
    const d = JSON.parse(localStorage.getItem(PREFIX + key))
    if (d && Date.now() - d.at < MAX_AGE) return d
    if (d) localStorage.removeItem(PREFIX + key)
  } catch { /* abaikan */ }
  return null
}
function write(key, v) { try { localStorage.setItem(PREFIX + key, JSON.stringify(v)) } catch { /* penyimpanan penuh / diblokir */ } }
function drop(key) { try { localStorage.removeItem(PREFIX + key) } catch { /* abaikan */ } }

/**
 * key      nama form (mis. 'pembelian:baru'), atau null selama data form belum siap / tidak bisa diubah.
 *          Ditambah otomatis dengan id pengguna & cabang, jadi draf tidak tercampur antar akun.
 * data     isi form (harus bisa di-JSON-kan).
 * dirty    opsional: ada perubahan belum disimpan. Tanpa ini, dibandingkan dengan isi saat form siap.
 * strict   untuk ubah data lama: draf hanya dipulihkan bila data aslinya belum berubah sejak draf dibuat.
 * onRestore(data)  pasang isi draf ke form.
 * onDiscard(base)  opsional: kembalikan form ke isi awal (default: onRestore(base)).
 */
export function useFormDraft(key, data, { dirty, strict = false, onRestore, onDiscard }) {
  const { user, branch } = useAuth()
  const full = key && user ? `${user.id}:${branch?.id || ''}:${key}` : null
  const json = JSON.stringify(data)
  const st = useRef({ key: null, base: null })
  const fns = useRef({})
  fns.current = { onRestore, onDiscard }
  const [restoredAt, setRestoredAt] = useState(null)

  useEffect(() => {
    if (!full) return
    const s = st.current
    if (s.key !== full) {
      // Form baru siap: catat isi awalnya, lalu pulihkan draf bila ada
      s.key = full; s.base = json
      setRestoredAt(null)
      const d = read(full)
      if (d && d.json !== json && (!strict || d.base === hash(json))) {
        fns.current.onRestore(JSON.parse(d.json))
        setRestoredAt(d.at)
      } else if (d) drop(full)
      return
    }
    const isDirty = dirty ?? json !== s.base
    if (isDirty) write(full, { json, at: Date.now(), base: hash(s.base) })
    else { drop(full); s.base = json } // tersimpan / kembali seperti awal
  }, [full, json, dirty, strict])

  return {
    restoredAt,
    // Hapus draf (mis. setelah berhasil disimpan)
    clear() { if (st.current.key) drop(st.current.key); setRestoredAt(null) },
    // Tombol Batal: ada isian belum disimpan -> tanya dulu, lalu buang drafnya. true = boleh keluar
    async leave() {
      const s = st.current
      if (!s.key || !read(s.key)) return true
      if (!(await confirmDialog('Isian yang belum disimpan akan dibuang.', { title: 'Batal mengisi?', ok: 'Buang isian', cancel: 'Lanjut mengisi', danger: true }))) return false
      drop(s.key)
      if (fns.current.onDiscard) fns.current.onDiscard(JSON.parse(s.base))
      return true
    },
    // Buang draf dan kembalikan form ke isi awal
    async discard() {
      if (!(await confirmDialog('Isian yang belum disimpan akan dihapus dan form kembali seperti awal.', { title: 'Buang draf', ok: 'Buang draf', danger: true }))) return
      const s = st.current
      if (s.key) drop(s.key)
      setRestoredAt(null)
      const base = JSON.parse(s.base)
      ;(fns.current.onDiscard || fns.current.onRestore)(base)
    },
  }
}

const jam = (t) => new Date(t).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

// Pemberitahuan setelah draf dipulihkan, dengan tombol untuk membuangnya
export function DraftNotice({ draft }) {
  if (!draft.restoredAt) return null
  return (
    <div className="alert alert-info row gap draft-notice">
      <span className="grow">Isian yang belum disimpan dipulihkan (terakhir diubah {jam(draft.restoredAt)}). Klik simpan supaya tidak hilang.</span>
      <button type="button" className="btn btn-sm" onClick={draft.discard}>Buang draf</button>
    </div>
  )
}
