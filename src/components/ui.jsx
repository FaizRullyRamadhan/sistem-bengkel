import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'

// Urutan modal yang sedang terbuka. Tombol Esc hanya menutup modal paling atas
// (mis. pop-up konfirmasi di atas form, form-nya tetap terbuka).
const modalStack = []

export function Modal({ title, onClose, children, footer, wide, size, className }) {
  const token = useRef(null)
  if (!token.current) token.current = {}
  useEffect(() => {
    const me = token.current
    modalStack.push(me)
    return () => { const i = modalStack.indexOf(me); if (i >= 0) modalStack.splice(i, 1) }
  }, [])
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape' || modalStack[modalStack.length - 1] !== token.current) return
      e.stopPropagation()
      onClose?.()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const cls = 'modal' + (wide || size === 'wide' ? ' modal-wide' : '') + (size === 'sm' ? ' modal-sm' : '') + (size === 'doc' ? ' modal-doc' : '') + (size === 'docwide' ? ' modal-doc-wide' : '')
  // Modal dirender di luar halaman (portal) supaya form di dalam modal tidak bertumpuk
  // dengan form halaman. Event submit juga dihentikan agar tidak ikut menyimpan form halaman.
  return createPortal(
    <div className={'modal-backdrop' + (className ? ' ' + className : '')} onSubmit={(e) => e.stopPropagation()} onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className={cls} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="btn-icon" onClick={onClose} aria-label="Tutup"><X size={18} strokeWidth={1.75} /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body
  )
}

// ---------- Pop-up konfirmasi / pemberitahuan / isian (pengganti dialog bawaan browser) ----------
// Bisa dipanggil dari mana saja:
//   if (!(await confirmDialog('Hapus data ini?', { danger: true, ok: 'Hapus' }))) return
//   const alasan = await promptDialog('Alasan pembatalan', { label: 'Alasan' })  // null = dibatalkan
//   await alertDialog('Gagal menyimpan')
//   Opsi alt: 'Label' menambah tombol ketiga; confirmDialog lalu mengembalikan 'alt' bila tombol itu dipilih.
let showDialog = null

export function confirmDialog(message, opts = {}) {
  if (!showDialog) return Promise.resolve(window.confirm(message))
  return showDialog({ kind: 'confirm', message, ...opts })
}
export function alertDialog(message, opts = {}) {
  if (!showDialog) { window.alert(message); return Promise.resolve() }
  return showDialog({ kind: 'alert', message, ...opts })
}
export function promptDialog(message, opts = {}) {
  if (!showDialog) return Promise.resolve(window.prompt(message, opts.value || ''))
  return showDialog({ kind: 'prompt', message, ...opts })
}

export function DialogHost() {
  const [queue, setQueue] = useState([])
  useEffect(() => {
    showDialog = (d) => new Promise((resolve) => setQueue((q) => [...q, { ...d, resolve, id: Math.random() }]))
    return () => { showDialog = null }
  }, [])
  const d = queue[0]
  if (!d) return null
  const done = (v) => { d.resolve(v); setQueue((q) => q.slice(1)) }
  return <DialogBox key={d.id} d={d} done={done} />
}

function DialogBox({ d, done }) {
  const [text, setText] = useState(d.value || '')
  const okRef = useRef(null)
  const inputRef = useRef(null)
  useEffect(() => { (d.kind === 'prompt' ? inputRef : okRef).current?.focus() }, [d.kind])
  const cancelValue = d.kind === 'confirm' ? false : d.kind === 'prompt' ? null : undefined
  const cancel = () => done(cancelValue)
  function submit(e) {
    e.preventDefault()
    if (d.kind === 'prompt' && d.required && !text.trim()) return inputRef.current?.focus()
    done(d.kind === 'confirm' ? true : d.kind === 'prompt' ? text.trim() : undefined)
  }
  const title = d.title || (d.kind === 'alert' ? (d.error ? 'Gagal' : 'Pemberitahuan') : 'Konfirmasi')
  const okLabel = d.ok || (d.kind === 'alert' ? 'OK' : d.kind === 'prompt' ? 'Simpan' : 'Ya, lanjutkan')
  return (
    <Modal title={title} size="sm" className="dialog-backdrop" onClose={cancel}
      footer={<>
        {d.alt && <button type="button" className={'btn foot-left ' + (d.altDanger ? 'btn-danger-o' : '')} onClick={() => done('alt')}>{d.alt}</button>}
        {d.kind !== 'alert' && <button type="button" className="btn" onClick={cancel}>{d.cancel || 'Batal'}</button>}
        <button ref={okRef} className={'btn ' + (d.danger ? 'btn-danger' : 'btn-primary')} form="dialog-form">{okLabel}</button>
      </>}>
      <form id="dialog-form" onSubmit={submit}>
        <div className={'dialog-msg' + (d.error ? ' dialog-msg-error' : '')}>{d.message}</div>
        {d.kind === 'prompt' && (
          <Field label={d.label || 'Isian'} required={d.required}>
            <input ref={inputRef} value={text} onChange={(e) => setText(e.target.value)} placeholder={d.placeholder || ''} />
          </Field>
        )}
      </form>
    </Modal>
  )
}

