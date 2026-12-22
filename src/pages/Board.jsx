import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { can, WO_STATUS, WO_ACTIVE, WO_STAGE, WO_STAGES } from '../lib/roles'
import { hariSejak, tanggalJam, tanggalJamSingkat } from '../lib/format'
import { WO_SELECT, SPK_WARN_DAYS, AWAITING_COL, AWAITING_LABEL } from '../lib/wo'
import { PageHead, Loading } from '../components/ui'
import { countLowStock } from './Stock'
import { StageMeter } from '../components/Stage'

export default function Board() {
  const { role, branch } = useAuth()
  const [rows, setRows] = useState(null)
  const [spk, setSpk] = useState('') // '' | 'belum' | 'sudah'
  const [unit, setUnit] = useState('') // '' | 'belum' | 'sudah' (unit sudah masuk bengkel)
  const [mobileCol, setMobileCol] = useState('antri')
  const [lowStock, setLowStock] = useState(0)
  const seeStock = can(role, 'viewStock')
  const [debtDue, setDebtDue] = useState(null)
  const seeDebt = can(role, 'payPurchases')
  const [arDue, setArDue] = useState(null)

  const load = useCallback(async () => {
    const { data } = await supabase.from('work_orders').select(WO_SELECT)
      .eq('branch_id', branch.id).in('status', WO_ACTIVE).order('entered_at')
    setRows(data || [])
  }, [branch.id])

  useEffect(() => {
    if (seeStock) countLowStock(branch.id).then(setLowStock)
    if (seeDebt) {
      const soon = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10)
      supabase.from('purchases').select('due_date').eq('branch_id', branch.id).eq('is_cancelled', false)
        .neq('pay_status', 'lunas').not('due_date', 'is', null).lte('due_date', soon)
        .then(({ data }) => setDebtDue(data || []))
      supabase.from('invoices').select('id').eq('branch_id', branch.id).eq('status', 'terbit')
        .neq('pay_status', 'lunas').lte('due_date', soon)
        .then(({ data }) => setArDue(data || []))
    }
  }, [seeStock, seeDebt, branch.id])

  useEffect(() => {
    load()
    // Segarkan otomatis tiap 60 detik dan saat kembali ke tab ini
    const t = setInterval(load, 60000)
    const onFocus = () => document.visibilityState === 'visible' && load()
    document.addEventListener('visibilitychange', onFocus)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onFocus) }
  }, [load])

  if (!rows) return <Loading />
  const filtered = rows.filter((w) => (!spk || (spk === 'sudah' ? w.has_spk : !w.has_spk))
    && (!unit || (unit === 'sudah' ? !w.awaiting_unit : w.awaiting_unit)))
  const countBelum = rows.filter((w) => !w.has_spk).length
  const countSudah = rows.length - countBelum
  const countOut = rows.filter((w) => w.awaiting_unit).length
  const countIn = rows.length - countOut
  const late = rows.filter((w) => !w.awaiting_unit && !w.has_spk && hariSejak(w.entered_at) > SPK_WARN_DAYS)
  // Kolom "Menunggu Unit" hanya tampil bila ada unit yang belum masuk
  const cols = countOut ? [AWAITING_COL, ...WO_ACTIVE] : WO_ACTIVE
  const inCol = (w, c) => (c === AWAITING_COL ? w.awaiting_unit : !w.awaiting_unit && w.status === c)
  const colLabel = (c) => (c === AWAITING_COL ? AWAITING_LABEL : WO_STATUS[c])
  const col0 = cols.includes(mobileCol) ? mobileCol : 'antri'

  return (
    <div>
      <PageHead title="Papan Antrian" sub={`${countIn} kendaraan di bengkel` + (countOut ? ` · ${countOut} belum masuk` : '')}>
        <button className="btn" onClick={load}>Segarkan</button>
        {can(role, 'createWorkOrders') && <Link className="btn btn-primary" to="/work-order/baru">+ Kendaraan masuk</Link>}
      </PageHead>

      {/* Dua filter bisa digabung, mis. Sudah SPK + Belum masuk = SPK sudah terbit tapi unit belum datang */}
      <div className="stat-row stat-row-4">
        <button className={'stat stat-nospk' + (spk === 'belum' ? ' on' : '')} onClick={() => setSpk(spk === 'belum' ? '' : 'belum')}>
          <b>{countBelum}</b><span>Belum SPK</span>
        </button>
        <button className={'stat stat-spk' + (spk === 'sudah' ? ' on' : '')} onClick={() => setSpk(spk === 'sudah' ? '' : 'sudah')}>
          <b>{countSudah}</b><span>Sudah SPK</span>
        </button>
        <button className={'stat stat-unit-out' + (unit === 'belum' ? ' on' : '')} onClick={() => setUnit(unit === 'belum' ? '' : 'belum')}>
          <b>{countOut}</b><span>Unit belum masuk</span>
        </button>
        <button className={'stat stat-unit-in' + (unit === 'sudah' ? ' on' : '')} onClick={() => setUnit(unit === 'sudah' ? '' : 'sudah')}>
          <b>{countIn}</b><span>Unit sudah masuk</span>
        </button>
      </div>
      {(spk || unit) && (
        <p className="small muted board-filter">
          Menampilkan: {[spk && (spk === 'sudah' ? 'Sudah SPK' : 'Belum SPK'), unit && (unit === 'sudah' ? 'unit sudah masuk' : 'unit belum masuk')].filter(Boolean).join(', ')} ({filtered.length}).{' '}
          <button className="btn btn-link" onClick={() => { setSpk(''); setUnit('') }}>Tampilkan semua</button>
        </p>
      )}

      {late.length > 0 && (
        <div className="alert alert-warn">
          {late.length} kendaraan sudah lebih dari {SPK_WARN_DAYS} hari belum terbit SPK: {late.map((w) => w.vehicle?.plate_number).join(', ')}
        </div>
      )}

      {arDue?.length > 0 && (
        <div className="alert alert-warn">
          {arDue.length} invoice pelanggan jatuh tempo dalam 7 hari atau sudah lewat. <Link to="/laporan?tab=piutang">Lihat piutang →</Link>
        </div>
      )}
      {debtDue?.length > 0 && (
        <div className="alert alert-warn">
          {debtDue.length} hutang supplier jatuh tempo dalam 7 hari atau sudah lewat. <Link to="/pembelian?status=belum_lunas">Lihat hutang →</Link>
        </div>
      )}
      {lowStock > 0 && (
        <div className="alert alert-warn">
          {lowStock} barang gudang di bawah stok minimum. <Link to="/stok?filter=minimum">Lihat daftarnya →</Link>
        </div>
      )}

      <div className="seg board-tabs">
        {cols.map((s) => (
          <button key={s} className={col0 === s ? 'on' : ''} onClick={() => setMobileCol(s)}>
            {colLabel(s)} ({filtered.filter((w) => inCol(w, s)).length})
          </button>
        ))}
      </div>

      <div className="board" style={{ gridTemplateColumns: `repeat(${cols.length}, minmax(0, 1fr))` }}>
        {cols.map((s) => {
          const col = filtered.filter((w) => inCol(w, s))
          return (
            <section key={s} className={'board-col col-' + s + (col0 === s ? ' m-show' : '')}>
              <h3>{colLabel(s)} <span className="count">{col.length}</span></h3>
              {s === AWAITING_COL && <p className="small muted col-note">Sudah dicatat, unit belum datang ke bengkel.</p>}
              {s === 'dikerjakan' && col.length > 0 && (
                <div className="stage-sum">
                  {WO_STAGES.map((st) => {
                    const n = col.filter((w) => w.work_stage === st).length
                    return n > 0 && <span key={st}>{WO_STAGE[st]} {n}</span>
                  })}
                </div>
              )}
              {groupByVehicle(col).map((g) => <VehicleCard key={g[0].id} list={g} all={rows} />)}
              {!col.length && <div className="board-empty">Kosong</div>}
            </section>
          )
        })}
      </div>
      <p className="board-foot small muted">
        Kendaraan berstatus <b>Diambil</b> atau <b>Batal</b> tidak tampil di papan ini.{' '}
        <Link to="/work-order?status=diambil">Lihat kendaraan yang sudah diambil →</Link>
      </p>
    </div>
  )
}

