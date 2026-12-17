import { supabase } from './supabase'

export const NOTA_BUCKET = 'nota'
const MAX_SIDE = 1600 // cukup untuk tulisan nota tetap terbaca
const QUALITY = 0.72
const MAX_PHOTOS = 10

// Kecilkan foto nota: sisi terpanjang maks. 1600 px, JPEG. Foto HP 3-5 MB jadi sekitar 150-400 KB.
export async function compressNota(file) {
  let img
  try {
    img = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    img = await new Promise((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('File ini bukan gambar yang bisa dibaca'))
      el.src = URL.createObjectURL(file)
    })
  }
  const w0 = img.width, h0 = img.height
  const scale = Math.min(1, MAX_SIDE / Math.max(w0, h0))
  const w = Math.round(w0 * scale), h = Math.round(h0 * scale)
  const canvas = document.createElement('canvas')
  canvas.width = w; canvas.height = h
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff' // PNG transparan jadi latar putih
  ctx.fillRect(0, 0, w, h)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, 0, 0, w, h)
  img.close?.()
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', QUALITY))
  if (!blob) throw new Error('Gagal mengecilkan foto')
  // Kalau aslinya sudah lebih kecil (mis. JPEG kecil), pakai yang asli
  return file.type === 'image/jpeg' && file.size <= blob.size && scale === 1 ? file : blob
}

export async function uploadNota(branchId, file) {
  const blob = await compressNota(file)
  const id = (crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`)
  const path = `${branchId}/${id}.jpg`
  const { error } = await supabase.storage.from(NOTA_BUCKET).upload(path, blob, { contentType: 'image/jpeg' })
  if (error) throw error
  return { path, size: blob.size }
}

export async function notaUrls(paths) {
  if (!paths?.length) return {}
  const { data } = await supabase.storage.from(NOTA_BUCKET).createSignedUrls(paths, 3600)
  return Object.fromEntries((data || []).filter((x) => x.signedUrl).map((x) => [x.path, x.signedUrl]))
}

export const removeNota = (paths) => (paths.length ? supabase.storage.from(NOTA_BUCKET).remove(paths) : Promise.resolve())
export { MAX_PHOTOS }