export function Field({ label, children, hint, required }) {
  return (
    <label className="field">
      <span className="field-label">{label}{required && <b className="req"> *</b>}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  )
}

export function SpkBadge({ hasSpk }) {
  return hasSpk
    ? <span className="badge badge-spk">Sudah SPK</span>
    : <span className="badge badge-nospk">Belum SPK</span>
}

export function StatusBadge({ status, labels }) {
  return <span className={'badge badge-st-' + status}>{labels[status] || status}</span>
}

export function Empty({ children }) {
  return <div className="empty">{children}</div>
}

export function Loading() {
  return <div className="loading">Memuat…</div>
}

export function ErrorBox({ error }) {
  if (!error) return null
  return <div className="alert alert-error">{error}</div>
}

export function PageHead({ title, sub, children }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {sub && <p className="muted">{sub}</p>}
      </div>
      {children && <div className="page-actions">{children}</div>}
    </div>
  )
}

const ToastCtx = createContext(() => {})
export function ToastProvider({ children }) {
  const [items, setItems] = useState([])
  const push = useCallback((text, kind = 'ok') => {
    const id = Math.random()
    setItems((x) => [...x, { id, text, kind }])
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), kind === 'error' ? 6000 : 3000)
  }, [])
  useFormValidation(push)
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" aria-live="polite">
        {items.map((t) => <div key={t.id} className={'toast toast-' + t.kind}>{t.text}</div>)}
      </div>
    </ToastCtx.Provider>
  )
}
export const useToast = () => useContext(ToastCtx)

// Input angka dengan pemisah ribuan (1.250.000) dan koma desimal (2,5). Keyboard angka di HP.
// - step 1 (atau kelipatan bulat) = hanya bilangan bulat; selain itu boleh desimal.
// - plain = tanpa titik ribuan (mis. tahun kendaraan).
// - Titik yang diketik pengguna di kolom desimal dianggap koma.
const groupFmt = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 4 })
const numText = (v, plain) => {
  if (v === '' || v === null || v === undefined || Number.isNaN(Number(v))) return ''
  return plain ? String(v).replace('.', ',') : groupFmt.format(Number(v))
}

export function NumberInput({ value, onChange, min = 0, max, step, plain, onBlur, ...rest }) {
  const ref = useRef(null)
  const intOnly = step !== undefined && step !== 'any' && Number(step) >= 1
  const allowNeg = min !== undefined && min !== null && min !== '' && Number(min) < 0
  const [text, setText] = useState(() => numText(value, plain))
  const last = useRef(value)

  // Nilai diubah dari luar (mis. form dikosongkan): tampilkan ulang
  useEffect(() => {
    if (value !== last.current) { last.current = value; setText(numText(value, plain)) }
  }, [value, plain])

  // Batas minimum / maksimum memakai pesan validasi biasa
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const n = value === '' || value === null || value === undefined ? null : Number(value)
    let msg = ''
    if (n !== null && min !== undefined && min !== null && min !== '' && n < Number(min)) msg = 'Minimal ' + numText(min, plain)
    else if (n !== null && max !== undefined && max !== null && max !== '' && n > Number(max)) msg = 'Maksimal ' + numText(max, plain)
    el.setCustomValidity(msg)
  }, [value, min, max])

  function handle(e) {
    const el = e.target
    let raw = el.value
    const caret = el.selectionStart ?? raw.length
    if (!intOnly && !raw.includes(',') && caret > 0 && raw[caret - 1] === '.' &&
        (raw.match(/\./g) || []).length > (text.match(/\./g) || []).length) {
      raw = raw.slice(0, caret - 1) + ',' + raw.slice(caret)
    }
    const sig = (s) => s.replace(/[^\d,-]/g, '').length
    const before = sig(raw.slice(0, caret))
    const neg = allowNeg && raw.trim().startsWith('-')
    const digits = raw.replace(/[^\d,]/g, '')
    const [ip0, ...frac] = digits.split(',')
    const dec = !intOnly && digits.includes(',') ? frac.join('').slice(0, 4) : null
    const ip = ip0.replace(/^0+(?=\d)/, '')
    const grouped = plain ? ip : ip.replace(/\B(?=(\d{3})+(?!\d))/g, '.')
    let out = grouped + (dec !== null ? ',' + dec : '')
    if (!ip && dec !== null) out = '0,' + dec
    if (neg) out = '-' + out
    const n = !ip && dec === null ? '' : Number((neg ? '-' : '') + (ip || '0') + (dec ? '.' + dec : ''))
    setText(out)
    last.current = n
    onChange(n)
    requestAnimationFrame(() => {
      if (document.activeElement !== el) return
      let count = 0, pos = 0
      while (pos < out.length && count < before) { if (/[\d,-]/.test(out[pos])) count++; pos++ }
      el.setSelectionRange(pos, pos)
    })
  }

  return (
    <input
      ref={ref}
      type="text"
      inputMode={intOnly ? 'numeric' : 'decimal'}
      autoComplete="off"
      value={text}
      onChange={handle}
      onBlur={(e) => { setText(numText(last.current, plain)); onBlur?.(e) }}
      {...rest}
    />
  )
}