// WO dalam satu kolom dikelompokkan per kendaraan: WO utama dulu, lalu tambahan
// sesuai urutan masuk. Kolom sudah urut entered_at, jadi kelompok ikut urutan WO pertamanya.
function groupByVehicle(col) {
  const map = new Map()
  for (const w of col) {
    const key = w.vehicle_id || w.id
    if (!map.has(key)) map.set(key, [])
    map.get(key).push(w)
  }
  return [...map.values()].map((g) => [...g].sort((a, b) => (a.is_additional - b.is_additional) || (a.entered_at < b.entered_at ? -1 : 1)))
}

function SpkDot({ hasSpk }) {
  return <span className={'dot ' + (hasSpk ? 'dot-spk' : 'dot-nospk')}>{hasSpk ? 'Sudah SPK' : 'Belum SPK'}</span>
}

function UnitDot() {
  return <span className="dot dot-out">Belum masuk</span>
}

function Days({ w, short }) {
  if (w.awaiting_unit) return <UnitDot />
  const days = hariSejak(w.entered_at)
  const tgl = new Date(w.entered_at).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })
  const lama = days === 0 ? 'hari ini' : `${days} hari`
  return (
    <span className={!w.has_spk && days > SPK_WARN_DAYS ? 'warn-text' : 'muted'} title={'Masuk ' + tanggalJam(w.entered_at)}>
      {short ? (days === 0 ? 'Hari ini' : lama) : days === 0 ? 'Masuk hari ini' : `Masuk ${tgl} · ${lama}`}
    </span>
  )
}

