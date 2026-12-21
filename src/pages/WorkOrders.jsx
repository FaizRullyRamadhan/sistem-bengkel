import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { can, WO_STATUS } from '../lib/roles'
import { likeTerm, tanggal } from '../lib/format'
import { WO_SELECT } from '../lib/wo'
import { PageHead, Loading, Empty, SpkBadge, StatusBadge } from '../components/ui'
import { stageText } from '../components/Stage'

export default function WorkOrders() {
  const { role, branch } = useAuth()
  const [sp] = useSearchParams()
  const [status, setStatus] = useState(sp.get('status') || 'aktif')
  const [spk, setSpk] = useState('')
  const [term, setTerm] = useState('')
  const [rows, setRows] = useState(null)

  useEffect(() => {
    const h = setTimeout(async () => {
      let q = supabase.from('work_orders').select(WO_SELECT).eq('branch_id', branch.id).order('entered_at', { ascending: false }).limit(200)
      if (status === 'aktif') q = q.in('status', ['antri', 'dikerjakan', 'menunggu_sparepart', 'selesai'])
      else if (status) q = q.eq('status', status)
      if (spk) q = q.eq('has_spk', spk === 'sudah')
      if (term.trim()) {
        const { data: vs } = await supabase.from('vehicles').select('id').ilike('plate_number', likeTerm(term.replace(/\s+/g, '%')))
        const ids = (vs || []).map((v) => v.id)
        const t = likeTerm(term)
        q = q.or([`number.ilike.${t}`, `spk_number.ilike.${t}`, ids.length && `vehicle_id.in.(${ids.join(',')})`].filter(Boolean).join(','))
      }
      const { data } = await q
      setRows(data || [])
    }, 250)
    return () => clearTimeout(h)
  }, [status, spk, term, branch.id])

  return (
    <div>
      <PageHead title="Work Order">
        {can(role, 'createWorkOrders') && <Link className="btn btn-primary" to="/work-order/baru">+ Kendaraan masuk</Link>}
      </PageHead>
      <div className="filters">
        <input className="grow" placeholder="Cari no. polisi, no. WO, atau no. SPK…" value={term} onChange={(e) => setTerm(e.target.value)} />
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="aktif">Masih di bengkel</option>
          <option value="">Semua status</option>
          {Object.entries(WO_STATUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <select value={spk} onChange={(e) => setSpk(e.target.value)}>
          <option value="">Semua SPK</option>
          <option value="belum">Belum SPK</option>
          <option value="sudah">Sudah SPK</option>
        </select>
      </div>
      {!rows ? <Loading /> : !rows.length ? <Empty>Tidak ada work order.</Empty> : (
        <div className="list">
          {rows.map((w) => (
            <Link key={w.id} to={`/work-order/${w.id}`} className={'list-row wo-row ' + (w.has_spk ? 'is-spk' : 'no-spk')}>
              <strong className="plate">{w.vehicle?.plate_number}</strong>
              <div className="grow">
                {w.number} {w.is_additional && <span className="badge badge-extra">Tambahan</span>} <span className="muted small">· {tanggal(w.entered_at)}</span>
                <div className="muted small">{[w.vehicle?.brand, w.vehicle?.model].filter(Boolean).join(' ')} · {w.insurer?.name || w.customer?.name}{w.spk_number ? ' · SPK ' + w.spk_number : ''}</div>
              </div>
              <SpkBadge hasSpk={w.has_spk} />
              {w.awaiting_unit && w.status === 'antri' && <span className="badge badge-out">Belum masuk</span>}
              <StatusBadge status={w.status} labels={WO_STATUS} />
              {stageText(w) && <span className="small muted">{stageText(w)}</span>}
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
