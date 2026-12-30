import { useEffect, useState } from 'react'
import { useAuth } from '../lib/auth'
import { num, rupiah, tanggalJam } from '../lib/format'
import { downloadXlsx } from '../lib/xlsx'
import { loadLetterheads, letterheadForWorkOrders, resolveLetterhead, defaultLetterhead, letterheadLines, LetterheadOptions } from '../lib/letterhead'
import { Modal, Empty, Field } from './ui'

// Pratinjau cetak dalam pop-up (tidak membuka halaman baru).
// Tombol "Cetak / Simpan PDF" hanya mencetak isi pratinjau ini.
export function PrintPreview({ title, docTitle, onClose, toolbar, actions, note, wide, children }) {
  useEffect(() => {
    document.body.classList.add('has-preview')
    return () => document.body.classList.remove('has-preview')
  }, [])

  function print() {
    // Nama file PDF bawaan browser diambil dari judul halaman
    const old = document.title
    if (docTitle) document.title = docTitle.replace(/[\\/:*?"<>|]/g, '-')
    const restore = () => { document.title = old; window.removeEventListener('afterprint', restore) }
    window.addEventListener('afterprint', restore)
    window.print()
  }

  return (
    <Modal title={title} size={wide ? 'docwide' : 'doc'} className="print-host" onClose={onClose}
      footer={<>
        <span className="muted small grow preview-note">{note ?? 'Untuk PDF, pilih "Save as PDF" / "Simpan sebagai PDF" di jendela cetak.'}</span>
        <button className="btn" onClick={onClose}>Tutup</button>
        {actions}
        <button className="btn btn-primary" onClick={print}>Cetak / Simpan PDF</button>
      </>}>
      {toolbar && <div className="preview-toolbar no-print">{toolbar}</div>}
      <div className="preview-sheet">{children}</div>
    </Modal>
  )
}

// Format nilai sel untuk tampilan cetak (layar / PDF)
function fmtCell(c, v) {
  if (v === null || v === undefined || v === '') return ''
  if (c.type === 'money') return rupiah(v)
  if (c.type === 'number') return num(v)
  if (c.type === 'date') {
    // Tanggal saja (2026-12-01) dibaca sebagai tanggal lokal; timestamp (created_at dll.) diubah ke jam lokal dulu
    const str = String(v)
    const d = str.length <= 10 ? new Date(str + 'T00:00:00') : new Date(str)
    if (Number.isNaN(d.getTime())) return str // bukan tanggal, mis. tulisan "TOTAL" di baris total
    return d.toLocaleDateString('id-ID', { day: '2-digit', month: '2-digit', year: 'numeric' })
  }
  return String(v)
}

// Unduh laporan (format sama dengan ReportPreview) langsung sebagai file Excel .xlsx, dengan kop surat di atasnya.
export function downloadReportXlsx({ title, subtitle, fileName, columns, rows, totals }, kop) {
  const cols = columns.filter((c) => !c.screenOnly)
  const pick = (r) => columns.map((c, i) => [c, r[i]]).filter(([c]) => !c.screenOnly)
    .map(([c, v]) => (c.type === 'date' ? fmtCell(c, v) : v))
  downloadXlsx(fileName, {
    name: title,
    header: kop ? letterheadLines(kop) : null,
    title,
    subtitle,
    columns: cols.map((c) => ({ label: c.label, type: c.type === 'date' ? 'text' : c.type })),
    rows: rows.map((r) => (Array.isArray(r) ? pick(r) : { bold: r.bold, cells: pick(r.cells) })),
    totals: totals ? pick(totals) : null,
  })
}

// Kop terakhir yang dipilih untuk laporan, diingat per cabang di perangkat ini.
const savedKey = (branchId) => 'kop_laporan_' + branchId
const activeKops = (kops) => (kops || []).filter((l) => l.is_active)
function initialKopId(kops, branchId) {
  let saved = ''
  try { saved = localStorage.getItem(savedKey(branchId)) || '' } catch { /* abaikan */ }
  return activeKops(kops).some((l) => l.id === saved) ? saved : defaultLetterhead(kops)?.id || ''
}
function rememberKop(branchId, id) {
  try { if (id) localStorage.setItem(savedKey(branchId), id) } catch { /* abaikan */ }
}

// Dua tombol laporan: "Cetak" (pratinjau, bisa simpan PDF) dan "Excel" (langsung unduh .xlsx).
//   report: objek laporan { title, subtitle, fileName, columns, rows, totals, workOrderIds } atau fungsi yang mengembalikannya
//   (fungsi dipanggil hanya saat tombol ditekan, jadi data besar tidak disusun di setiap render).
//   Kop surat:
//   - laporan satu kendaraan (isi workOrderIds): otomatis pakai kop yang dipakai estimasi/invoice kendaraan itu.
//   - laporan banyak kendaraan: kalau kop aktif lebih dari satu, pengguna memilih kop dulu.
export function ReportButtons({ report, label = '', disabled }) {
  const { branch } = useAuth()
  const [open, setOpen] = useState(null)
  const [pickExcel, setPickExcel] = useState(null)
  const [busy, setBusy] = useState(false)

  async function prepare() {
    const rep = typeof report === 'function' ? report() : report
    const kops = await loadLetterheads(branch?.id)
    const fixedId = rep.workOrderIds ? await letterheadForWorkOrders(rep.workOrderIds) : null
    const fixed = Boolean(rep.workOrderIds)
    const kopId = fixed ? fixedId || defaultLetterhead(kops)?.id || '' : initialKopId(kops, branch?.id)
    return { rep, kops, kopId, fixed }
  }
  async function run(fn) {
    setBusy(true)
    try { fn(await prepare()) } finally { setBusy(false) }
  }
  const openPreview = () => run((p) => setOpen(p))
  const excel = () => run((p) => {
    if (!p.fixed && activeKops(p.kops).length > 1) return setPickExcel(p)
    downloadReportXlsx(p.rep, resolveLetterhead(p.kops, p.kopId, branch))
  })

  return (
    <>
      <button className="btn btn-sm" disabled={disabled || busy} onClick={openPreview}>Cetak{label && ' ' + label}</button>
      <button className="btn btn-sm btn-excel" disabled={disabled || busy} onClick={excel}>Excel{label && ' ' + label}</button>
      {open && <ReportPreview {...open.rep} kops={open.kops} kopId={open.kopId} fixedKop={open.fixed} onClose={() => setOpen(null)} />}
      {pickExcel && <ExcelKopPicker {...pickExcel} onClose={() => setPickExcel(null)} />}
    </>
  )
}

// Pilih kop surat dulu sebelum unduh Excel (laporan banyak kendaraan, kop aktif lebih dari satu).
function ExcelKopPicker({ rep, kops, kopId, onClose }) {
  const { branch } = useAuth()
  const [id, setId] = useState(kopId)
  function download() {
    rememberKop(branch?.id, id)
    downloadReportXlsx(rep, resolveLetterhead(kops, id, branch))
    onClose()
  }
  return (
    <Modal title={'Unduh Excel: ' + rep.title} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Batal</button><button className="btn btn-primary btn-excel" onClick={download}>Unduh Excel</button></>}>
      <Field label="Pakai kop surat" hint="Nama perusahaan, alamat, dan kontak dari kop ini ditulis di bagian atas file Excel.">
        <select value={id} onChange={(e) => setId(e.target.value)} autoFocus>
          <LetterheadOptions rows={kops} value={id} />
        </select>
      </Field>
    </Modal>
  )
}

// Kop surat di atas laporan cetak: logo, nama perusahaan, alamat, kontak.
function ReportKop({ kop }) {
  const addr = [kop.address, kop.postal_code, kop.city].filter(Boolean).join(', ')
  const contact = [kop.phone && 'No. HP: ' + kop.phone, kop.email && 'Email: ' + kop.email].filter(Boolean).join(' · ')
  return (
    <header className="rep-kop">
      {kop.logo_url && <div className="rep-kop-logo"><img src={kop.logo_url} alt="" /></div>}
      <div className="rep-kop-text">
        <div className="rep-kop-name">{kop.company_name}</div>
        {addr && <div>{addr}</div>}
        {contact && <div>{contact}</div>}
      </div>
    </header>
  )
}

// Pratinjau laporan berbentuk tabel, bisa dicetak / disimpan PDF atau diunduh sebagai Excel.
//   columns: [{ label, type: 'text' | 'money' | 'number' | 'date', excelOnly, screenOnly }]
//   rows: array of array (nilai mentah, urut sesuai columns)
//   totals: array (opsional) baris total
//   kops / kopId: kop surat cabang & kop yang dipakai; fixedKop = kop ikut kendaraan (tidak bisa diganti)
export function ReportPreview({ title, subtitle, fileName, columns, rows, totals, kops, kopId, fixedKop, onClose }) {
  const { branch } = useAuth()
  const [printedAt] = useState(() => new Date().toISOString())
  const [id, setId] = useState(kopId || '')
  const shownCols = columns.map((c, i) => ({ ...c, i })).filter((c) => !c.excelOnly)
  const kop = resolveLetterhead(kops, id, branch)
  const canPick = !fixedKop && activeKops(kops).length > 1
  const pick = (v) => { setId(v); rememberKop(branch?.id, v) }

  const excel = () => downloadReportXlsx({ title, subtitle, fileName, columns, rows, totals }, kop)

  return (
    <PrintPreview title={'Pratinjau: ' + title} docTitle={fileName} onClose={onClose} wide={shownCols.length > 6}
      toolbar={canPick ? (
        <label className="row gap small">Kop surat
          <select value={id} onChange={(e) => pick(e.target.value)}><LetterheadOptions rows={kops} value={id} /></select>
        </label>
      ) : fixedKop && kop.company_name ? <span className="small muted">Kop surat mengikuti estimasi kendaraan ini: <b>{kop.company_name}</b></span> : null}
      actions={<button className="btn" onClick={excel} disabled={!rows.length}>Unduh Excel</button>}>
      <div className={'doc rep-doc' + (shownCols.length > 6 ? ' rep-landscape' : '')}>
        {kop.company_name && <ReportKop kop={kop} />}
        <div className="rep-head">
          <div>
            <h1>{title}</h1>
            {subtitle && <div className="small">{subtitle}</div>}
          </div>
          <div className="small r">Dicetak {tanggalJam(printedAt)}</div>
        </div>
        {!rows.length ? <Empty>Tidak ada data.</Empty> : (
          <table className="doc-table rep">
            <thead><tr><th>No</th>{shownCols.map((c) => <th key={c.i} className={c.type === 'money' || c.type === 'number' ? 'r' : ''}>{c.label}</th>)}</tr></thead>
            <tbody>
              {rows.map((x, n) => {
                // baris biasa = array nilai; { cells, bold } = baris judul bagian / subtotal (tanpa nomor)
                const r = Array.isArray(x) ? x : x.cells
                return (
                  <tr key={n} className={Array.isArray(x) || !x.bold ? '' : 'sub'}><td>{Array.isArray(x) ? n + 1 - rows.slice(0, n).filter((y) => !Array.isArray(y)).length : ''}</td>{shownCols.map((c) => (
                    <td key={c.i} className={c.type === 'money' || c.type === 'number' || c.type === 'date' ? (c.type === 'date' ? 'nowrap' : 'r nowrap') : ''}>{fmtCell(c, r[c.i])}</td>
                  ))}</tr>
                )
              })}
              {totals && (
                <tr className="total"><td />{shownCols.map((c) => (
                  <td key={c.i} className={c.type === 'money' || c.type === 'number' ? 'r nowrap' : ''}>{fmtCell(c, totals[c.i])}</td>
                ))}</tr>
              )}
            </tbody>
          </table>
        )}
      </div>
    </PrintPreview>
  )
}
