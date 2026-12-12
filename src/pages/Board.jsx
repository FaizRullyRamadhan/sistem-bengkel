import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Wrench } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { can, WO_STATUS, WO_ACTIVE, WO_STAGE, WO_STAGES } from '../lib/roles'
import { hariSejak } from '../lib/format'
import { WO_SELECT, SPK_WARN_DAYS } from '../lib/wo'
import { PageHead, Loading, SpkBadge } from '../components/ui'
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
              {col.map((w) => <WoCard key={w.id} w={w} />)}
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

function WoCard({ w }) {
  const days = hariSejak(w.entered_at)
  const mechs = (w.work_order_mechanics || []).map((m) => m.mechanic?.name).filter(Boolean)
  return (
    <Link to={`/work-order/${w.id}`} className={'wo-card ' + (w.has_spk ? 'is-spk' : 'no-spk') + (w.is_additional ? ' is-extra' : '')}>
      <div className="wo-card-top">
        <strong className="plate">{w.vehicle?.plate_number}</strong>
        <SpkBadge hasSpk={w.has_spk} />
      </div>
      {w.is_additional && <div className="extra-mark">Pengerjaan tambahan</div>}
      <div className="wo-veh">{[w.vehicle?.brand, w.vehicle?.model, w.vehicle?.color].filter(Boolean).join(' · ')}</div>
      <div className="small muted">{w.insurer?.name || w.customer?.name}</div>
      {w.complaint && <div className="small wo-complaint">{w.complaint}</div>}
      <StageMeter w={w} />
      <div className="wo-card-foot small">
        <span className={!w.has_spk && days > SPK_WARN_DAYS ? 'warn-text' : 'muted'}>{days === 0 ? 'Masuk hari ini' : `${days} hari`}</span>
        {mechs.length > 0 && <span className="muted wo-mech"><Wrench size={13} strokeWidth={1.75} aria-hidden />{mechs.join(', ')}</span>}
      </div>
    </Link>
  )
}
