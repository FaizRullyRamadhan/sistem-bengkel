import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

export function Modal({ title, onClose, children, footer, wide }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose?.()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  // Modal dirender di luar halaman (portal) supaya form di dalam modal tidak bertumpuk
  // dengan form halaman. Event submit juga dihentikan agar tidak ikut menyimpan form halaman.
  return createPortal(
    <div className="modal-backdrop" onSubmit={(e) => e.stopPropagation()} onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className={'modal' + (wide ? ' modal-wide' : '')} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="btn-icon" onClick={onClose} aria-label="Tutup">✕</button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body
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

// Input angka yang tetap nyaman di HP (keyboard angka)
export function NumberInput({ value, onChange, min = 0, step = 'any', ...rest }) {
  return (
    <input
      type="number"
      inputMode="decimal"
      min={min}
      step={step}
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))}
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
