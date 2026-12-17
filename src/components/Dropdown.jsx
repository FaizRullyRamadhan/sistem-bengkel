import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check } from 'lucide-react'

// ---------- Daftar pilihan (dropdown) untuk seluruh aplikasi ----------
// Daftar bawaan browser untuk <select> dan <input list="…"> (datalist) tampilannya
// tidak bisa diatur dan berbeda tiap perangkat. Komponen ini dipasang sekali di App dan
// menggantikan daftar bawaan itu dengan daftar yang serasi dengan tampilan aplikasi.
//
// - Tidak perlu mengubah form: tetap tulis <select> / <input list> biasa. Nilai, required,
//   disabled, dan onChange React tetap jalan seperti biasa.
// - <select>: dibuka dengan klik mouse atau keyboard (panah, Enter, Spasi). Selama terbuka,
//   ketik untuk mencari. Di HP (sentuh) tetap memakai pemilih bawaan HP yang memang nyaman.
// - <input list>: daftar saran muncul saat kolom diklik atau diketik, tersaring sesuai ketikan.
// - Tambahkan atribut data-native pada elemen bila ingin tetap memakai daftar bawaan.

const isSelect = (el) => el instanceof HTMLSelectElement && !el.multiple && !(el.size > 1)
const comboOf = (el) => el instanceof HTMLInputElement && (el.getAttribute('list') || el.dataset.list) ? el : null
const usable = (el) => el && !el.disabled && !el.readOnly && !el.hasAttribute('data-native')

// Datalist bawaan dimatikan dengan memindahkan atribut list ke data-list
function claimCombo(el) {
  const id = el.getAttribute('list')
  if (id) { el.dataset.list = id; el.removeAttribute('list') }
  return el.dataset.list
}

function readItems(el, kind) {
  if (kind === 'select') {
    return [...el.options].filter((o) => !o.hidden).map((o) => ({
      value: o.value, label: o.text, disabled: o.disabled,
      group: o.parentElement?.tagName === 'OPTGROUP' ? o.parentElement.label : '',
      placeholder: o.value === '',
    }))
  }
  const list = document.getElementById(claimCombo(el))
  if (!list) return []
  const seen = new Set()
  return [...list.querySelectorAll('option')].map((o) => ({ value: o.value, label: o.label || o.value, disabled: o.disabled }))
    .filter((x) => x.value && !seen.has(x.value) && seen.add(x.value))
}

function filterItems(items, query) {
  const q = query.trim().toLowerCase()
  if (!q) return items
  return items.filter((x) => x.label.toLowerCase().includes(q) || x.value.toLowerCase().includes(q))
}

function setNativeValue(el, value) {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value)
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
}

const firstEnabled = (list, from, step) => {
  for (let i = from; i >= 0 && i < list.length; i += step) if (!list[i].disabled) return i
  return -1
}

