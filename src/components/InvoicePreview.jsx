import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { terbilang } from '../lib/terbilang'
import { Loading } from './ui'
import { PrintPreview } from './Preview'
import { fetchInvoice } from '../pages/InvoiceEdit'
import { useLetterheads, resolveLetterhead, LetterheadOptions } from '../lib/letterhead'

const rp2 = (n) => Number(n || 0).toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
// "SPK2616840" tetap, "2616840" menjadi "SPK 2616840"
const spkLabel = (s) => (!s ? 'SPK' : /^spk/i.test(s.trim()) ? s.trim() : 'SPK ' + s.trim())
const tglPanjang = (d) => (d ? new Date(d + 'T00:00:00').toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }) : '')

// Pratinjau & cetak invoice (pop-up) mengikuti tata letak invoice PT. 217 Autoworks Indonesia (A4).
export default function InvoicePreview({ id, onClose }) {
  const [inv, setInv] = useState(null)
  const [branch, setBranch] = useState(null)
  const [signers, setSigners] = useState([])
  const [defs, setDefs] = useState([])
  const [signerId, setSignerId] = useState('')
  const [show, setShow] = useState([])
  const [kopId, setKopId] = useState('')
  const kops = useLetterheads(inv?.branch_id)

  useEffect(() => {
    fetchInvoice(id).then(async ({ data }) => {
      if (!data) return
      setInv(data); setSignerId(data.signer_id || ''); setShow(data.extra_show || []); setKopId(data.letterhead_id || '')
      const [b, s, d] = await Promise.all([
        supabase.from('branches').select('*').eq('id', data.branch_id).single(),
        supabase.from('invoice_signers').select('*').eq('branch_id', data.branch_id).eq('is_active', true).order('sort_order'),
        supabase.from('invoice_field_defs').select('*').eq('branch_id', data.branch_id).order('sort_order'),
      ])
      setBranch(b.data); setSigners(s.data || []); setDefs(d.data || [])
    })
  }, [id])

  const title = inv?.status === 'draf' ? 'Pratinjau invoice (draf)' : 'Pratinjau invoice'
  if (!inv || !branch || !kops) return <PrintPreview title={title} onClose={onClose}><Loading /></PrintPreview>
  const signer = signers.find((s) => s.id === signerId) || inv.signer
  const kop = resolveLetterhead(kops, kopId, branch)
  const company = kop.company_name || branch.name
  const lines = []
  if (inv.kind === 'own_risk') {
    const spk = inv.extra_fields?.no_spk
    lines.push(['Own Risk' + (spk ? ' ' + spkLabel(spk) : ''), inv.own_risk_amount])
  } else {
    for (const x of (inv.invoice_work_orders || []).sort((a, b) => a.sort_order - b.sort_order)) {
      lines.push(['Biaya Perbaikan ' + spkLabel(x.spk_number), x.amount])
    }
    if (inv.kind === 'asuransi' && Number(inv.own_risk_amount) > 0) lines.push(['Own Risk (ditagih ke tertanggung)', -Number(inv.own_risk_amount)])
  }
  const shownDefs = defs.filter((d) => show.includes(d.field_key) && inv.extra_fields?.[d.field_key])
  const toggle = (k) => setShow(show.includes(k) ? show.filter((x) => x !== k) : [...show, k])

  return (
    <PrintPreview title={title} docTitle={inv.number || 'Invoice ' + (inv.plate_number || '')} onClose={onClose}
      toolbar={<>
        {kops.length > 1 && (
          <label className="row gap small">Kop
            <select value={kopId || kop.id || ''} onChange={(e) => setKopId(e.target.value)}>
              <LetterheadOptions rows={kops} value={kopId} />
            </select>
          </label>
        )}
        <label className="row gap small">Penandatangan
          <select value={signerId} onChange={(e) => setSignerId(e.target.value)}>
            <option value="">—</option>
            {signers.map((s) => <option key={s.id} value={s.id}>{s.name}{s.title ? ' · ' + s.title : ''}</option>)}
          </select>
        </label>
        {defs.some((d) => inv.extra_fields?.[d.field_key]) && <span className="small">Tampilkan:</span>}
        {defs.filter((d) => inv.extra_fields?.[d.field_key]).map((d) => (
          <label key={d.id} className="check small"><input type="checkbox" checked={show.includes(d.field_key)} onChange={() => toggle(d.field_key)} /> {d.label}</label>
        ))}
      </>}>
      <div className="inv-doc">
        {inv.status === 'draf' && <div className="inv-watermark">DRAF</div>}
        {inv.status === 'batal' && <div className="inv-watermark">BATAL</div>}
        <div className="inv-frame">
          <header className="inv-head">
            <div className="inv-logo">{kop.logo_url && <img src={kop.logo_url} alt="" />}</div>
            <div className="inv-company">
              <div className="inv-company-name">{company}</div>
              {kop.address && <div>{kop.address}</div>}
              <table className="inv-mini">
                <tbody>
                  {kop.postal_code && <tr><td>Kode Pos</td><td>:</td><td>{kop.postal_code}</td></tr>}
                  {kop.email && <tr><td>Email</td><td>:</td><td>{kop.email}</td></tr>}
                  {kop.phone && <tr><td>No. Hp</td><td>:</td><td>{kop.phone}</td></tr>}
                </tbody>
              </table>
            </div>
          </header>

          <table className="inv-kv inv-kv-top">
            <tbody>
              <tr><td>No. Kwitansi</td><td>:</td><td>{inv.number || (inv.status === 'draf' ? '(nomor diberikan saat terbit)' : inv.external_ref || '-')}</td></tr>
              {shownDefs.map((d) => <tr key={d.id}><td>{d.label}</td><td>:</td><td>{inv.extra_fields[d.field_key]}</td></tr>)}
            </tbody>
          </table>

          <h1 className="inv-title">INVOICE</h1>

          <table className="inv-kv">
            <tbody>
              <tr><td>Telah Diterima Dari</td><td>:</td><td>{inv.bill_to_name}</td></tr>
              <tr><td>Uang Sebesar</td><td>:</td><td>{terbilang(inv.total)}</td></tr>
              <tr><td>Jenis Kendaraan</td><td>:</td><td>{inv.vehicle_desc}</td></tr>
              <tr><td>No Polisi</td><td>:</td><td>{inv.plate_number}</td></tr>
              <tr><td>Biaya Perbaikan</td><td>:</td><td>{inv.repair_description}</td></tr>
            </tbody>
          </table>

          <p className="inv-est"><i>Adapun besar biaya perbaikan sesuai dengan estimasi No. {inv.estimate_ref || '........'}</i></p>

          <table className="inv-cost">
            <tbody>
              {lines.map(([label, amt], i) => (
                <tr key={i}><td className="inv-cost-k">{i === 0 ? 'Biaya' : ''}</td><td>{label}</td><td>:</td><td>Rp</td><td className="r">{Number(amt) < 0 ? '(' + rp2(-amt) + ')' : rp2(amt)}</td></tr>
              ))}
              <tr><td /><td>{inv.other_label ? 'Lain-lain (' + inv.other_label + ')' : 'Lain-lain'}</td><td>:</td><td>{Number(inv.other_amount) ? 'Rp' : ''}</td><td className="r">{Number(inv.other_amount) ? rp2(inv.other_amount) : ''}</td></tr>
              {inv.use_ppn && <tr className="inv-sub"><td /><td>Subtotal</td><td>:</td><td>Rp</td><td className="r">{rp2(inv.dpp)}</td></tr>}
              {inv.use_ppn && <tr><td /><td>PPN {Number(inv.ppn_rate)}%</td><td>:</td><td>Rp</td><td className="r">{rp2(inv.ppn_amount)}</td></tr>}
              <tr className="inv-total"><td /><td>TOTAL</td><td>:</td><td>Rp</td><td className="r">{rp2(inv.total)}</td></tr>
            </tbody>
          </table>

          <div className="inv-bottom">
            <div className="inv-bank">
              {inv.bank ? (
                <>
                  <b>Pembayaran melalui rekening :</b>
                  <table className="inv-mini">
                    <tbody>
                      <tr><td>Nama Bank</td><td>:</td><td>{inv.bank.bank_name}</td></tr>
                      <tr><td>Atas Nama</td><td>:</td><td>{inv.bank.account_name}</td></tr>
                      {inv.bank.bank_branch && <tr><td>Bank Cabang</td><td>:</td><td>{inv.bank.bank_branch}</td></tr>}
                      <tr><td>Nomor Rekening</td><td>:</td><td>{inv.bank.account_number}</td></tr>
                    </tbody>
                  </table>
                </>
              ) : <b>Pembayaran tunai</b>}
              {inv.note && <div className="inv-note"><b>Note : {inv.note}</b></div>}
            </div>
            <div className="inv-sign">
              <div>{kop.city ? kop.city + ', ' : ''}{tglPanjang(inv.invoice_date)}</div>
              <div>Hormat kami,</div>
              <div className="inv-sign-space" />
              <div className="inv-sign-name">{signer?.name || '................................'}</div>
              {signer?.title && <div>{signer.title}</div>}
              <div>{company}</div>
            </div>
          </div>
        </div>
        <p className="inv-foot"><i>{kop.invoice_footer || (kop.email ? `Note : Apabila sudah menerima invoice harap konfirmasi ke alamat email : ${kop.email}` : '')}</i></p>
      </div>
    </PrintPreview>
  )
}