// ---------- Validasi isian (berlaku untuk semua form) ----------
// - Saat kolom ditinggalkan (atau diketik setelah pernah ditinggalkan) dan isinya belum lengkap,
//   kolom langsung diberi tanda merah dan pesan di bawahnya.
// - Saat tombol simpan ditekan, muncul pemberitahuan berisi daftar kolom yang belum diisi.
export function fieldLabel(el) {
  const lab = el.closest('.field')?.querySelector('.field-label')
  const t = (lab?.textContent || el.getAttribute('aria-label') || el.placeholder || el.name || 'Kolom').replace(/\s*\*\s*$/, '').trim()
  return t
}

function problem(el) {
  const v = el.validity
  if (v.valid) return ''
  if (v.valueMissing) return 'Wajib diisi'
  if (v.typeMismatch && el.type === 'email') return 'Format email belum benar'
  if (v.tooShort) return `Minimal ${el.minLength} karakter`
  if (v.rangeUnderflow) return `Minimal ${el.min}`
  if (v.rangeOverflow) return `Maksimal ${el.max}`
  if (v.customError) return el.validationMessage
  return 'Isian belum benar'
}

export function checkField(el) {
  if (!el?.willValidate || !el.matches('input, select, textarea')) return true
  el.dataset.touched = '1'
  const msg = problem(el)
  const field = el.closest('.field')
  if (field) {
    if (msg) field.dataset.err = msg
    else delete field.dataset.err
  }
  return !msg
}

// Untuk layar tanpa <form> (misalnya editor estimasi): periksa semua kolom di dalam `root`.
// Mengembalikan daftar label kolom yang belum lengkap.
export function findMissing(root = document) {
  const bad = []
  root.querySelectorAll('input, select, textarea').forEach((el) => {
    if (!checkField(el)) bad.push(el)
  })
  bad[0]?.focus()
  return [...new Set(bad.map(fieldLabel))]
}

export function missingMessage(labels) {
  return labels.length ? 'Kolom belum diisi / belum benar: ' + labels.join(', ') : ''
}

function useFormValidation(push) {
  useEffect(() => {
    let pending = []
    let timer = null
    const onInvalid = (e) => {
      const el = e.target
      e.preventDefault() // ganti gelembung bawaan browser dengan pesan kita
      checkField(el)
      pending.push(el)
      clearTimeout(timer)
      timer = setTimeout(() => {
        const els = pending.filter((x) => x.isConnected)
        pending = []
        if (!els.length) return
        els[0].focus()
        push(missingMessage([...new Set(els.map(fieldLabel))]), 'error')
      }, 0)
    }
    const onLeave = (e) => { if (e.target.matches?.('input, select, textarea')) checkField(e.target) }
    const onInput = (e) => { if (e.target.dataset?.touched) checkField(e.target) }
    document.addEventListener('invalid', onInvalid, true)
    document.addEventListener('focusout', onLeave, true)
    document.addEventListener('input', onInput, true)
    document.addEventListener('change', onInput, true)
    return () => {
      document.removeEventListener('invalid', onInvalid, true)
      document.removeEventListener('focusout', onLeave, true)
      document.removeEventListener('input', onInput, true)
      document.removeEventListener('change', onInput, true)
      clearTimeout(timer)
    }
  }, [push])
}

// Ubah beberapa isian teks sederhana (mis. nama & no. HP).
// onSubmit(values) mengembalikan pesan error, atau kosong bila berhasil.
export function QuickEditModal({ title, fields, initial, onSubmit, onClose }) {
  const [f, setF] = useState(() => Object.fromEntries(fields.map((x) => [x.key, initial?.[x.key] ?? ''])))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function save(e) {
    e.preventDefault()
    setBusy(true); setError('')
    const err = await onSubmit(Object.fromEntries(Object.entries(f).map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v])))
    setBusy(false)
    if (err) setError(err)
  }
  return (
    <Modal title={title} onClose={onClose}
      footer={<><button type="button" className="btn" onClick={onClose}>Batal</button><button className="btn btn-primary" form="quick-edit-form" disabled={busy}>{busy ? 'Menyimpan…' : 'Simpan'}</button></>}>
      <form id="quick-edit-form" onSubmit={save}>
        <ErrorBox error={error} />
        {fields.map((x, i) => (
          <Field key={x.key} label={x.label} required={x.required} hint={x.hint}>
            <input type={x.type || 'text'} value={f[x.key]} onChange={(e) => setF({ ...f, [x.key]: e.target.value })}
              required={x.required} placeholder={x.placeholder} autoFocus={i === 0} />
          </Field>
        ))}
      </form>
    </Modal>
  )
}
