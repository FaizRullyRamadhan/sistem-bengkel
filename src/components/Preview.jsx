import { useEffect, useState } from 'react'
import { useAuth } from '../lib/auth'
import { num, rupiah, tanggalJam } from '../lib/format'
import { downloadXlsx } from '../lib/xlsx'
import { Modal, Empty } from './ui'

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
    return d.toLocaleDateString('id-ID', { day: '2-digit', month: '2-digit', year: 'numeric' })
  }
  return String(v)
}

// Unduh laporan (format sama dengan ReportPreview) langsung sebagai file Excel .xlsx
export function downloadReportXlsx({ title, subtitle, fileName, columns, rows, totals }, company) {
  const cols = columns.filter((c) => !c.screenOnly)
  const pick = (r) => columns.map((c, i) => [c, r[i]]).filter(([c]) => !c.screenOnly)
    .map(([c, v]) => (c.type === 'date' ? fmtCell(c, v) : v))
  downloadXlsx(fileName, {
    name: title,
    title: [company, title].filter(Boolean).join(' — '),
    subtitle,
    columns: cols.map((c) => ({ label: c.label, type: c.type === 'date' ? 'text' : c.type })),
    rows: rows.map(pick),
    totals: totals ? pick(totals) : null,
  })
}

// Dua tombol laporan: "Cetak" (pratinjau, bisa simpan PDF) dan "Excel" (langsung unduh .xlsx).
//   report: objek laporan { title, subtitle, fileName, columns, rows, totals } atau fungsi yang mengembalikannya
//   (fungsi dipanggil hanya saat tombol ditekan, jadi data besar tidak disusun di setiap render).
export function ReportButtons({ report, label = '', disabled }) {
  const { branch } = useAuth()
  const [open, setOpen] = useState(null)
  const get = () => (typeof report === 'function' ? report() : report)
  const company = branch?.company_name || branch?.name || ''
  return (
    <>
      <button className="btn btn-sm" disabled={disabled} onClick={() => setOpen(get())}>Cetak{label && ' ' + label}</button>
      <button className="btn btn-sm btn-excel" disabled={disabled} onClick={() => downloadReportXlsx(get(), company)}>Excel{label && ' ' + label}</button>
      {open && <ReportPreview {...open} onClose={() => setOpen(null)} />}
    </>
  )
}

// Pratinjau laporan berbentuk tabel, bisa dicetak / disimpan PDF atau diunduh sebagai Excel.
//   columns: [{ label, type: 'text' | 'money' | 'number' | 'date', excelOnly, screenOnly }]
//   rows: array of array (nilai mentah, urut sesuai columns)
//   totals: array (opsional) baris total
export function ReportPreview({ title, subtitle, fileName, columns, rows, totals, onClose }) {
  const { branch } = useAuth()
  const [printedAt] = useState(() => new Date().toISOString())
  const shownCols = columns.map((c, i) => ({ ...c, i })).filter((c) => !c.excelOnly)
  const company = branch?.company_name || branch?.name || ''

  const excel = () => downloadReportXlsx({ title, subtitle, fileName, columns, rows, totals }, company)

  return (
    <PrintPreview title={'Pratinjau: ' + title} docTitle={fileName} onClose={onClose} wide={shownCols.length > 6}
      actions={<button className="btn" onClick={excel} disabled={!rows.length}>Unduh Excel</button>}>
      <div className={'doc rep-doc' + (shownCols.length > 6 ? ' rep-landscape' : '')}>
        <div className="rep-head">
          <div>
            <div className="small">{company}</div>
            <h1>{title}</h1>
            {subtitle && <div className="small">{subtitle}</div>}
          </div>
          <div className="small r">Dicetak {tanggalJam(printedAt)}</div>
        </div>
        {!rows.length ? <Empty>Tidak ada data.</Empty> : (
          <table className="doc-table rep">
            <thead><tr><th>#</th>{shownCols.map((c) => <th key={c.i} className={c.type === 'money' || c.type === 'number' ? 'r' : ''}>{c.label}</th>)}</tr></thead>
            <tbody>
              {rows.map((r, n) => (
                <tr key={n}><td>{n + 1}</td>{shownCols.map((c) => (
                  <td key={c.i} className={c.type === 'money' || c.type === 'number' || c.type === 'date' ? (c.type === 'date' ? 'nowrap' : 'r nowrap') : ''}>{fmtCell(c, r[c.i])}</td>
                ))}</tr>
              ))}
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
