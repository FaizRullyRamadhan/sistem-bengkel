import { WO_STAGE, WO_STAGES, SHOWS_STAGE } from '../lib/roles'
import { hariSejak } from '../lib/format'

// Bar kecil 6 tahap + nama tahap saat ini, untuk kartu papan antrian & daftar work order
export function StageMeter({ w }) {
  if (!SHOWS_STAGE.includes(w.status) || !w.work_stage) return null
  const idx = WO_STAGES.indexOf(w.work_stage)
  const days = w.work_stage_at ? hariSejak(w.work_stage_at) : null
  return (
    <div className="stage-meter" title={`Tahap ${idx + 1} dari ${WO_STAGES.length}`}>
      <div className="stage-bar" aria-hidden>
        {WO_STAGES.map((s, i) => <span key={s} className={i < idx ? 'done' : i === idx ? 'now' : ''} />)}
      </div>
      <div className="stage-label small">
        <b>{idx + 1}/{WO_STAGES.length} {WO_STAGE[w.work_stage]}</b>
        {days !== null && <span className="muted"> · {days === 0 ? 'mulai hari ini' : `${days} hari`}</span>}
      </div>
    </div>
  )
}

export function stageText(w) {
  return SHOWS_STAGE.includes(w.status) && w.work_stage ? WO_STAGE[w.work_stage] : ''
}
