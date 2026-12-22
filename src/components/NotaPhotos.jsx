import { Camera, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { errMsg } from '../lib/supabase'
import { MAX_PHOTOS, notaUrls, removeNota, uploadNota } from '../lib/notaPhoto'

const kb = (n) => (n >= 1024 * 1024 ? (n / 1024 / 1024).toFixed(1) + ' MB' : Math.round(n / 1024) + ' KB')

// Pilih & unggah foto nota (dikecilkan dulu). photos: [{ path, url, size?, fresh? }]
// canRemoveSaved: boleh menghapus foto yang sudah tersimpan di nota (Gudang tidak)
export function NotaPhotoField({ branchId, photos, onChange, canRemoveSaved = true }) {
  const input = useRef(null)
  const [busy, setBusy] = useState(0)
  const [error, setError] = useState('')
  const left = MAX_PHOTOS - photos.length

  async function pick(e) {
    const files = [...(e.target.files || [])].slice(0, Math.max(left, 0))
    e.target.value = ''
    if (!files.length) return
    setError(''); setBusy(files.length)
    const added = []
    for (const f of files) {
      try {
        const { path, size } = await uploadNota(branchId, f)
        added.push({ path, size, fresh: true, url: URL.createObjectURL(f) })
      } catch (err) { setError(`${f.name}: ${errMsg(err)}`) }
      setBusy((n) => n - 1)
    }
    if (added.length) onChange((xs) => [...xs, ...added])
  }

  function drop(p) {
    if (p.fresh) removeNota([p.path]) // belum tersimpan di nota, langsung dihapus
    onChange((xs) => xs.filter((x) => x.path !== p.path))
  }

  return (
    <div>
      {error && <div className="alert alert-error">{error}</div>}
      <div className="nota-photos">
        {photos.map((p) => (
          <div key={p.path} className="nota-photo">
            <a href={p.url} target="_blank" rel="noopener noreferrer"><img src={p.url} alt="Foto nota" /></a>
            {p.size ? <span className="nota-photo-size">{kb(p.size)}</span> : null}
            {(p.fresh || canRemoveSaved) && <button type="button" className="btn-icon nota-photo-x" onClick={() => drop(p)} aria-label="Hapus foto"><X size={14} strokeWidth={2} /></button>}
          </div>
        ))}
        {busy > 0 && <div className="nota-photo nota-photo-busy">Mengunggah {busy}…</div>}
        {left > 0 && (
          <button type="button" className="nota-photo nota-photo-add" onClick={() => input.current?.click()} disabled={busy > 0}>
            <Camera size={20} strokeWidth={1.75} /><span>Tambah foto</span>
          </button>
        )}
      </div>
      <input ref={input} type="file" accept="image/*" multiple hidden onChange={pick} />
      <p className="muted small">Foto dikecilkan otomatis (sekitar 150–400 KB per foto) supaya hemat penyimpanan, tulisan tetap terbaca. Maksimal {MAX_PHOTOS} foto.</p>
    </div>
  )
}

// Tampilkan foto nota yang tersimpan
export function NotaPhotoView({ paths }) {
  const [urls, setUrls] = useState({})
  useEffect(() => { notaUrls(paths).then(setUrls) }, [paths])
  if (!paths?.length) return <p className="muted small">Belum ada foto nota.</p>
  return (
    <div className="nota-photos">
      {paths.map((path) => (
        <div key={path} className="nota-photo">
          {urls[path]
            ? <a href={urls[path]} target="_blank" rel="noopener noreferrer"><img src={urls[path]} alt="Foto nota" /></a>
            : <span className="muted small">Memuat…</span>}
        </div>
      ))}
    </div>
  )
}
