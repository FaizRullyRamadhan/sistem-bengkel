import { Fragment, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { supabase, errMsg } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { WO_STATUS, can } from '../lib/roles'
import { num, rupiah, tanggal, today } from '../lib/format'
import { PayBadge, daysUntil } from '../lib/finance'
import { PageHead, Empty, Loading, ErrorBox } from '../components/ui'
import { CategoryTag, CATEGORY } from '../components/StockModals'
import { ReportButtons } from '../components/Preview'
import { invoiceTitle, INV_KIND } from './Invoices'
import NetProfit from './NetProfit'

const firstOfMonth = () => today().slice(0, 8) + '01'

export default function Reports() {
  const [params, setParams] = useSearchParams()
  const { role } = useAuth()
  const tabs = [...(can(role, 'viewNetProfit') ? [['laba', 'Laba bersih']] : []), ['omzet', 'Omzet & laba'], ['piutang', 'Piutang'], ['hutang', 'Hutang supplier'], ['stok', 'Stok']]
  const tab = tabs.some(([k]) => k === params.get('tab')) ? params.get('tab') : 'omzet'
  return (
    <div>
      <PageHead title="Laporan" sub="Omzet & laba per kendaraan, piutang, hutang supplier, dan stok gudang" />
      <div className="seg">
        {tabs.map(([k, l]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setParams({ tab: k })}>{l}</button>
        ))}
      </div>
      <div className="mt">
        {tab === 'laba' && <NetProfit />}
        {tab === 'omzet' && <Revenue />}
        {tab === 'piutang' && <Receivables />}
        {tab === 'hutang' && <Payables />}
        {tab === 'stok' && <StockSummary />}
      </div>
    </div>
  )
}

const monthLabel = (k) => new Date(k + '-01T00:00:00').toLocaleDateString('id-ID', { month: 'long', year: 'numeric' })

// Omzet & laba per kendaraan (nopol) yang selesai di periode:
//   Omzet = sparepart & jasa di estimasi yang sudah masuk work order (harga jual estimasi, setelah diskon)
//           dikurangi diskon total estimasi. Sparepart "tidak diganti" / jasa "tidak dikerjakan" tidak dihitung.
//   Modal = harga beli sparepart & material yang dikeluarkan Gudang ke nopol itu
//           + biaya jasa yang diinput di menu Input Jasa.
//   Laba kotor = omzet - modal.
//   Beberapa work order nopol yang sama (mis. pengerjaan tambahan) digabung dalam satu baris.
const KIND_LABEL = { sparepart: 'Sparepart', material: 'Material', jasa: 'Jasa' }
const F = ['jasa', 'sparepart', 'diskon', 'omzet', 'modal_barang', 'modal_jasa', 'modal', 'laba']
const KindTag = ({ kind }) => <span className={'tag ' + (kind === 'jasa' ? 'tag-jasa' : 'tag-cat-' + kind)}>{KIND_LABEL[kind] || kind}</span>

