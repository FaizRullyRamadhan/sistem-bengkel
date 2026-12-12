import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { Loading } from './ui'
import { PrintPreview } from './Preview'
import { estimateGroups, partNo } from './ItemPickers'
import { useLetterheads, resolveLetterhead, LetterheadOptions } from '../lib/letterhead'
import { downloadEstimateTemplate } from '../lib/estimateXlsx'

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI']
const angka = (n) => Math.round(Number(n || 0)).toLocaleString('id-ID')
const tglPanjang = (d) => (d ? new Date(String(d).slice(0, 10) + 'T00:00:00').toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }) : '')

const EST_SELECT = `*, branch:branches(*), vehicle:vehicles(*), customer:customers!estimates_customer_id_fkey(*),
  insurer:customers!estimates_insurer_id_fkey(name), work_order:work_orders!estimates_work_order_id_fkey(spk_number),
  estimate_items(*, part:parts(code))`

export async function fetchEstimate(id) {
  const { data, error } = await supabase.from('estimates').select(EST_SELECT).eq('id', id).single()
  if (error) throw error
  return data
}

const estFileName = (d) => 'ESTIMASI ' + (d.vehicle?.plate_number || d.number) + (d.revision > 0 ? ' Rev ' + d.revision : '')

// Unduh estimasi sebagai Excel dengan format surat estimasi bengkel (lihat lib/estimateXlsx.js).
//   kop: kop surat terpilih (resolveLetterhead), signer: penandatangan (opsional)
export function downloadEstimateXlsx(d, kop, signer) {
  const items = [...(d.estimate_items || [])].sort((a, b) => a.sort_order - b.sort_order)
  const groups = estimateGroups(items).filter((g) => g.items.length)
  return downloadEstimateTemplate({ d, groups, kop, signer, fileName: estFileName(d) })
}

// Penandatangan aktif cabang; yang default dipilih lebih dulu
export async function fetchSigners(branchId) {
  const { data } = await supabase.from('invoice_signers').select('*').eq('branch_id', branchId).eq('is_active', true).order('sort_order')
  return data || []
}

