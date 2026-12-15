import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { can, WO_STATUS, WO_ACTIVE, WO_STAGE, WO_STAGES } from '../lib/roles'
import { hariSejak } from '../lib/format'
import { WO_SELECT, SPK_WARN_DAYS } from '../lib/wo'
import { PageHead, Loading } from '../components/ui'
import { countLowStock } from './Stock'
import { StageMeter } from '../components/Stage'

export default function Board() {
  const { role, branch } = useAuth()
  const [rows, setRows] = useState(null)
  const [spk, setSpk] = useState('') // '' | 'belum' | 'sudah'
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
  const filtered = rows.filter((w) => !spk || (spk === 'sudah' ? w.has_spk : !w.has_spk))
  const countBelum = rows.filter((w) => !w.has_spk).length
  const countSudah = rows.length - countBelum
  const late = rows.filter((w) => !w.has_spk && hariSejak(w.entered_at) > SPK_WARN_DAYS)

  return (
    <div>
      <PageHead title="Papan Antrian" sub={`${rows.length} kendaraan di bengkel`}>
        <button className="btn" onClick={load}>Segarkan</button>
        {can(role, 'createWorkOrders') && <Link className="btn btn-primary" to="/work-order/baru">+ Kendaraan masuk</Link>}
      </PageHead>

      <div className="stat-row">
        <button className={'stat stat-nospk' + (spk === 'belum' ? ' on' : '')} onClick={() => setSpk(spk === 'belum' ? '' : 'belum')}>
          <b>{countBelum}</b><span>Belum SPK</span>
        </button>
        <button className={'stat stat-spk' + (spk === 'sudah' ? ' on' : '')} onClick={() => setSpk(spk === 'sudah' ? '' : 'sudah')}>
          <b>{countSudah}</b><span>Sudah SPK</span>
        </button>
        {WO_ACTIVE.map((s) => (
          <div key={s} className="stat"><b>{rows.filter((w) => w.status === s).length}</b><span>{WO_STATUS[s]}</span></div>
        ))}
      </div>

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
        {WO_ACTIVE.map((s) => (
          <button key={s} className={mobileCol === s ? 'on' : ''} onClick={() => setMobileCol(s)}>
            {WO_STATUS[s]} ({filtered.filter((w) => w.status === s).length})
          </button>
        ))}
      </div>

      <div className="board">
        {WO_ACTIVE.map((s) => {
          const col = filtered.filter((w) => w.status === s)
          return (
            <section key={s} className={'board-col' + (mobileCol === s ? ' m-show' : '')}>
              <h3>{WO_STATUS[s]} <span className="count">{col.length}</span></h3>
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

function Days({ w, short }) {
  const days = hariSejak(w.entered_at)
  return <span className={!w.has_spk && days > SPK_WARN_DAYS ? 'warn-text' : 'muted'}>{days === 0 ? (short ? 'Hari ini' : 'Masuk hari ini') : `${days} hari`}</span>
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
      <Link to={`/work-order/${w.id}`} className={'wo-card vc ' + (w.has_spk ? 'is-spk' : 'no-spk')}>
        <VehicleHead w={w} n={1} />
        {w.is_additional && <div className="vc-extra">{extraLabel(w, list, all)}</div>}
        {w.complaint && <div className="small wo-complaint">{w.complaint}</div>}
        <StageMeter w={w} />
        <div className="vc-single small"><SpkDot hasSpk={w.has_spk} /><Days w={w} /></div>
      </Link>
    )
  }
  return (
    <div className="wo-card vc vc-multi">
      <VehicleHead w={first} n={list.length} />
      {list.map((w) => (
        <Link key={w.id} to={`/work-order/${w.id}`} className={'vc-row ' + (w.has_spk ? 'is-spk' : 'no-spk')}>
          <div className="vc-row-main small">
            <span className={'vc-lbl' + (w.is_additional ? ' is-extra' : '')}>{extraLabel(w, list, all)}</span>
            <span className="vc-no">{w.number}</span>
            <span className="vc-rt"><SpkDot hasSpk={w.has_spk} /><Days w={w} short /></span>
          </div>
          <StageMeter w={w} />
        </Link>
      ))}
    </div>
  )
}
