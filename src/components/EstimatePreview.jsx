import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { num, rupiah, tanggal } from '../lib/format'
import { Loading } from './ui'
import { PrintPreview } from './Preview'
import { useLetterheads, resolveLetterhead, LetterheadOptions } from '../lib/letterhead'

// Pratinjau & cetak estimasi (pop-up).
export default function EstimatePreview({ id, onClose }) {
  const [d, setD] = useState(null)
  const [kopId, setKopId] = useState('')
  const kops = useLetterheads(d?.branch_id)
  useEffect(() => {
    supabase.from('estimates')
      .select('*, branch:branches(*), vehicle:vehicles(*), customer:customers!estimates_customer_id_fkey(*), insurer:customers!estimates_insurer_id_fkey(name), estimate_items(*)')
      .eq('id', id).single().then(({ data }) => { setD(data); setKopId(data?.letterhead_id || '') })
  }, [id])
  if (!d || !kops) return <PrintPreview title="Pratinjau estimasi" onClose={onClose}><Loading /></PrintPreview>
  const items = (d.estimate_items || []).sort((a, b) => a.sort_order - b.sort_order)
  const parts = items.filter((i) => i.item_type === 'sparepart')
  const jasa = items.filter((i) => i.item_type === 'jasa')
  const kop = resolveLetterhead(kops, kopId, d.branch)
  const sum = (arr) => arr.reduce((s, i) => s + Number(i.line_total), 0)

  return (
    <PrintPreview title="Pratinjau estimasi" docTitle={d.number + (d.revision > 0 ? ' Rev ' + d.revision : '')} onClose={onClose}
      toolbar={kops.length > 1 && (
        <label className="row gap small">Kop
          <select value={kopId || kop.id || ''} onChange={(e) => setKopId(e.target.value)}>
            <LetterheadOptions rows={kops} value={kopId} />
          </select>
        </label>
      )}>
      <div className="doc">
        <header className="doc-head">
          <div>
            {kop.logo_url && <img src={kop.logo_url} alt="" className="doc-logo" />}
            <h2>{kop.company_name || d.branch?.name}</h2>
            {kop.address && <div className="small">{kop.address}{kop.postal_code ? ' ' + kop.postal_code : ''}</div>}
            {(kop.phone || kop.email) && <div className="small">{[kop.phone, kop.email].filter(Boolean).join(' · ')}</div>}
          </div>
          <div className="r">
            <h1>ESTIMASI BIAYA</h1>
            <div><b>{d.number}</b>{d.revision > 0 && ` (Revisi ${d.revision})`}</div>
            <div className="small">Tanggal: {tanggal(d.estimate_date)}</div>
          </div>
        </header>
        <section className="doc-info">
          <div>
            <div className="small muted">Pelanggan</div>
            <b>{d.customer?.name}</b>
            <div className="small">{d.customer?.phone}</div>
            <div className="small">{d.customer?.address}</div>
            {d.insurer && <div className="small">Asuransi: <b>{d.insurer.name}</b></div>}
            {d.insurer && d.insured_name && <div className="small">Tertanggung: <b>{d.insured_name}</b></div>}
          </div>
          <div>
            <div className="small muted">Kendaraan</div>
            <b>{d.vehicle?.plate_number}</b>
            <div className="small">{[d.vehicle?.brand, d.vehicle?.model, d.vehicle?.year, d.vehicle?.color].filter(Boolean).join(' · ')}</div>
            {d.km && <div className="small">KM: {num(d.km)}</div>}
          </div>
        </section>
        {d.complaint && <p className="small"><b>Keluhan:</b> {d.complaint}</p>}
        {[['Sparepart', parts], ['Jasa', jasa]].map(([label, arr]) => arr.length > 0 && (
          <table className="doc-table" key={label}>
            <thead><tr><th>#</th><th>{label}</th><th className="r">Qty</th><th className="r">Harga</th><th className="r">Disc</th><th className="r">Jumlah</th></tr></thead>
            <tbody>
              {arr.map((i, n) => (
                <tr key={i.id}><td>{n + 1}</td><td>{i.description}</td><td className="r">{num(i.qty)} {i.unit || ''}</td><td className="r">{rupiah(i.unit_price)}</td>
                  <td className="r">{Number(i.discount_percent) ? num(i.discount_percent) + '%' : '–'}</td><td className="r">{rupiah(i.line_total)}</td></tr>
              ))}
              <tr className="sub"><td colSpan={5} className="r">Subtotal {label.toLowerCase()}</td><td className="r">{rupiah(sum(arr))}</td></tr>
            </tbody>
          </table>
        ))}
        <div className="doc-totals">
          <div><span>Subtotal</span><span>{rupiah(d.subtotal)}</span></div>
          {Number(d.discount_total) > 0 && <div><span>Diskon</span><span>- {rupiah(d.discount_total)}</span></div>}
          <div className="grand"><span>Total</span><span>{rupiah(d.total)}</span></div>
          <div className="small muted">Harga belum termasuk PPN.</div>
        </div>
        {d.notes && <p className="small"><b>Catatan:</b> {d.notes}</p>}
        <p className="small muted">Estimasi ini dapat berubah jika ditemukan kerusakan tambahan saat pengerjaan.</p>
        <div className="doc-sign">
          <div>Hormat kami,<br /><br /><br />(...........................)</div>
          <div>Disetujui pelanggan,<br /><br /><br />(...........................)</div>
        </div>
      </div>
    </PrintPreview>
  )
}
