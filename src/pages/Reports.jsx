import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { num, rupiah, tanggal, today } from '../lib/format'
import { PayBadge, daysUntil } from '../lib/finance'
import { PageHead, Empty, Loading } from '../components/ui'
import { invoiceTitle, INV_KIND } from './Invoices'

// Simpan tabel sebagai CSV (dibuka di Excel). Pemisah ; supaya cocok dengan Excel berbahasa Indonesia.
function downloadCsv(name, header, rows) {
  const esc = (v) => {
    const s = v === null || v === undefined ? '' : String(v)
    return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
  }
  const text = '﻿' + [header, ...rows].map((r) => r.map(esc).join(';')).join('\r\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

const firstOfMonth = () => today().slice(0, 8) + '01'

export default function Reports() {
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') || 'omzet'
  return (
    <div>
      <PageHead title="Laporan" sub="Omzet & laba dari invoice yang sudah terbit (tanpa PPN)" />
      <div className="seg">
        {[['omzet', 'Omzet & laba'], ['piutang', 'Piutang'], ['hutang', 'Hutang supplier'], ['stok', 'Stok']].map(([k, l]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setParams({ tab: k })}>{l}</button>
        ))}
      </div>
      <div className="mt">
        {tab === 'omzet' && <Revenue />}
        {tab === 'piutang' && <Receivables />}
        {tab === 'hutang' && <Payables />}
        {tab === 'stok' && <StockSummary />}
      </div>
    </div>
  )
}

// Omzet per invoice: sparepart + jasa - diskon + lain-lain. Invoice own risk hanya menambah "lain-lain"-nya,
// karena nilai own risk sudah termasuk di tagihan asuransinya (tidak dihitung dua kali).
export function invoiceRevenue(i) {
  const main = i.kind !== 'own_risk'
  const parts = main ? Number(i.subtotal_parts) : 0
  const jasa = main ? Number(i.subtotal_services) : 0
  const disc = main ? Number(i.discount) : 0
  const other = Number(i.other_amount)
  const omzet = parts + jasa - disc + other
  const hpp = Number(i.cost_of_parts || 0)
  return { parts, jasa, disc, other, omzet, hpp, laba: omzet - hpp, ppn: Number(i.ppn_amount) }
}

function Revenue() {
  const { branch } = useAuth()
  const [from, setFrom] = useState(firstOfMonth())
  const [to, setTo] = useState(today())
  const [group, setGroup] = useState('hari')
  const [rows, setRows] = useState(null)

  useEffect(() => {
    setRows(null)
    supabase.from('invoices')
      .select('id, number, kind, invoice_date, bill_to_name, plate_number, external_billing, status, subtotal_parts, subtotal_services, discount, other_amount, own_risk_amount, cost_of_parts, ppn_amount, total')
      .eq('branch_id', branch.id).eq('status', 'terbit').gte('invoice_date', from).lte('invoice_date', to)
      .order('invoice_date').limit(5000)
      .then(({ data }) => setRows(data || []))
  }, [branch.id, from, to])

  const data = useMemo(() => {
    if (!rows) return null
    const sum = { parts: 0, jasa: 0, disc: 0, other: 0, omzet: 0, hpp: 0, laba: 0, ppn: 0, n: 0 }
    const per = {}
    for (const i of rows) {
      const r = invoiceRevenue(i)
      const k = group === 'bulan' ? i.invoice_date.slice(0, 7) : i.invoice_date
      const p = (per[k] ||= { key: k, parts: 0, jasa: 0, disc: 0, other: 0, omzet: 0, hpp: 0, laba: 0, ppn: 0, n: 0 })
      for (const t of [sum, p]) { for (const f of ['parts', 'jasa', 'disc', 'other', 'omzet', 'hpp', 'laba', 'ppn']) t[f] += r[f]; if (i.kind !== 'own_risk') t.n += 1 }
    }
    return { sum, per: Object.values(per) }
  }, [rows, group])

  const label = (k) => (group === 'bulan'
    ? new Date(k + '-01T00:00:00').toLocaleDateString('id-ID', { month: 'long', year: 'numeric' })
    : tanggal(k))

  function exportCsv() {
    downloadCsv(`omzet_${from}_${to}.csv`,
      ['Tanggal', 'No. Invoice', 'Jenis', 'Ditagihkan ke', 'No. Polisi', 'Sparepart', 'Jasa', 'Diskon', 'Lain-lain', 'Omzet', 'HPP sparepart', 'Laba kotor', 'PPN', 'Total tagihan'],
      rows.map((i) => {
        const r = invoiceRevenue(i)
        return [i.invoice_date, invoiceTitle(i), INV_KIND[i.kind], i.bill_to_name, i.plate_number, r.parts, r.jasa, r.disc, r.other, r.omzet, r.hpp, r.laba, r.ppn, Number(i.total)]
      }))
  }

  return (
    <div>
      <div className="filters">
        <label className="row gap small">Dari <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="row gap small">Sampai <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <div className="seg seg-sm">
          <button className={group === 'hari' ? 'on' : ''} onClick={() => setGroup('hari')}>Per hari</button>
          <button className={group === 'bulan' ? 'on' : ''} onClick={() => setGroup('bulan')}>Per bulan</button>
        </div>
        {rows?.length > 0 && <button className="btn btn-sm" onClick={exportCsv}>Unduh CSV (Excel)</button>}
      </div>
      {!data ? <Loading /> : (
        <>
          <div className="stat-row stat-row-4">
            <div className="stat"><b className="stat-money">{rupiah(data.sum.omzet)}</b><span>Omzet ({data.sum.n} invoice)</span></div>
            <div className="stat"><b className="stat-money">{rupiah(data.sum.parts)}</b><span>Sparepart</span></div>
            <div className="stat"><b className="stat-money">{rupiah(data.sum.jasa)}</b><span>Jasa</span></div>
            <div className="stat stat-spk"><b className="stat-money">{rupiah(data.sum.laba)}</b><span>Laba kotor</span></div>
          </div>
          <p className="small muted">
            Omzet = sparepart + jasa − diskon ({rupiah(data.sum.disc)}) + lain-lain ({rupiah(data.sum.other)}). Laba kotor = omzet − harga beli
            sparepart dari batch yang dipakai ({rupiah(data.sum.hpp)}). PPN keluaran {rupiah(data.sum.ppn)} tidak termasuk omzet.
            Tagihan asuransi + own risk dihitung sekali.
          </p>
          {!data.per.length ? <Empty>Belum ada invoice terbit di periode ini.</Empty> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>{group === 'bulan' ? 'Bulan' : 'Tanggal'}</th><th className="r">Invoice</th><th className="r">Sparepart</th><th className="r">Jasa</th><th className="r">Diskon</th><th className="r">Lain-lain</th><th className="r">Omzet</th><th className="r">Laba kotor</th></tr></thead>
                <tbody>
                  {data.per.map((p) => (
                    <tr key={p.key}>
                      <td className="nowrap">{label(p.key)}</td><td className="r">{p.n}</td>
                      <td className="r nowrap">{rupiah(p.parts)}</td><td className="r nowrap">{rupiah(p.jasa)}</td>
                      <td className="r nowrap">{p.disc ? '− ' + rupiah(p.disc) : '–'}</td><td className="r nowrap">{p.other ? rupiah(p.other) : '–'}</td>
                      <td className="r nowrap"><b>{rupiah(p.omzet)}</b></td><td className="r nowrap">{rupiah(p.laba)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  )
}

const BUCKETS = [['0–30 hari', 0, 30], ['31–60 hari', 31, 60], ['61–90 hari', 61, 90], ['> 90 hari', 91, Infinity]]

function Receivables() {
  const { branch } = useAuth()
  const [rows, setRows] = useState(null)
  const [bucket, setBucket] = useState(null)
  useEffect(() => {
    supabase.from('invoices').select('id, number, kind, status, external_billing, bill_to_name, plate_number, invoice_date, due_date, total, paid_amount, pay_status')
      .eq('branch_id', branch.id).eq('status', 'terbit').neq('pay_status', 'lunas').order('invoice_date').limit(5000)
      .then(({ data }) => setRows((data || []).map((r) => ({ ...r, sisa: Number(r.total) - Number(r.paid_amount), age: -daysUntil(r.invoice_date) }))))
  }, [branch.id])
  if (!rows) return <Loading />

  const total = rows.reduce((s, r) => s + r.sisa, 0)
  const late = rows.filter((r) => r.due_date && daysUntil(r.due_date) < 0)
  const byCust = {}
  for (const r of rows) byCust[r.bill_to_name] = (byCust[r.bill_to_name] || 0) + r.sisa
  const shown = bucket === null ? rows : rows.filter((r) => r.age >= BUCKETS[bucket][1] && r.age <= BUCKETS[bucket][2])

  return (
    <div>
      <div className="stat-row stat-row-3">
        <div className="stat"><b className="stat-money">{rupiah(total)}</b><span>Total piutang ({rows.length} invoice)</span></div>
        <div className={'stat' + (late.length ? ' stat-late' : '')}><b className="stat-money">{rupiah(late.reduce((s, r) => s + r.sisa, 0))}</b><span>Lewat jatuh tempo ({late.length})</span></div>
        <div className="stat"><b>{Object.keys(byCust).length}</b><span>Pelanggan / asuransi</span></div>
      </div>
      <h3 className="section-title">Umur piutang (sejak tanggal invoice)</h3>
      <div className="stat-row stat-row-4">
        {BUCKETS.map(([l, a, b], i) => {
          const list = rows.filter((r) => r.age >= a && r.age <= b)
          return (
            <button key={l} className={'stat' + (bucket === i ? ' on' : '') + (i === 3 && list.length ? ' stat-late' : '')} onClick={() => setBucket(bucket === i ? null : i)}>
              <b className="stat-money">{rupiah(list.reduce((s, r) => s + r.sisa, 0))}</b><span>{l} ({list.length})</span>
            </button>
          )
        })}
      </div>
      <div className="filters">
        {bucket !== null && <button className="btn btn-sm" onClick={() => setBucket(null)}>Tampilkan semua umur</button>}
        {rows.length > 0 && <button className="btn btn-sm" onClick={() => downloadCsv(`piutang_${today()}.csv`,
          ['No. Invoice', 'Jenis', 'Ditagihkan ke', 'No. Polisi', 'Tanggal', 'Jatuh tempo', 'Umur (hari)', 'Total', 'Dibayar', 'Sisa'],
          rows.map((r) => [invoiceTitle(r), INV_KIND[r.kind], r.bill_to_name, r.plate_number, r.invoice_date, r.due_date, r.age, Number(r.total), Number(r.paid_amount), r.sisa]))}>Unduh CSV (Excel)</button>}
      </div>
      {!shown.length ? <Empty>Tidak ada piutang.</Empty> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>No.</th><th>Ditagihkan ke</th><th>No. Polisi</th><th>Tanggal</th><th>Jatuh tempo</th><th className="r">Umur</th><th className="r">Sisa</th><th>Status</th></tr></thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id}>
                  <td className="nowrap"><Link to={'/invoice/' + r.id}>{invoiceTitle(r)}</Link>{r.kind !== 'normal' && <div className="small muted">{INV_KIND[r.kind]}</div>}</td>
                  <td>{r.bill_to_name}</td><td className="nowrap">{r.plate_number}</td>
                  <td className="nowrap">{tanggal(r.invoice_date)}</td><td className="nowrap">{tanggal(r.due_date)}</td>
                  <td className="r">{num(r.age)} hr</td><td className="r nowrap"><b>{rupiah(r.sisa)}</b></td><td><PayBadge doc={r} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <h3 className="section-title mt">Piutang per pelanggan</h3>
      <div className="list">
        {Object.entries(byCust).sort((a, b) => b[1] - a[1]).map(([n, v]) => (
          <div key={n} className="list-row"><span className="grow">{n}</span><b>{rupiah(v)}</b></div>
        ))}
      </div>
    </div>
  )
}

function Payables() {
  const { branch } = useAuth()
  const [rows, setRows] = useState(null)
  useEffect(() => {
    supabase.from('purchases').select('id, number, supplier_id, supplier:suppliers(name), purchase_date, due_date, total, paid_amount, pay_status, is_cancelled')
      .eq('branch_id', branch.id).eq('is_cancelled', false).neq('pay_status', 'lunas').order('due_date').limit(5000)
      .then(({ data }) => setRows(data || []))
  }, [branch.id])
  if (!rows) return <Loading />
  const sisa = (r) => Number(r.total) - Number(r.paid_amount)
  const bySup = {}
  for (const r of rows) {
    const s = (bySup[r.supplier_id] ||= { id: r.supplier_id, name: r.supplier?.name, total: 0, late: 0, soon: 0 })
    s.total += sisa(r)
    const d = daysUntil(r.due_date)
    if (d !== null && d < 0) s.late += sisa(r)
    else if (d !== null && d <= 7) s.soon += sisa(r)
  }
  const list = Object.values(bySup).sort((a, b) => b.total - a.total)
  return (
    <div>
      <div className="stat-row stat-row-3">
        <div className="stat"><b className="stat-money">{rupiah(rows.reduce((s, r) => s + sisa(r), 0))}</b><span>Total hutang ({rows.length} nota)</span></div>
        <div className="stat stat-nospk"><b className="stat-money">{rupiah(list.reduce((s, x) => s + x.soon, 0))}</b><span>Jatuh tempo ≤ 7 hari</span></div>
        <div className="stat stat-late"><b className="stat-money">{rupiah(list.reduce((s, x) => s + x.late, 0))}</b><span>Terlambat</span></div>
      </div>
      {!list.length ? <Empty>Tidak ada hutang ke supplier.</Empty> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Supplier</th><th className="r">Jatuh tempo ≤ 7 hari</th><th className="r">Terlambat</th><th className="r">Total hutang</th></tr></thead>
            <tbody>
              {list.map((s) => (
                <tr key={s.id}>
                  <td><Link to={`/pembelian?supplier=${s.id}&status=belum_lunas`}>{s.name}</Link></td>
                  <td className="r nowrap">{s.soon ? rupiah(s.soon) : '–'}</td>
                  <td className={'r nowrap' + (s.late ? ' stock-low' : '')}>{s.late ? rupiah(s.late) : '–'}</td>
                  <td className="r nowrap"><b>{rupiah(s.total)}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function StockSummary() {
  const { branch } = useAuth()
  const [d, setD] = useState(null)
  useEffect(() => {
    Promise.all([
      supabase.from('parts').select('id, code, name, unit, min_stock').eq('is_active', true).limit(5000),
      supabase.from('stock_batches').select('part_id, qty_remaining, buy_price, sell_price').eq('branch_id', branch.id).gt('qty_remaining', 0),
      supabase.from('stock_movements').select('part_id, created_at').eq('branch_id', branch.id).eq('movement_type', 'keluar_work_order')
        .gte('created_at', new Date(Date.now() - 90 * 86400000).toISOString()),
    ]).then(([p, b, m]) => {
      const agg = {}
      for (const x of b.data || []) {
        const a = (agg[x.part_id] ||= { qty: 0, buy: 0, sell: 0 })
        a.qty += Number(x.qty_remaining); a.buy += Number(x.qty_remaining) * Number(x.buy_price); a.sell += Number(x.qty_remaining) * Number(x.sell_price)
      }
      const used = new Set((m.data || []).map((x) => x.part_id))
      const parts = p.data || []
      setD({
        value: Object.values(agg).reduce((s, a) => s + a.buy, 0),
        sellValue: Object.values(agg).reduce((s, a) => s + a.sell, 0),
        low: parts.filter((x) => Number(x.min_stock) > 0 && (agg[x.id]?.qty || 0) <= Number(x.min_stock)),
        slow: parts.filter((x) => agg[x.id]?.qty > 0 && !used.has(x.id)).map((x) => ({ ...x, ...agg[x.id] })).sort((a, b) => b.buy - a.buy),
      })
    })
  }, [branch.id])
  if (!d) return <Loading />
  return (
    <div>
      <div className="stat-row stat-row-3">
        <div className="stat"><b className="stat-money">{rupiah(d.value)}</b><span>Nilai stok (harga beli)</span></div>
        <div className="stat"><b className="stat-money">{rupiah(d.sellValue)}</b><span>Nilai stok (harga jual)</span></div>
        <Link to="/stok?filter=minimum" className="stat stat-nospk"><b>{d.low.length}</b><span>Di bawah stok minimum →</span></Link>
      </div>
      <h3 className="section-title">Barang lambat laku</h3>
      <p className="small muted">Ada stok, tetapi tidak dipakai di work order dalam 90 hari terakhir.</p>
      {!d.slow.length ? <Empty>Tidak ada barang lambat laku.</Empty> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Kode</th><th>Nama</th><th className="r">Stok</th><th className="r">Nilai (harga beli)</th></tr></thead>
            <tbody>
              {d.slow.map((x) => (
                <tr key={x.id}><td>{x.code}</td><td><Link to={'/stok/' + x.id}>{x.name}</Link></td><td className="r">{num(x.qty)} {x.unit}</td><td className="r nowrap">{rupiah(x.buy)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