// Pratinjau & cetak estimasi (pop-up), mengikuti format surat estimasi perbaikan PT. 217 Autoworks Indonesia:
// kop, tujuan surat, data kendaraan, lalu rincian I part kabin, II part boks, III jasa kabin, IV jasa boks.
export default function EstimatePreview({ id, onClose }) {
  const [d, setD] = useState(null)
  const [kopId, setKopId] = useState('')
  const [signers, setSigners] = useState([])
  const [signerId, setSignerId] = useState('')
  const [xlsBusy, setXlsBusy] = useState(false)
  const kops = useLetterheads(d?.branch_id)
  useEffect(() => {
    supabase.from('estimates').select(EST_SELECT)
      .eq('id', id).single().then(async ({ data }) => {
        setD(data); setKopId(data?.letterhead_id || '')
        if (!data) return
        const s = await fetchSigners(data.branch_id)
        setSigners(s)
        setSignerId(s.find((x) => x.is_default)?.id || '')
      })
  }, [id])
  if (!d || !kops) return <PrintPreview title="Pratinjau estimasi" onClose={onClose}><Loading /></PrintPreview>

  const items = (d.estimate_items || []).sort((a, b) => a.sort_order - b.sort_order)
  const groups = estimateGroups(items).filter((g) => g.items.length).map((g, n) => ({ ...g, no: ROMAN[n] }))
  const kop = resolveLetterhead(kops, kopId, d.branch)
  const company = kop.company_name || d.branch?.name
  const signer = signers.find((s) => s.id === signerId)
  const sum = (arr) => arr.reduce((s, i) => s + Number(i.line_total), 0)
  const v = d.vehicle || {}
  async function excel() {
    setXlsBusy(true)
    try { await downloadEstimateXlsx(d, kop, signer) } finally { setXlsBusy(false) }
  }
  const owner = d.insured_name || d.customer?.name
  const vehicleRows = [
    ['NOPOL / Nama Pemilik', [v.plate_number, owner].filter(Boolean).join(' / ')],
    ['No.Rangka / No.Mesin', [v.chassis_number, v.engine_number].filter(Boolean).join(' / ')],
    ['Merk & Type Kendaraan', [v.brand, v.model].filter(Boolean).join(' / ')],
    ['No. Polis / Surveyor', ''],
    ['OR/DP(Pribadi)', ''],
    ['NO SPK/REG/REF/LKS', d.work_order?.spk_number || ''],
    ['Nomor LK', ''],
  ]

  return (
    <PrintPreview title="Pratinjau estimasi" docTitle={estFileName(d)} onClose={onClose}
      actions={<button className="btn btn-excel" disabled={xlsBusy} onClick={excel}>{xlsBusy ? 'Menyiapkan…' : 'Unduh Excel'}</button>}
      toolbar={<>
        {kops.length > 1 && (
          <label className="row gap small">Kop
            <select value={kopId || kop.id || ''} onChange={(e) => setKopId(e.target.value)}>
              <LetterheadOptions rows={kops} value={kopId} />
            </select>
          </label>
        )}
        {signers.length > 0 && (
          <label className="row gap small">Penandatangan
            <select value={signerId} onChange={(e) => setSignerId(e.target.value)}>
              <option value="">—</option>
              {signers.map((s) => <option key={s.id} value={s.id}>{s.name}{s.title ? ' · ' + s.title : ''}</option>)}
            </select>
          </label>
        )}
      </>}>
      <div className="est-doc">
        <header className="est-head">
          <div className="est-logo">{kop.logo_url && <img src={kop.logo_url} alt="" />}</div>
          <div className="est-company">
            <div className="est-company-name">{company}</div>
            {kop.address && <div>Alamat : {kop.address}{kop.postal_code ? ' ' + kop.postal_code : ''}</div>}
            {kop.email && <div>Email : {kop.email}</div>}
            {kop.phone && <div>No. HP : {kop.phone}</div>}
          </div>
        </header>

        <div className="est-letter">
          <div>
            <div>{kop.city ? kop.city + ', ' : ''}{tglPanjang(d.estimate_date)}</div>
            <div>Kepada Yth.</div>
            <div>{d.insurer?.name || d.customer?.name}</div>
          </div>
          <table className="est-kv">
            <tbody>
              <tr><td>Nomor</td><td>:</td><td>{d.number}{d.revision > 0 && ` (Revisi ${d.revision})`}</td></tr>
              <tr><td>Perihal</td><td>:</td><td>ESTIMASI PERBAIKAN</td></tr>
              <tr><td>Lampiran</td><td>:</td><td>- - -</td></tr>
            </tbody>
          </table>
        </div>

        <div className="est-label">UNTUK KENDARAAN :</div>
        <table className="est-kv est-vehicle">
          <tbody>
            {vehicleRows.map(([k, val]) => <tr key={k}><td>{k}</td><td>:</td><td>{val}</td></tr>)}
          </tbody>
        </table>

        <p className="est-intro">Bersama surat ini kami kirimkan perincian biaya perbaikan kendaraan sebagai berikut :</p>

        <table className="est-items">
          <colgroup><col className="c-no" /><col className="c-qty" /><col /><col className="c-code" /><col className="c-price" /><col className="c-disc" /><col className="c-total" /></colgroup>
          {groups.map((g) => (
            <tbody key={g.key}>
              <tr className="est-sec"><td colSpan={7}>{g.title} :</td></tr>
              {g.items.map((i, n) => (
                <tr key={i.id}>
                  <td>{g.no}.{n + 1}</td>
                  <td className="c">{angka(i.qty)}</td>
                  <td>{i.description}</td>
                  <td>{i.item_type === 'sparepart' ? (partNo(i) || i.unit || '') : ''}</td>
                  <td className="r">{angka(i.unit_price)}</td>
                  <td className="c">{Number(i.discount_percent) ? angka(i.discount_percent) + '%' : ''}</td>
                  <td className="r">{angka(i.line_total)}</td>
                </tr>
              ))}
              <tr className="est-rule"><td colSpan={7} /></tr>
              <tr className="est-sub"><td colSpan={5} /><td className="r nowrap">SUBTOTAL {g.no}</td><td className="r">{angka(sum(g.items))}</td></tr>
            </tbody>
          ))}
        </table>
        {!groups.length && <p className="small">Belum ada rincian.</p>}

        <div className="est-bottom">
          <div className="est-note">
            <b>Note : Estimasi ini hanya mencakup kerusakan fisik luar yang terlihat secara visual, Untuk sparepart bagian dalam atau sparepart yang sulit terlihat diperlukan proses pembongkaran terlebih dahulu.</b>
            {d.complaint && <div className="est-extra">Keluhan: {d.complaint}</div>}
            {d.notes && <div className="est-extra">Catatan: {d.notes}</div>}
          </div>
          <table className="est-totals">
            <tbody>
              <tr><td>SUBTOTAL {groups.map((g) => g.no).join(', ')}</td><td className="r">{angka(d.subtotal)}</td></tr>
              {Number(d.discount_total) > 0 && <tr><td>DISKON</td><td className="r">- {angka(d.discount_total)}</td></tr>}
              <tr><td>PPN</td><td className="r">-</td></tr>
              <tr className="est-grand"><td>GRAND TOTAL</td><td className="r">{angka(d.total)}</td></tr>
            </tbody>
          </table>
        </div>

        <div className="est-sign">
          <div>{company}</div>
          <div className="est-sign-space" />
          <div>({signer ? signer.name.toUpperCase() : '...........................'})</div>
          {signer?.title && <div className="small">{signer.title}</div>}
        </div>
      </div>
    </PrintPreview>
  )
}