function Revenue() {
  const { branch } = useAuth()
  const [from, setFrom] = useState(firstOfMonth())
  const [to, setTo] = useState(today())
  const [group, setGroup] = useState('nopol')
  const [rows, setRows] = useState(null)
  const [lines, setLines] = useState([])
  const [open, setOpen] = useState({}) // nopol yang rinciannya dibuka
  const [error, setError] = useState('')

  useEffect(() => {
    setRows(null); setError('')
    const args = { p_from: from, p_to: to, p_branch: branch.id }
    Promise.all([supabase.rpc('report_omzet', args), supabase.rpc('report_omzet_detail', args)]).then(([r, d]) => {
      if (r.error || d.error) setError(errMsg(r.error || d.error))
      setLines((d.data || []).map((x) => ({ ...x, qty: Number(x.qty), unit_price: x.unit_price === null ? null : Number(x.unit_price), amount: Number(x.amount), modal: x.modal === null ? null : Number(x.modal) })))
      setRows((r.data || []).map((r) => {
        const x = { ...r, jasa: Number(r.jasa), sparepart: Number(r.sparepart), diskon: Number(r.diskon) }
        x.omzet = x.jasa + x.sparepart - x.diskon
        x.modal_barang = Number(r.modal_sparepart) + Number(r.modal_material)
        x.modal_jasa = Number(r.modal_jasa)
        x.modal = x.modal_barang + x.modal_jasa
        x.laba = x.omzet - x.modal
        return x
      }))
    })
  }, [branch.id, from, to])

  const data = useMemo(() => {
    if (!rows) return null
    const done = rows.filter((r) => r.done_date)
    const wip = rows.filter((r) => !r.done_date)
    const sum = { n: 0 }; F.forEach((f) => { sum[f] = 0 })
    const per = {}
    const plates = {}
    for (const r of done) {
      const k = group === 'bulan' ? r.done_date.slice(0, 7) : r.done_date
      const p = (per[k] ||= { key: k, n: 0, pl: new Set(), ...Object.fromEntries(F.map((f) => [f, 0])) })
      const v = (plates[r.plate_number] ||= { plate: r.plate_number, wos: [], done_date: r.done_date, n: 1, ...Object.fromEntries(F.map((f) => [f, 0])) })
      v.wos.push(r)
      if (r.done_date > v.done_date) v.done_date = r.done_date
      p.pl.add(r.plate_number)
      for (const t of [sum, p, v]) F.forEach((f) => { t[f] += r[f] })
    }
    // Jumlah kendaraan dihitung per nopol (satu nopol bisa punya beberapa work order)
    for (const p of Object.values(per)) p.n = p.pl.size
    sum.n = Object.keys(plates).length
    const doneLines = lines.filter((l) => l.done_date)
    const linesBy = {}
    for (const l of doneLines) (linesBy[l.plate_number] ||= []).push(l)
    const byPlate = Object.values(plates).sort((a, b) => a.done_date.localeCompare(b.done_date) || a.plate.localeCompare(b.plate))
    const noModal = doneLines.filter((l) => l.source === 'gudang' && l.modal === null)
    const noEstimate = byPlate.filter((v) => !(linesBy[v.plate] || []).some((l) => l.source === 'estimasi'))
    // Ada omzet sparepart dari estimasi, tapi Gudang belum mencatat sparepart keluar ke nopol itu (modal part Rp 0)
    const noStockOut = byPlate.filter((v) => {
      const ls = linesBy[v.plate] || []
      return ls.some((l) => l.source === 'estimasi' && l.kind === 'sparepart' && l.amount > 0)
        && !ls.some((l) => l.source === 'gudang' && l.kind === 'sparepart')
    })
    return { done, wip, sum, per: Object.values(per), byPlate, linesBy, doneLines, noModal, noEstimate, noStockOut }
  }, [rows, lines, group])

  const GROUP_LABEL = { nopol: 'Per kendaraan', rincian: 'Rincian per nopol', hari: 'Per hari', bulan: 'Per bulan' }
  const who = (v) => [...new Set(v.wos.map((w) => w.insurer_name || w.customer_name).filter(Boolean))].join(', ')
  const SOURCE = { estimasi: 'Estimasi', input_jasa: 'Biaya jasa', gudang: 'Gudang' }
  function report() {
    const M = (label) => ({ label, type: 'money' })
    const sumCols = (t) => [t.jasa, t.sparepart, t.diskon, t.omzet, t.modal_barang, t.modal_jasa, t.laba]
    const common = { title: 'Laporan omzet & laba', subtitle: `Periode ${tanggal(from)} – ${tanggal(to)} · ${GROUP_LABEL[group]} · harga estimasi, tanpa PPN`, fileName: `omzet_${from}_${to}_${group}` }
    if (group === 'nopol') return {
      ...common,
      columns: [{ label: 'Selesai', type: 'date' }, { label: 'No. Polisi' }, { label: 'No. WO', excelOnly: true }, { label: 'No. SPK', excelOnly: true },
        { label: 'Pelanggan' }, { label: 'Asuransi' }, M('Jasa'), M('Sparepart'), M('Diskon'), M('Omzet'), M('Modal barang'), M('Biaya jasa'), M('Laba kotor')],
      rows: data.byPlate.map((v) => [v.done_date, v.plate, v.wos.map((w) => w.wo_number).join(', '), v.wos.map((w) => w.spk_number).filter(Boolean).join(', '),
        [...new Set(v.wos.map((w) => w.customer_name).filter(Boolean))].join(', '), [...new Set(v.wos.map((w) => w.insurer_name).filter(Boolean))].join(', '), ...sumCols(v)]),
      totals: [null, 'TOTAL (' + data.byPlate.length + ' kendaraan)', null, null, null, null, ...sumCols(data.sum)],
    }
    if (group === 'rincian') return {
      ...common,
      columns: [{ label: 'Selesai', type: 'date' }, { label: 'No. Polisi' }, { label: 'No. WO', excelOnly: true }, { label: 'Sumber' }, { label: 'Jenis' }, { label: 'Sparepart / jasa' },
        { label: 'Qty', type: 'number' }, { label: 'Satuan' }, M('Harga'), M('Omzet'), M('Modal')],
      rows: data.doneLines.map((l) => [l.done_date, l.plate_number, l.wo_number, l.source === 'gudang' ? 'Gudang (harga beli)' : l.source === 'input_jasa' ? 'Biaya jasa (Input Jasa)' : 'Estimasi (harga jual)',
        KIND_LABEL[l.kind] || l.kind, l.item_name, l.qty, l.unit, l.unit_price, l.source !== 'estimasi' ? null : l.amount, l.modal]),
      totals: [null, 'TOTAL', null, null, null, null, null, null, null, data.doneLines.reduce((s, l) => s + l.amount, 0), data.doneLines.reduce((s, l) => s + (l.modal || 0), 0)],
    }
    return {
      ...common,
      columns: [group === 'bulan' ? { label: 'Bulan' } : { label: 'Tanggal', type: 'date' }, { label: 'Kendaraan', type: 'number' },
        M('Jasa'), M('Sparepart'), M('Diskon'), M('Omzet'), M('Modal barang'), M('Biaya jasa'), M('Laba kotor')],
      rows: data.per.map((p) => [group === 'bulan' ? monthLabel(p.key) : p.key, p.n, ...sumCols(p)]),
      totals: ['TOTAL', data.sum.n, ...sumCols(data.sum)],
    }
  }

  // Laporan omzet & laba satu nopol. workOrderIds membuat kop surat otomatis ikut estimasi kendaraan ini.
  function plateReport(v, ls) {
    const sold = ls.filter((l) => l.source === 'estimasi')
    const used = ls.filter((l) => l.source !== 'estimasi')
    const row = (l, value) => [SOURCE[l.source] || l.source, KIND_LABEL[l.kind] || l.kind, l.item_name + (v.wos.length > 1 ? ' · ' + l.wo_number : ''), l.qty, l.unit, l.unit_price, value]
    const bold = (label, value = null) => ({ bold: true, cells: [label, null, null, null, null, null, value] })
    const rows = [
      bold('Dijual (harga estimasi)'),
      ...sold.map((l) => row(l, l.amount)),
      ...(v.diskon ? [['Diskon estimasi', null, null, null, null, null, -v.diskon]] : []),
      bold('Omzet', v.omzet),
      bold('Modal (harga beli barang & biaya jasa)'),
      ...used.map((l) => row(l, l.modal)),
      bold('Total modal', v.modal),
    ]
    return {
      title: 'Laporan omzet & laba ' + v.plate,
      subtitle: [v.wos.map((w) => w.wo_number).join(', '), v.wos.map((w) => w.spk_number).filter(Boolean).map((x) => 'SPK ' + x).join(', '), who(v),
        'selesai ' + tanggal(v.done_date), 'harga estimasi, tanpa PPN'].filter(Boolean).join(' · '),
      fileName: `omzet_${v.plate.replace(/\s+/g, '')}_${v.done_date}`,
      workOrderIds: v.wos.map((w) => w.work_order_id),
      columns: [{ label: 'Sumber' }, { label: 'Jenis' }, { label: 'Sparepart / jasa' }, { label: 'Qty', type: 'number' }, { label: 'Satuan' }, { label: 'Harga', type: 'money' }, { label: 'Jumlah', type: 'money' }],
      rows,
      totals: ['LABA KOTOR', null, null, null, null, null, v.laba],
    }
  }

  const toggle = (plate) => setOpen((o) => ({ ...o, [plate]: !o[plate] }))
  const allOpen = data?.byPlate.length > 0 && data.byPlate.every((v) => open[v.plate])

  return (
    <div>
      <div className="filters">
        <label className="row gap small">Dari <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="row gap small">Sampai <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <div className="seg seg-sm">
          {Object.entries(GROUP_LABEL).map(([k, l]) => (
            <button key={k} className={group === k ? 'on' : ''} onClick={() => setGroup(k)}>{k === 'rincian' ? 'Rincian' : l}</button>
          ))}
        </div>
        {data?.done.length > 0 && <ReportButtons report={report} />}
      </div>
      <ErrorBox error={error} />
      {!data ? <Loading /> : (
        <>
          <div className="stat-row stat-row-3">
            <div className="stat"><b className="stat-money">{rupiah(data.sum.omzet)}</b><span>Omzet ({data.byPlate.length} kendaraan selesai)</span></div>
            <div className="stat"><b className="stat-money">{rupiah(data.sum.modal)}</b><span>Modal (barang {rupiah(data.sum.modal_barang)} + biaya jasa {rupiah(data.sum.modal_jasa)})</span></div>
            <div className="stat stat-spk"><b className="stat-money">{rupiah(data.sum.laba)}</b><span>Laba kotor</span></div>
          </div>
          <div className="stat-row stat-row-3">
            <div className="stat"><b className="stat-money">{rupiah(data.sum.jasa)}</b><span>Jasa (estimasi)</span></div>
            <div className="stat"><b className="stat-money">{rupiah(data.sum.sparepart)}</b><span>Sparepart (estimasi)</span></div>
            <div className="stat"><b className="stat-money">{rupiah(data.sum.diskon)}</b><span>Diskon estimasi</span></div>
          </div>
          <p className="small muted">
            Omzet dihitung saat work order <b>Selesai</b>, dari <b>harga jual di estimasi</b>: sparepart + jasa (setelah diskon), tanpa PPN.
            Sparepart atau jasa yang batal dihapus lewat revisi estimasi, jadi omzet selalu sama dengan tagihan.
            Modal = <b>harga beli</b> sparepart & material yang dikeluarkan Gudang ke nopol itu + <b>biaya jasa</b> dari menu <Link to="/input-jasa">Input Jasa</Link>. Laba kotor = omzet − modal.
          </p>
          {data.noModal.length > 0 && (
            <div className="alert alert-info small">
              {data.noModal.length} barang keluar belum ada harga belinya ({[...new Set(data.noModal.map((l) => l.item_name))].slice(0, 5).join(', ')}), jadi modalnya dihitung Rp 0 dan laba terlihat lebih besar.
              Isi harga belinya di <Link to="/stok">Gudang</Link> → buka barang → Ubah harga.
            </div>
          )}
          {data.noStockOut.length > 0 && (
            <div className="alert alert-warn small">
              {data.noStockOut.length} kendaraan sudah ada omzet sparepart dari estimasi, tapi belum ada sparepart yang dikeluarkan Gudang ke nopolnya ({data.noStockOut.slice(0, 5).map((v) => v.plate).join(', ')}{data.noStockOut.length > 5 ? ', …' : ''}), jadi modal sparepartnya Rp 0 dan laba terlihat lebih besar.
              Catat barang keluarnya di work order → <b>Barang dari gudang</b>.
            </div>
          )}
          {data.noEstimate.length > 0 && (
            <div className="alert alert-info small">
              {data.noEstimate.length} kendaraan selesai belum punya estimasi di work order-nya ({data.noEstimate.slice(0, 5).map((v) => v.plate).join(', ')}), jadi omzetnya Rp 0.
            </div>
          )}
          {!data.done.length ? <Empty>Belum ada kendaraan selesai di periode ini.</Empty> : group === 'nopol' ? (
            <>
              <div className="row gap wrap small muted">
                <span className="grow">Klik baris untuk melihat sparepart & jasa yang dijual dan barang gudang yang dipakai.</span>
                <button className="btn btn-sm" onClick={() => setOpen(allOpen ? {} : Object.fromEntries(data.byPlate.map((v) => [v.plate, true])))}>{allOpen ? 'Tutup semua rincian' : 'Buka semua rincian'}</button>
              </div>
              <div className="table-wrap">
                <table className="table report-nopol">
                  <thead><tr><th>Selesai</th><th>Kendaraan</th><th className="r">Jasa</th><th className="r">Sparepart</th><th className="r">Omzet</th><th className="r">Modal</th><th className="r">Laba</th></tr></thead>
                  <tbody>
                    {data.byPlate.map((v) => {
                      const last = v.wos[v.wos.length - 1]
                      const ls = data.linesBy[v.plate] || []
                      const sold = ls.filter((l) => l.source === 'estimasi')
                      const used = ls.filter((l) => l.source !== 'estimasi')
                      return (
                        <Fragment key={v.plate}>
                          <tr className={'clickable' + (open[v.plate] ? ' row-open' : '')} onClick={() => toggle(v.plate)}>
                            <td className="nowrap">{tanggal(v.done_date)}</td>
                            <td><span className="caret">{open[v.plate] ? '▾' : '▸'}</span> <Link to={'/work-order/' + last.work_order_id} onClick={(e) => e.stopPropagation()}><b className="plate">{v.plate}</b></Link>
                              <div className="small muted">{who(v)}{v.wos.length > 1 && ` · ${v.wos.length} work order`}</div></td>
                            <td className="r nowrap">{rupiah(v.jasa)}</td><td className="r nowrap">{rupiah(v.sparepart)}</td>
                            <td className="r nowrap"><b>{rupiah(v.omzet)}</b>{v.diskon > 0 && <div className="small muted">diskon − {rupiah(v.diskon)}</div>}</td>
                            <td className="r nowrap">{rupiah(v.modal)}</td><td className="r nowrap">{rupiah(v.laba)}</td>
                          </tr>
                          {open[v.plate] && (
                            <tr className="detail-row">
                              <td colSpan={7}>
                                {ls.length > 0 && (
                                  <div className="row gap wrap small" style={{ marginBottom: 8 }}>
                                    <span className="grow muted">Laporan nopol ini memakai kop surat yang sama dengan estimasinya.</span>
                                    <ReportButtons label="nopol ini" report={() => plateReport(v, ls)} />
                                  </div>
                                )}
                                {!ls.length ? <span className="muted small">Belum ada estimasi atau barang dari gudang untuk nopol ini.</span> : (
                                  <>
                                    <div className="small"><b>Dijual (harga estimasi)</b></div>
                                    {!sold.length ? <p className="muted small">Belum ada estimasi.</p> : (
                                      <table className="table table-sub">
                                        <thead><tr><th>Jenis</th><th>Sparepart / jasa</th><th className="r">Qty</th><th className="r">Harga</th><th className="r">Jumlah</th></tr></thead>
                                        <tbody>
                                          {sold.map((l, i) => (
                                            <tr key={i}>
                                              <td><KindTag kind={l.kind} /></td>
                                              <td>{l.item_name}{v.wos.length > 1 && <span className="muted small"> · {l.wo_number}</span>}</td>
                                              <td className="r nowrap">{num(l.qty)} {l.unit || ''}</td>
                                              <td className="r nowrap">{rupiah(l.unit_price)}</td>
                                              <td className="r nowrap">{rupiah(l.amount)}</td>
                                            </tr>
                                          ))}
                                        </tbody>
                                      </table>
                                    )}
                                    <div className="small mt"><b>Modal (harga beli barang gudang & biaya jasa)</b></div>
                                    {!used.length ? <p className="muted small">Belum ada barang gudang atau biaya jasa untuk nopol ini.</p> : (
                                      <table className="table table-sub">
                                        <thead><tr><th>Jenis</th><th>Barang / jasa</th><th className="r">Qty</th><th className="r">Harga beli / biaya</th><th className="r">Modal</th></tr></thead>
                                        <tbody>
                                          {used.map((l, i) => (
                                            <tr key={i}>
                                              <td>{l.source === 'input_jasa' ? <span className="tag tag-jasa">Biaya jasa</span> : <KindTag kind={l.kind} />}</td>
                                              <td>{l.item_name}{v.wos.length > 1 && <span className="muted small"> · {l.wo_number}</span>}
                                                {l.modal === null && <span className="warn-text small"> · harga beli belum diisi</span>}</td>
                                              <td className="r nowrap">{num(l.qty)} {l.unit || ''}</td>
                                              <td className="r nowrap">{l.unit_price === null ? '–' : rupiah(l.unit_price)}</td>
                                              <td className="r nowrap">{l.modal === null ? '–' : rupiah(l.modal)}</td>
                                            </tr>
                                          ))}
                                        </tbody>
                                      </table>
                                    )}
                                  </>
                                )}
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </>
          ) : group === 'rincian' ? (
            !data.doneLines.length ? <Empty>Belum ada estimasi atau barang gudang pada kendaraan yang selesai di periode ini.</Empty> : (
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>Selesai</th><th>No. Polisi</th><th>Sumber</th><th>Sparepart / jasa</th><th className="r">Qty</th><th className="r">Harga</th><th className="r">Omzet</th><th className="r">Modal</th></tr></thead>
                  <tbody>
                    {data.doneLines.map((l, i) => (
                      <tr key={i}>
                        <td className="nowrap">{tanggal(l.done_date)}</td>
                        <td><Link to={'/work-order/' + l.work_order_id}><b className="plate">{l.plate_number}</b></Link></td>
                        <td className="small nowrap">{SOURCE[l.source] || l.source}</td>
                        <td><KindTag kind={l.kind} /> {l.item_name}</td>
                        <td className="r nowrap">{num(l.qty)} {l.unit || ''}</td>
                        <td className="r nowrap">{l.unit_price === null ? '–' : rupiah(l.unit_price)}</td>
                        <td className="r nowrap">{l.source !== 'estimasi' ? '–' : rupiah(l.amount)}</td>
                        <td className="r nowrap">{l.modal === null ? '–' : rupiah(l.modal)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>{group === 'bulan' ? 'Bulan' : 'Tanggal'}</th><th className="r">Kendaraan</th><th className="r">Jasa</th><th className="r">Sparepart</th><th className="r">Omzet</th><th className="r">Modal</th><th className="r">Laba kotor</th></tr></thead>
                <tbody>
                  {data.per.map((p) => (
                    <tr key={p.key}>
                      <td className="nowrap">{group === 'bulan' ? monthLabel(p.key) : tanggal(p.key)}</td><td className="r">{p.n}</td>
                      <td className="r nowrap">{rupiah(p.jasa)}</td><td className="r nowrap">{rupiah(p.sparepart)}</td>
                      <td className="r nowrap"><b>{rupiah(p.omzet)}</b>{p.diskon > 0 && <div className="small muted">diskon − {rupiah(p.diskon)}</div>}</td>
                      <td className="r nowrap">{rupiah(p.modal)}</td><td className="r nowrap">{rupiah(p.laba)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {data.wip.length > 0 && (
            <>
              <div className="section-head tight mt">
                <h3 className="section-title">Masih dikerjakan (belum masuk omzet)</h3>
                <div className="row gap"><ReportButtons report={() => ({
                  title: 'Kendaraan masih dikerjakan', fileName: `masih_dikerjakan_${today()}`,
                  subtitle: `Belum masuk omzet per ${tanggal(today())} · nilai estimasi, tanpa PPN`,
                  columns: [{ label: 'No. Polisi' }, { label: 'No. WO' }, { label: 'Status' }, { label: 'Pelanggan' }, { label: 'Asuransi' },
                    { label: 'Estimasi', type: 'money' }, { label: 'Modal', type: 'money' }],
                  rows: data.wip.map((r) => [r.plate_number, r.wo_number, WO_STATUS[r.status], r.customer_name, r.insurer_name, r.omzet, r.modal]),
                  totals: ['TOTAL (' + data.wip.length + ' WO)', null, null, null, null, data.wip.reduce((s, r) => s + r.omzet, 0), data.wip.reduce((s, r) => s + r.modal, 0)],
                })} /></div>
              </div>
              <p className="small muted">Kendaraan ini sudah punya estimasi, biaya jasa, atau barang dari gudang. Nilainya masuk omzet saat work order Selesai.</p>
              <div className="list">
                {data.wip.map((r) => (
                  <Link key={r.work_order_id} to={'/work-order/' + r.work_order_id} className="list-row">
                    <div className="grow" style={{ minWidth: 200 }}><b className="plate">{r.plate_number}</b><div className="muted small">{r.wo_number} · {WO_STATUS[r.status]}</div></div>
                    <span className="small muted nowrap">estimasi {rupiah(r.omzet)} · modal {rupiah(r.modal)}</span>
                  </Link>
                ))}
              </div>
            </>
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
  const [unbilled, setUnbilled] = useState([])
  const [bucket, setBucket] = useState(null)
  useEffect(() => {
    supabase.from('invoices').select('id, number, kind, status, external_billing, bill_to_name, plate_number, invoice_date, due_date, total, paid_amount, pay_status')
      .eq('branch_id', branch.id).eq('status', 'terbit').neq('pay_status', 'lunas').order('invoice_date').limit(5000)
      .then(({ data }) => setRows((data || []).map((r) => ({ ...r, sisa: Number(r.total) - Number(r.paid_amount), age: -daysUntil(r.invoice_date) }))))
    supabase.rpc('unbilled_work_orders', { p_branch: branch.id }).then(({ data }) => setUnbilled(data || []))
  }, [branch.id])
  if (!rows) return <Loading />
  const unbilledTotal = unbilled.reduce((s, r) => s + Number(r.amount), 0)

  const total = rows.reduce((s, r) => s + r.sisa, 0)
  const late = rows.filter((r) => r.due_date && daysUntil(r.due_date) < 0)
  const byCust = {}
  for (const r of rows) byCust[r.bill_to_name] = (byCust[r.bill_to_name] || 0) + r.sisa
  const shown = bucket === null ? rows : rows.filter((r) => r.age >= BUCKETS[bucket][1] && r.age <= BUCKETS[bucket][2])

  return (
    <div>
      <div className="stat-row stat-row-3">
        <div className="stat"><b className="stat-money">{rupiah(total)}</b><span>Piutang invoice terbit ({rows.length})</span></div>
        <div className={'stat' + (late.length ? ' stat-late' : '')}><b className="stat-money">{rupiah(late.reduce((s, r) => s + r.sisa, 0))}</b><span>Lewat jatuh tempo ({late.length})</span></div>
        <div className={'stat' + (unbilled.length ? ' stat-nospk' : '')}><b className="stat-money">{rupiah(unbilledTotal)}</b><span>Selesai, belum ditagih ({unbilled.length})</span></div>
      </div>

      {unbilled.length > 0 && (
        <>
          <div className="section-head tight">
            <h3 className="section-title">Sudah selesai, belum ditagih</h3>
            <div className="row gap"><ReportButtons report={() => ({
              title: 'Selesai, belum ditagih', fileName: `belum_ditagih_${today()}`,
              subtitle: `Work order selesai yang invoicenya belum terbit per ${tanggal(today())} · nilai estimasi, tanpa PPN`,
              columns: [{ label: 'No. Polisi' }, { label: 'No. WO' }, { label: 'No. SPK' }, { label: 'Pelanggan' }, { label: 'Asuransi' },
                { label: 'Selesai', type: 'date' }, { label: 'Nilai', type: 'money' }],
              rows: unbilled.map((r) => [r.plate_number, r.number, r.spk_number, r.customer_name, r.insurer_name, r.finished_at, Number(r.amount)]),
              totals: ['TOTAL (' + unbilled.length + ' WO)', null, null, null, null, null, unbilledTotal],
            })} /></div>
          </div>
          <p className="small muted">Kendaraan ini sudah Selesai tetapi invoicenya belum terbit, jadi belum tercatat sebagai piutang. Nilai sebelum PPN, dari estimasi.</p>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>No. Polisi</th><th>Pelanggan</th><th>Selesai</th><th className="r">Nilai</th><th /></tr></thead>
              <tbody>
                {unbilled.map((r) => (
                  <tr key={r.work_order_id}>
                    <td className="nowrap"><Link to={'/work-order/' + r.work_order_id}><b className="plate">{r.plate_number}</b></Link><div className="small muted">{r.spk_number ? 'SPK ' + r.spk_number : r.number}</div></td>
                    <td>{r.insurer_name ? <>{r.insurer_name}<div className="small muted">{r.customer_name}</div></> : r.customer_name}</td>
                    <td className="nowrap">{tanggal(r.finished_at)}</td>
                    <td className="r nowrap">{rupiah(r.amount)}</td>
                    <td className="r nowrap">{r.draft_invoice_id
                      ? <Link className="btn btn-sm" to={'/invoice/' + r.draft_invoice_id}>Lanjutkan draf invoice</Link>
                      : <Link className="btn btn-sm" to={'/work-order/' + r.work_order_id}>Buat invoice</Link>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <h3 className="section-title mt">Invoice belum lunas</h3>
        </>
      )}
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
        {shown.length > 0 && <ReportButtons report={() => ({
          title: 'Laporan piutang', fileName: `piutang_${today()}`,
          subtitle: `Invoice terbit yang belum lunas per ${tanggal(today())}` + (bucket !== null ? ` · umur ${BUCKETS[bucket][0]}` : ''),
          columns: [{ label: 'No. Invoice' }, { label: 'Jenis' }, { label: 'Ditagihkan ke' }, { label: 'No. Polisi' }, { label: 'Tanggal', type: 'date' },
          { label: 'Jatuh tempo', type: 'date' }, { label: 'Umur (hari)', type: 'number' }, { label: 'Total', type: 'money' }, { label: 'Dibayar', type: 'money' }, { label: 'Sisa', type: 'money' }],
          rows: shown.map((r) => [invoiceTitle(r), INV_KIND[r.kind], r.bill_to_name, r.plate_number, r.invoice_date, r.due_date, r.age, Number(r.total), Number(r.paid_amount), r.sisa]),
          totals: ['TOTAL (' + shown.length + ' invoice)', null, null, null, null, null, null, shown.reduce((s, r) => s + Number(r.total), 0), shown.reduce((s, r) => s + Number(r.paid_amount), 0), shown.reduce((s, r) => s + r.sisa, 0)],
        })} />}
      </div>
      {!shown.length ? <Empty>Tidak ada invoice yang belum lunas.</Empty> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>No. Invoice</th><th>Ditagihkan ke</th><th>No. Polisi</th><th>Tanggal</th><th>Jatuh tempo</th><th className="r">Umur</th><th className="r">Sisa</th><th>Status</th></tr></thead>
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
      {Object.keys(byCust).length > 0 && (
        <div className="section-head tight mt">
          <h3 className="section-title">Piutang per pelanggan</h3>
          <div className="row gap"><ReportButtons report={() => {
            const list = Object.entries(byCust).sort((a, b) => b[1] - a[1])
            return {
              title: 'Piutang per pelanggan', fileName: `piutang_per_pelanggan_${today()}`,
              subtitle: `Sisa invoice terbit yang belum lunas per ${tanggal(today())}`,
              columns: [{ label: 'Ditagihkan ke' }, { label: 'Invoice', type: 'number' }, { label: 'Sisa piutang', type: 'money' }],
              rows: list.map(([n, v]) => [n, rows.filter((r) => r.bill_to_name === n).length, v]),
              totals: ['TOTAL', rows.length, total],
            }
          }} /></div>
        </div>
      )}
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
    supabase.from('purchases').select('id, number, supplier_invoice_no, supplier_id, supplier:suppliers(name), purchase_date, due_date, total, paid_amount, pay_status, is_cancelled')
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
      {list.length > 0 && (
        <div className="filters">
          <ReportButtons label="per supplier" report={() => ({
            title: 'Laporan hutang supplier', fileName: `hutang_supplier_${today()}`,
            subtitle: `Nota pembelian yang belum lunas per ${tanggal(today())}`,
            columns: [{ label: 'Supplier' }, { label: 'Jatuh tempo ≤ 7 hari', type: 'money' }, { label: 'Terlambat', type: 'money' }, { label: 'Total hutang', type: 'money' }],
            rows: list.map((x) => [x.name, x.soon, x.late, x.total]),
            totals: ['TOTAL', list.reduce((s, x) => s + x.soon, 0), list.reduce((s, x) => s + x.late, 0), list.reduce((s, x) => s + x.total, 0)],
          })} />
          <ReportButtons label="per nota" report={() => ({
            title: 'Rincian hutang per nota', fileName: `hutang_per_nota_${today()}`,
            subtitle: `Nota pembelian yang belum lunas per ${tanggal(today())}`,
            columns: [{ label: 'No. Pembelian' }, { label: 'No. Nota supplier' }, { label: 'Supplier' }, { label: 'Tanggal', type: 'date' }, { label: 'Jatuh tempo', type: 'date' },
              { label: 'Total', type: 'money' }, { label: 'Dibayar', type: 'money' }, { label: 'Sisa', type: 'money' }],
            rows: rows.map((r) => [r.number, r.supplier_invoice_no, r.supplier?.name, r.purchase_date, r.due_date, Number(r.total), Number(r.paid_amount), sisa(r)]),
            totals: ['TOTAL (' + rows.length + ' nota)', null, null, null, null, rows.reduce((s, r) => s + Number(r.total), 0), rows.reduce((s, r) => s + Number(r.paid_amount), 0), rows.reduce((s, r) => s + sisa(r), 0)],
          })} />
        </div>
      )}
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
      supabase.from('stock_items').select('id, code, name, category, unit, min_stock').eq('is_active', true).limit(5000),
      supabase.from('stock_batches').select('item_id, qty_remaining, buy_price, sell_price').eq('branch_id', branch.id).gt('qty_remaining', 0),
      supabase.from('stock_movements').select('item_id').eq('branch_id', branch.id).lt('qty', 0).is('cancelled_at', null)
        .in('movement_type', ['keluar_work_order']).gte('created_at', new Date(Date.now() - 90 * 86400000).toISOString()).limit(10000),
    ]).then(([p, b, m]) => {
      const agg = {}
      for (const x of b.data || []) {
        const a = (agg[x.item_id] ||= { qty: 0, buy: 0, sell: 0 })
        a.qty += Number(x.qty_remaining); a.buy += Number(x.qty_remaining) * Number(x.buy_price); a.sell += Number(x.qty_remaining) * Number(x.sell_price)
      }
      const used = new Set((m.data || []).map((x) => x.item_id))
      const items = p.data || []
      const byCat = { sparepart: 0, material: 0 }
      for (const x of items) byCat[x.category] = (byCat[x.category] || 0) + (agg[x.id]?.buy || 0)
      setD({
        value: Object.values(agg).reduce((s, a) => s + a.buy, 0),
        sellValue: Object.values(agg).reduce((s, a) => s + a.sell, 0),
        byCat,
        qty: Object.fromEntries(Object.entries(agg).map(([k, a]) => [k, a.qty])),
        low: items.filter((x) => Number(x.min_stock) > 0 && (agg[x.id]?.qty || 0) <= Number(x.min_stock)),
        slow: items.filter((x) => agg[x.id]?.qty > 0 && !used.has(x.id)).map((x) => ({ ...x, ...agg[x.id] })).sort((a, b) => b.buy - a.buy),
        stock: items.filter((x) => agg[x.id]?.qty > 0).map((x) => ({ ...x, ...agg[x.id] }))
          .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name)),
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
      <div className="stat-row stat-row-3">
        <Link to="/stok?kategori=sparepart" className="stat"><b className="stat-money">{rupiah(d.byCat.sparepart)}</b><span>Stok sparepart (harga beli) →</span></Link>
        <Link to="/stok?kategori=material" className="stat"><b className="stat-money">{rupiah(d.byCat.material)}</b><span>Stok material (harga beli) →</span></Link>
      </div>
      <div className="filters">
        {d.stock.length > 0 && <ReportButtons label="daftar stok" report={() => ({
          title: 'Laporan stok gudang', fileName: `stok_gudang_${today()}`,
          subtitle: `Barang yang ada stok per ${tanggal(today())}`,
          columns: [{ label: 'Kode' }, { label: 'Nama' }, { label: 'Kategori' }, { label: 'Stok', type: 'number' }, { label: 'Satuan' },
            { label: 'Nilai (harga beli)', type: 'money' }, { label: 'Nilai (harga jual)', type: 'money' }],
          rows: d.stock.map((x) => [x.code, x.name, CATEGORY[x.category] || x.category, x.qty, x.unit, x.buy, x.sell]),
          totals: ['TOTAL', d.stock.length + ' barang', null, null, null, d.stock.reduce((t, x) => t + x.buy, 0), d.stock.reduce((t, x) => t + x.sell, 0)],
        })} />}
        {d.low.length > 0 && <ReportButtons label="stok minimum" report={() => ({
          title: 'Barang di bawah stok minimum', fileName: `stok_minimum_${today()}`,
          subtitle: `Per ${tanggal(today())}`,
          columns: [{ label: 'Kode' }, { label: 'Nama' }, { label: 'Kategori' }, { label: 'Stok', type: 'number' }, { label: 'Minimum', type: 'number' }, { label: 'Satuan' }],
          rows: d.low.map((x) => [x.code, x.name, CATEGORY[x.category] || x.category, d.qty[x.id] || 0, Number(x.min_stock), x.unit]),
        })} />}
      </div>
      <div className="section-head tight">
        <h3 className="section-title">Barang lambat laku</h3>
        {d.slow.length > 0 && <div className="row gap"><ReportButtons report={() => ({
          title: 'Barang lambat laku', fileName: `lambat_laku_${today()}`,
          subtitle: `Ada stok, tidak keluar ke nopol dalam 90 hari terakhir · per ${tanggal(today())}`,
          columns: [{ label: 'Kode' }, { label: 'Nama' }, { label: 'Kategori' }, { label: 'Stok', type: 'number' }, { label: 'Satuan' }, { label: 'Nilai (harga beli)', type: 'money' }],
          rows: d.slow.map((x) => [x.code, x.name, CATEGORY[x.category] || x.category, x.qty, x.unit, x.buy]),
          totals: ['TOTAL', d.slow.length + ' barang', null, null, null, d.slow.reduce((t, x) => t + x.buy, 0)],
        })} /></div>}
      </div>
      <p className="small muted">Ada stok, tetapi tidak keluar ke nopol mana pun dalam 90 hari terakhir.</p>
      {!d.slow.length ? <Empty>Tidak ada barang lambat laku.</Empty> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Kode</th><th>Nama</th><th>Kategori</th><th className="r">Stok</th><th className="r">Nilai (harga beli)</th></tr></thead>
            <tbody>
              {d.slow.map((x) => (
                <tr key={x.id}><td>{x.code}</td><td><Link to={'/stok/' + x.id}>{x.name}</Link></td><td><CategoryTag category={x.category} /></td><td className="r">{num(x.qty)} {x.unit}</td><td className="r nowrap">{rupiah(x.buy)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