export function DropdownHost() {
  const [st, setSt] = useState(null) // { el, kind, items, query, active }
  const stRef = useRef(null)
  const popRef = useRef(null)
  const lastTouch = useRef(0)
  stRef.current = st

  useEffect(() => {
    const close = () => setSt(null)

    function open(el, kind, query = '') {
      const items = readItems(el, kind)
      if (!items.length) return setSt(null)
      const shown = filterItems(items, query)
      const cur = kind === 'select' ? shown.findIndex((x) => x.value === el.value) : -1
      setSt({ el, kind, items, query, active: cur >= 0 ? cur : kind === 'select' ? firstEnabled(shown, 0, 1) : -1 })
    }

    const onTouch = () => { lastTouch.current = Date.now() }

    function onMouseDown(e) {
      const s = stRef.current
      if (s && popRef.current?.contains(e.target)) return
      const t = e.target
      if (e.button !== 0) { if (s) close(); return }
      if (isSelect(t) && usable(t)) {
        if (Date.now() - lastTouch.current < 1000) return // HP: pemilih bawaan
        e.preventDefault()
        t.focus()
        if (s?.el === t) close()
        else open(t, 'select')
        return
      }
      const c = comboOf(t)
      if (c && usable(c)) {
        claimCombo(c)
        if (s?.el !== c) open(c, 'combo')
        return
      }
      if (s) close()
    }

    function onFocusIn(e) {
      const c = comboOf(e.target)
      if (c) claimCombo(c)
    }

    function onFocusOut(e) {
      const s = stRef.current
      if (s && e.target === s.el) close()
    }

    function onInput(e) {
      const c = comboOf(e.target)
      if (!c || !usable(c)) return
      const s = stRef.current
      if (s?.el === c && e.isTrusted === false) return // nilai dari pilihan kita sendiri
      open(c, 'combo', c.value)
    }

    function onKeyDown(e) {
      const s = stRef.current
      const t = e.target
      if (!s || s.el !== t) {
        if (isSelect(t) && usable(t) && !e.ctrlKey && !e.metaKey &&
            (['ArrowDown', 'ArrowUp', 'Enter', ' ', 'F4'].includes(e.key))) {
          e.preventDefault()
          open(t, 'select')
        } else if (comboOf(t) && usable(t) && e.key === 'ArrowDown' && !e.altKey) {
          e.preventDefault()
          claimCombo(t)
          open(t, 'combo')
        }
        return
      }
      const shown = filterItems(s.items, s.query)
      const stop = () => { e.preventDefault(); e.stopPropagation() }
      if (e.key === 'Escape') { stop(); return close() }
      if (e.key === 'Tab') return close()
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        stop()
        const step = e.key === 'ArrowDown' ? 1 : -1
        let i = firstEnabled(shown, s.active + step, step)
        if (i < 0) i = s.active
        return setSt({ ...s, active: i })
      }
      if (e.key === 'Home' || e.key === 'End') {
        if (s.kind === 'combo') return
        stop()
        return setSt({ ...s, active: e.key === 'Home' ? firstEnabled(shown, 0, 1) : firstEnabled(shown, shown.length - 1, -1) })
      }
      if (e.key === 'Enter' || (e.key === ' ' && s.kind === 'select' && !s.query)) {
        const it = shown[s.active]
        if (it && !it.disabled) { stop(); pick(s, it) }
        else if (s.kind === 'select') { stop(); close() }
        else close()
        return
      }
      if (s.kind === 'select') {
        // Ketik untuk mencari di daftar
        let q = null
        if (e.key === 'Backspace') q = s.query.slice(0, -1)
        else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) q = s.query + e.key
        if (q === null) return
        stop()
        const next = filterItems(s.items, q)
        const cur = next.findIndex((x) => x.value === s.el.value && !x.disabled)
        setSt({ ...s, query: q, active: cur >= 0 ? cur : firstEnabled(next, 0, 1) })
      }
    }

    function onResize() { if (stRef.current) setSt({ ...stRef.current }) }
    function onScroll(e) {
      const s = stRef.current
      if (!s || popRef.current?.contains(e.target)) return
      setSt({ ...s })
    }

    document.addEventListener('touchstart', onTouch, { capture: true, passive: true })
    document.addEventListener('mousedown', onMouseDown, true)
    document.addEventListener('focusin', onFocusIn, true)
    document.addEventListener('focusout', onFocusOut, true)
    document.addEventListener('input', onInput, true)
    document.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('resize', onResize)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('touchstart', onTouch, { capture: true })
      document.removeEventListener('mousedown', onMouseDown, true)
      document.removeEventListener('focusin', onFocusIn, true)
      document.removeEventListener('focusout', onFocusOut, true)
      document.removeEventListener('input', onInput, true)
      document.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('resize', onResize)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [])

  function pick(s, it) {
    setSt(null)
    if (s.el.value !== it.value) setNativeValue(s.el, it.value)
  }

  // Tutup bila kolomnya hilang atau dinonaktifkan
  useEffect(() => {
    if (st && (!st.el.isConnected || !usable(st.el))) setSt(null)
  })

  if (!st || !st.el.isConnected) return null
  const shown = filterItems(st.items, st.query)
  if (st.kind === 'combo' && !shown.length) return null
  return createPortal(<Menu st={st} shown={shown} popRef={popRef} onPick={(it) => pick(st, it)}
    onHover={(i) => i !== st.active && setSt({ ...st, active: i, hover: true })} />, document.body)
}

function Menu({ st, shown, popRef, onPick, onHover }) {
  const [pos, setPos] = useState(null)
  const listRef = useRef(null)

  useLayoutEffect(() => {
    const r = st.el.getBoundingClientRect()
    const vw = window.innerWidth, vh = window.innerHeight
    const gap = 6, margin = 8
    const below = vh - r.bottom - gap - margin
    const above = r.top - gap - margin
    const up = below < 220 && above > below
    const maxHeight = Math.max(120, Math.min(340, up ? above : below))
    const width = Math.min(Math.max(r.width, 200), 440, vw - margin * 2)
    const left = Math.min(Math.max(margin, r.left), vw - width - margin)
    setPos(up ? { left, width, maxHeight, bottom: vh - r.top + gap, up } : { left, width, maxHeight, top: r.bottom + gap, up })
  }, [st])

  useLayoutEffect(() => {
    if (st.hover) return // jangan menggulung daftar saat mouse bergerak
    const el = listRef.current?.querySelector('[data-active]')
    el?.scrollIntoView({ block: 'nearest' })
  }, [st.active, st.query, st.hover, pos])

  const selected = st.el.value
  let lastGroup = ''
  return (
    <div ref={popRef} className={'dd-pop' + (pos?.up ? ' dd-up' : '')} onMouseDown={(e) => e.preventDefault()}
      style={pos ? { left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom } : { visibility: 'hidden' }}>
      {st.kind === 'select' && st.query && <div className="dd-query">Cari: <b>{st.query}</b></div>}
      <ul ref={listRef} className="dd-list" role="listbox" style={{ maxHeight: pos?.maxHeight }}>
        {shown.map((it, i) => {
          const head = it.group && it.group !== lastGroup ? it.group : null
          lastGroup = it.group || ''
          const isSel = st.kind === 'select' ? it.value === selected : it.value.toLowerCase() === selected.trim().toLowerCase()
          return (
            <li key={it.value + '|' + i} role="presentation">
              {head && <div className="dd-group">{head}</div>}
              <div role="option" aria-selected={isSel} aria-disabled={it.disabled || undefined}
                className={'dd-opt' + (isSel ? ' is-sel' : '') + (it.placeholder ? ' is-ph' : '') + (it.disabled ? ' is-dis' : '')}
                data-active={i === st.active ? '' : undefined}
                onMouseMove={() => !it.disabled && onHover(i)}
                onClick={() => !it.disabled && onPick(it)}>
                <span className="dd-label">{it.label || '\u00a0'}</span>
                {isSel && <Check size={15} strokeWidth={2} className="dd-check" />}
              </div>
            </li>
          )
        })}
        {!shown.length && <li className="dd-empty">Tidak ada yang cocok</li>}
      </ul>
    </div>
  )
}
