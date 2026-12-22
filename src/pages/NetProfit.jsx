import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase, errMsg } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { rupiah } from '../lib/format'
import { Empty, Loading, ErrorBox } from '../components/ui'
import { ReportButtons } from '../components/Preview'
import { thisMonth, monthStart, monthEnd, monthName } from './Expenses'

// Laporan laba bersih per bulan (hanya Pemilik & Developer):
//   Omzet & modal (part/material & biaya jasa) sama dengan laporan Omzet & laba: work order yang Selesai di bulan itu.
//   Laba kotor = omzet − modal. Laba bersih = laba kotor − biaya operasional bulan itu (menurut tanggal biaya).
const F = ['omzet', 'modal_part', 'modal_jasa', 'laba_kotor', 'biaya', 'laba_bersih']

function monthsBetween(a, b) {
  const out = []
  let [y, m] = a.split('-').map(Number)
  const [y2, m2] = b.split('-').map(Number)
  while (y < y2 || (y === y2 && m <= m2)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`)
    if (++m > 12) { m = 1; y++ }
  }
  return out
}

export default function NetProfit() {
  const { branch } = useAuth()
  const [from, setFrom] = useState(thisMonth())
  const [to, setTo] = useState(thisMonth())
  const [omzet, setOmzet] = useState(null)
  const [costs, setCosts] = useState(null)
  const [error, setError] = useState('')
  const a = from <= to ? from : to, b = from <= to ? to : from

  useEffect(() => {
    setOmzet(null); setCosts(null); setError('')
    const p_from = monthStart(a), p_to = monthEnd(b)
    Promise.all([
      supabase.rpc('report_omzet', { p_from, p_to, p_branch: branch.id }),
      supabase.from('operating_expenses').select('category, expense_date, amount').eq('branch_id', branch.id)
        .gte('expense_date', p_from).lte('expense_date', p_to).limit(10000),
    ]).then(([r, e]) => {
      if (r.error || e.error) setError(errMsg(r.error || e.error))
      setOmzet((r.data || []).filter((x) => x.done_date))
      setCosts(e.data || [])
    })
  }, [branch.id, a, b])

  const data = useMemo(() => {
    if (!omzet || !costs) return null
    const months = monthsBetween(a, b)
    const per = Object.fromEntries(months.map((m) => [m, { key: m, n: new Set(), ...Object.fromEntries(F.map((f) => [f, 0])) }]))
    for (const r of omzet) {
      const p = per[r.done_date.slice(0, 7)]
      if (!p) continue
      p.omzet += Number(r.jasa) + Number(r.sparepart) - Number(r.diskon)
      p.modal_part += Number(r.modal_sparepart) + Number(r.modal_material)
      p.modal_jasa += Number(r.modal_jasa)
      p.n.add(r.plate_number)
    }
    const cat = {}
    for (const c of costs) {
      const p = per[c.expense_date.slice(0, 7)]
      if (!p) continue
      p.biaya += Number(c.amount)
      cat[c.category] = (cat[c.category] || 0) + Number(c.amount)
    }
    const sum = Object.fromEntries(F.map((f) => [f, 0]))
    for (const p of Object.values(per)) {
      p.laba_kotor = p.omzet - p.modal_part - p.modal_jasa
      p.laba_bersih = p.laba_kotor - p.biaya
      F.forEach((f) => { sum[f] += p[f] })
    }
    sum.n = Object.values(per).reduce((s, p) => s + p.n.size, 0)
    return { months, per: months.map((m) => per[m]), sum, cats: Object.entries(cat).sort((x, y) => y[1] - x[1]) }
  }, [omzet, costs, a, b])

  const period = a === b ? monthName(a) : `${monthName(a)} – ${monthName(b)}`

  function report() {
    const { sum, cats, per } = data
    const common = { title: 'Laporan laba ' + period, subtitle: `Omzet & modal dari work order yang Selesai di periode ini (harga estimasi, tanpa PPN) · biaya operasional menurut tanggal biaya`, fileName: `laba_${a}${a === b ? '' : '_' + b}` }
    const ownCats = cats.map(([c, v]) => [null, '   ' + c, -v])
    if (a === b) return {
      ...common,
      columns: [{ label: 'Bagian' }, { label: 'Keterangan' }, { label: 'Jumlah', type: 'money' }],
      rows: [
        ['Omzet', `${sum.n} kendaraan selesai`, sum.omzet],
        ['Modal', 'Sparepart & material (harga beli)', -sum.modal_part],
        ['Modal', 'Biaya jasa', -sum.modal_jasa],
        { bold: true, cells: ['Laba kotor', null, sum.laba_kotor] },
        ...(cats.length ? [['Biaya operasional', null, null], ...ownCats] : [['Biaya operasional', 'Belum ada biaya', 0]]),
        { bold: true, cells: ['Total biaya operasional', null, -sum.biaya] },
      ],
      totals: ['LABA BERSIH', null, sum.laba_bersih],
    }
    const M = (label) => ({ label, type: 'money' })
    const cols = (p) => [p.omzet, p.modal_part, p.modal_jasa, p.laba_kotor, p.biaya, p.laba_bersih]
    return {
      ...common,
      columns: [{ label: 'Bulan' }, { label: 'Kendaraan', type: 'number' }, M('Omzet'), M('Modal part & material'), M('Modal jasa'), M('Laba kotor'), M('Biaya operasional'), M('Laba bersih')],
      rows: [
        ...per.map((p) => [monthName(p.key), p.n.size, ...cols(p)]),
        ...(cats.length ? [{ bold: true, cells: ['Biaya operasional per kategori', null, null, null, null, null, null, null] },
          ...cats.map(([c, v]) => ['   ' + c, null, null, null, null, null, v, null])] : []),
      ],
      totals: ['TOTAL', sum.n, ...cols(sum)],
    }
  }

  const neg = (v) => (v < 0 ? ' warn-text' : '')

  return (
    <div>
      <div className="filters">
        <label className="row gap small">Dari bulan <input type="month" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label>
        <label className="row gap small">Sampai bulan <input type="month" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} /></label>
        <span className="grow" />
        {data && <ReportButtons report={report} />}
      </div>
      <ErrorBox error={error} />
      {!data ? <Loading /> : (
        <>
          <div className="stat-row stat-row-3">
            <div className="stat"><b className="stat-money">{rupiah(data.sum.omzet)}</b><span>Omzet ({data.sum.n} kendaraan selesai)</span></div>
            <div className="stat"><b className="stat-money">{rupiah(data.sum.laba_kotor)}</b><span>Laba kotor (omzet − modal {rupiah(data.sum.modal_part + data.sum.modal_jasa)})</span></div>
            <div className="stat stat-spk"><b className={'stat-money' + neg(data.sum.laba_bersih)}>{rupiah(data.sum.laba_bersih)}</b><span>Laba bersih (laba kotor − biaya operasional {rupiah(data.sum.biaya)})</span></div>
          </div>

          <div className="card">
            <h3 className="section-title">Ringkasan {period}</h3>
            <table className="table no-num">
              <tbody>
                <tr><td>Omzet</td><td className="r nowrap">{rupiah(data.sum.omzet)}</td></tr>
                <tr><td className="muted">− Modal sparepart & material (harga beli)</td><td className="r nowrap">{rupiah(data.sum.modal_part)}</td></tr>
                <tr><td className="muted">− Modal biaya jasa</td><td className="r nowrap">{rupiah(data.sum.modal_jasa)}</td></tr>
                <tr><td><b>Laba kotor</b></td><td className="r nowrap"><b>{rupiah(data.sum.laba_kotor)}</b></td></tr>
                {data.cats.map(([c, v]) => (
                  <tr key={c}><td className="muted">− Biaya {c}</td><td className="r nowrap">{rupiah(v)}</td></tr>
                ))}
                {!data.cats.length && <tr><td className="muted">− Biaya operasional (belum ada yang dicatat)</td><td className="r nowrap">{rupiah(0)}</td></tr>}
                <tr><td><b>Laba bersih</b></td><td className={'r nowrap' + neg(data.sum.laba_bersih)}><b>{rupiah(data.sum.laba_bersih)}</b></td></tr>
              </tbody>
            </table>
          </div>

          {data.months.length > 1 && (
            <div className="table-wrap mt">
              <table className="table">
                <thead><tr><th>Bulan</th><th className="r">Omzet</th><th className="r">Modal</th><th className="r">Laba kotor</th><th className="r">Biaya operasional</th><th className="r">Laba bersih</th></tr></thead>
                <tbody>
                  {data.per.map((p) => (
                    <tr key={p.key}>
                      <td className="nowrap">{monthName(p.key)}<div className="small muted">{p.n.size} kendaraan</div></td>
                      <td className="r nowrap">{rupiah(p.omzet)}</td>
                      <td className="r nowrap">{rupiah(p.modal_part + p.modal_jasa)}</td>
                      <td className="r nowrap">{rupiah(p.laba_kotor)}</td>
                      <td className="r nowrap">{rupiah(p.biaya)}</td>
                      <td className={'r nowrap' + neg(p.laba_bersih)}><b>{rupiah(p.laba_bersih)}</b></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!data.sum.n && !data.cats.length && <Empty>Belum ada kendaraan selesai atau biaya operasional di periode ini.</Empty>}
          <p className="small muted">
            Omzet dan modal sama dengan tab <b>Omzet & laba</b>: dihitung dari work order yang <b>Selesai</b> di bulan itu.
            Biaya operasional diambil dari menu <Link to="/biaya-operasional">Biaya Operasional</Link> menurut tanggal biayanya.
            Pembayaran hutang supplier tidak dikurangkan lagi, karena harga beli barangnya sudah masuk modal.
          </p>
        </>
      )}
    </div>
  )
}