// Kapan progress (status / tahap / unit datang) terakhir diubah
function Progress({ w }) {
  const at = w.progress_at || w.work_stage_at || w.entered_at
  return <div className="vc-progress" title="Terakhir progress diubah">Progress diubah {tanggalJamSingkat(at)}</div>
}

function VehicleHead({ w, n }) {
  const veh = [w.vehicle?.brand, w.vehicle?.model, w.vehicle?.color].filter(Boolean).join(' · ')
  const who = w.insurer?.name || w.customer?.name
  return (
    <div className="vc-head">
      <strong className="plate">{w.vehicle?.plate_number}</strong>
      <span className="vc-meta">{veh && <b>{veh}</b>}{veh && who && ' · '}{who}</span>
      {n > 1 && <span className="vc-n">{n} WO</span>}
    </div>
  )
}

// Label baris WO: Utama / Tambahan N / Tambahan dari WO lain (induk di kolom lain)
function extraLabel(w, list, all) {
  if (!w.is_additional) return 'Utama'
  const inGroup = list.some((x) => x.id === w.parent_work_order_id)
  if (inGroup) return 'Tambahan ' + (list.filter((x) => x.is_additional).indexOf(w) + 1)
  const parent = all.find((x) => x.id === w.parent_work_order_id)
  return parent ? `Tambahan dari ${parent.number}` : 'Tambahan'
}

function VehicleCard({ list, all }) {
  const first = list[0]
  if (list.length === 1) {
    const w = first
    return (
      <Link to={`/work-order/${w.id}`} className={'wo-card vc ' + (w.has_spk ? 'is-spk' : 'no-spk') + (w.awaiting_unit ? ' unit-out' : '')}>
        <VehicleHead w={w} n={1} />
        {w.is_additional && <div className="vc-extra">{extraLabel(w, list, all)}</div>}
        {w.complaint && <div className="small wo-complaint">{w.complaint}</div>}
        <StageMeter w={w} />
        <div className="vc-single small"><SpkDot hasSpk={w.has_spk} /><Days w={w} /></div>
        <Progress w={w} />
      </Link>
    )
  }
  return (
    <div className="wo-card vc vc-multi">
      <VehicleHead w={first} n={list.length} />
      {list.map((w) => (
        <Link key={w.id} to={`/work-order/${w.id}`} className={'vc-row ' + (w.has_spk ? 'is-spk' : 'no-spk') + (w.awaiting_unit ? ' unit-out' : '')}>
          <div className="vc-row-main small">
            <span className={'vc-lbl' + (w.is_additional ? ' is-extra' : '')}>{extraLabel(w, list, all)}</span>
            <span className="vc-no">{w.number}</span>
            <span className="vc-rt"><SpkDot hasSpk={w.has_spk} /><Days w={w} short /></span>
          </div>
          <StageMeter w={w} />
          <Progress w={w} />
        </Link>
      ))}
    </div>
  )
}
