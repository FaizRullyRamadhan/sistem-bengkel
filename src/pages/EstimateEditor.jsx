import { ArrowUp, ArrowDown, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { supabase, errMsg } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { can, EST_STATUS } from '../lib/roles'
import { rupiah, tanggal, num, SECTIONS, sectionLabel } from '../lib/format'
import { VEHICLE_SELECT, finishedVehicleIds } from '../lib/queries'
import { InsuranceFields, insuranceFrom, resolveInsurance } from '../components/VehicleForm'
import { PageHead, Field, Loading, ErrorBox, NumberInput, StatusBadge, useToast, findMissing, missingMessage, confirmDialog } from '../components/ui'
import VehiclePicker from '../components/VehiclePicker'
import { PartPickerModal, ServicePickerModal, CatalogAddModal, lineTotal, hasFinal, estimateGroups, partKey, partNo, partHistoryForVehicle, historyText } from '../components/ItemPickers'
import EstimatePreview, { fetchEstimate, fetchSigners, downloadEstimateXlsx } from '../components/EstimatePreview'
import { useLetterheads, defaultLetterhead, resolveLetterhead, LetterheadOptions } from '../lib/letterhead'
import { useFormDraft, DraftNotice } from '../lib/draft'

const EST_SELECT = `*, vehicle:vehicles(${VEHICLE_SELECT}), insurer:customers!estimates_insurer_id_fkey(id, name),
  work_order:work_orders!estimates_work_order_id_fkey(id, number, status),
  parent_wo:work_orders!estimates_parent_work_order_id_fkey(id, number),
  estimate_items(*, part:parts(code))`

export default function EstimateEditor() {
  const { id } = useParams()
  const [sp] = useSearchParams()
  const nav = useNavigate()
  const toast = useToast()
  const { role, branch } = useAuth()

  const [est, setEst] = useState(null) // header
  const [items, setItems] = useState([])
  const [versions, setVersions] = useState([])
  const [picker, setPicker] = useState(null) // 'part' | 'jasa'
  const [pickedCount, setPickedCount] = useState(0) // baris ditambah selama pop-up pilih terbuka
  const [lastSection, setLastSection] = useState('kabin') // kategori terakhir dipakai di pop-up pilih
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [dirty, setDirty] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [partHistory, setPartHistory] = useState(null) // sparepart yang pernah dipasang di kendaraan ini
  const [catalogRow, setCatalogRow] = useState(null) // indeks baris manual yang sedang disimpan ke katalog
  const [catalogDone, setCatalogDone] = useState(() => new Set()) // baris estimasi terkunci yang sudah disimpan ke katalog
  const [bulkDisc, setBulkDisc] = useState({ sparepart: 0, jasa: 0 }) // diskon % untuk semua part / semua jasa
  const kops = useLetterheads(est?.branch_id || branch.id)

  const load = useCallback(async () => {
    setError('')
    if (!id) {
      const head = { status: 'draf', is_latest: true, revision: 0, vehicle: null, ...insuranceFrom(null), km: '', complaint: '', notes: '', discount_total: 0, work_order_id: sp.get('wo') || null, is_additional: false, parent_work_order_id: null }
      const vid = sp.get('vehicle')
      const woParam = sp.get('wo') || sp.get('parent')
      if (woParam) {
        const { data: wo } = await supabase.from('work_orders').select(`id, number, km_in, complaint, insurer_id, insured_name, insurer:customers!work_orders_insurer_id_fkey(id, name), vehicle:vehicles(${VEHICLE_SELECT})`).eq('id', woParam).single()
        if (wo) {
          Object.assign(head, { vehicle: wo.vehicle, km: wo.km_in ?? '', complaint: wo.complaint || '', ...insuranceFrom(wo) })
          // Work order yang sudah punya estimasi -> estimasi ini menjadi pengerjaan tambahan (unit baru)
          if (sp.get('parent') || await woHasEstimate(wo.id)) {
            Object.assign(head, { is_additional: true, parent_work_order_id: wo.id, parent_wo: { id: wo.id, number: wo.number }, work_order_id: null, complaint: '' })
            // Kop surat ikut estimasi work order asal
            const { data: kop } = await supabase.rpc('wo_letterhead', { p_wo: wo.id })
            if (kop) head.letterhead_id = kop
          } else {
            Object.assign(head, { work_order_id: wo.id, work_order: { id: wo.id, number: wo.number } })
          }
        }
      } else if (vid) {
        const { data: v } = await supabase.from('vehicles').select(VEHICLE_SELECT).eq('id', vid).single()
        head.vehicle = v
        Object.assign(head, insuranceFrom(v))
        if (v) Object.assign(head, await openWorkOrderFor(v.id))
      }
      // Pengerjaan tambahan dari work order asal tetap boleh walaupun kendaraannya sudah Selesai
      if (head.vehicle && !(head.is_additional && head.parent_work_order_id) && (await finishedVehicleIds([head.vehicle.id])).has(head.vehicle.id)) {
        setError(`Kendaraan ${head.vehicle.plate_number} sudah selesai dikerjakan (menunggu diambil), jadi tidak bisa dibuatkan estimasi baru. Jika masih ada pekerjaan, buka work order-nya lalu pilih "+ Pengerjaan tambahan".`)
        Object.assign(head, NO_LINK, { vehicle: null })
      }
      setEst(head); setItems([]); setVersions([]); setDirty(false); setBulkDisc({ sparepart: 0, jasa: 0 })
      return
    }
    const { data, error } = await supabase.from('estimates').select(EST_SELECT).eq('id', id).single()
    if (error) return setError(errMsg(error))
    const its = (data.estimate_items || []).sort((a, b) => a.sort_order - b.sort_order).map((i) => ({ ...i, qty: Number(i.qty), unit_price: Number(i.unit_price), discount_percent: Number(i.discount_percent), section: i.section || 'kabin', _code: i.part?.code, part_no: partNo(i), final_total: i.final_total === null ? null : Number(i.final_total) }))
    setEst({ ...data, km: data.km ?? '', ...insuranceFrom(data), complaint: data.complaint || '', notes: data.notes || '', discount_total: Number(data.discount_total) })
    setItems(inGroupOrder(its))
    setBulkDisc({ sparepart: commonDiscount(its, 'sparepart'), jasa: commonDiscount(its, 'jasa') })
    setDirty(false)
    const { data: vs } = await supabase.from('estimates').select('id, revision, status, total, created_at').eq('number', data.number).eq('branch_id', data.branch_id).order('revision')
    setVersions(vs || [])
  }, [id, sp])

  useEffect(() => { load() }, [load])

  // Work order estimasi ini sudah masuk invoice terbit: estimasi tidak bisa direvisi lagi
  const [woInvoiced, setWoInvoiced] = useState(false)
  const woId = est?.work_order_id
  useEffect(() => {
    let live = true
    setWoInvoiced(false)
    if (woId) supabase.rpc('wo_is_invoiced', { p_wo: woId }).then(({ data }) => live && setWoInvoiced(Boolean(data)))
    return () => { live = false }
  }, [woId])

  const vehicleId = est?.vehicle?.id
  const estNumber = est?.number
  useEffect(() => {
    let live = true
    setPartHistory(null)
    if (vehicleId) partHistoryForVehicle(vehicleId, estNumber).then((m) => live && setPartHistory(m))
    return () => { live = false }
  }, [vehicleId, estNumber])

  const subtotal = useMemo(() => items.reduce((s, i) => s + lineTotal(i), 0), [items])
  const total = Math.max(subtotal - Number(est?.discount_total || 0), 0)

  // Isian yang belum disimpan tetap ada walau keluar halaman lalu kembali
  const draftOn = est && can(role, 'editEstimates') && est.status === 'draf' && est.is_latest
  const draft = useFormDraft(draftOn ? 'estimasi:' + (est.id || 'baru?' + sp.toString()) : null,
    { est, items, bulkDisc }, {
      dirty, strict: Boolean(est?.id),
      onRestore: (d) => { setEst(d.est); setItems(d.items); setBulkDisc(d.bulkDisc); setDirty(true) },
      onDiscard: (d) => { setEst(d.est); setItems(d.items); setBulkDisc(d.bulkDisc); setDirty(false) },
    })

  if (!est) return error ? <ErrorBox error={error} /> : <Loading />

  const editable = can(role, 'editEstimates') && est.status === 'draf' && est.is_latest
  const canStatus = can(role, 'editEstimates') && est.is_latest && est.id
  const seePrice = can(role, 'viewSellPrice') // Gudang melihat isi estimasi tanpa harga
  const setHead = (patch) => { setEst({ ...est, ...patch }); setDirty(true) }
  const setItem = (idx, patch) => { setItems(items.map((it, i) => (i === idx ? { ...it, ...patch } : it))); setDirty(true) }
  // Qty / harga / Disc % diubah di baris yang memakai jumlah nego: jumlah nego tidak berubah sendiri,
  // tapi baris ditandai supaya pengguna memilih hitung ulang atau tetap memakai jumlah nego.
  const setNum = (idx, patch) => setItem(idx, hasFinal(items[idx]) ? { ...patch, _negoAsk: true } : patch)
  const negoAsk = items.filter((it) => it._negoAsk && hasFinal(it)).length
  // Indeks baris sparepart yang sama dengan baris sebelumnya (dobel di estimasi ini)
  const dupRows = new Set()
  items.forEach((it, i) => { const k = partKey(it); if (k && items.findIndex((x) => partKey(x) === k) < i) dupRows.add(i) })
  // Kelompok seperti cetak estimasi (I Part kabin, II Part boks, III Jasa kabin, IV Jasa boks), indeks asli tetap dibawa
  const groups = estimateGroups(items.map((it, idx) => ({ ...it, _idx: idx }))).filter((g) => g.items.length)
    .map((g, n) => ({ ...g, no: ROMAN[n] }))
  const rowNo = new Map(groups.flatMap((g) => g.items.map((it, n) => [it._idx, `${g.no}.${n + 1}`])))
  // Pasang diskon yang sama ke semua baris part / jasa. Tiap baris tetap bisa diubah atau dinolkan sendiri.
  const applyBulk = (type) => {
    const d = Math.min(100, Number(bulkDisc[type]) || 0)
    const n = items.filter((it) => it.item_type === type).length
    if (!n) return toast(`Belum ada baris ${type === 'sparepart' ? 'sparepart' : 'jasa'}.`, 'error')
    setItems(items.map((it) => (it.item_type === type ? { ...it, discount_percent: d, ...(hasFinal(it) ? { _negoAsk: true } : {}) } : it)))
    setDirty(true)
    toast(d ? `Diskon ${num(d)}% dipasang ke ${n} baris ${type === 'sparepart' ? 'part' : 'jasa'}` : `Diskon ${n} baris ${type === 'sparepart' ? 'part' : 'jasa'} dihapus`)
  }
  // Baris baru ikut diskon semua part / jasa yang sedang berlaku. Pop-up tetap terbuka
  // supaya bisa menambah banyak item sekaligus.
  const addItem = (it) => {
    setItems((prev) => [...prev, { ...it, discount_percent: Math.min(100, Number(bulkDisc[it.item_type]) || 0) }])
    setLastSection(it.section); setDirty(true); setPickedCount((n) => n + 1)
  }
  const addQty = (idx) => {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, qty: Number(it.qty || 0) + 1 } : it)))
    setDirty(true); setPickedCount((n) => n + 1)
  }
  const openPicker = (kind) => { setPickedCount(0); setPicker(kind) }
  // Pop-up ditutup (Selesai & simpan, X, Esc, klik di luar): simpan otomatis bila ada item baru
  async function closePicker() {
    setPicker(null)
    if (!pickedCount || !editable) return
    setPickedCount(0)
    if (!est.vehicle) return toast('Item ditambahkan. Pilih kendaraan dulu, lalu klik Simpan draf.', 'error')
    if (items.some((it) => !String(it.description || '').trim())) {
      return toast('Item ditambahkan. Isi keterangan baris manual yang masih kosong, lalu klik Simpan.', 'error')
    }
    await save()
  }
  // Ganti kategori: baris pindah ke kelompok barunya, di urutan paling bawah
  const changeSection = (idx, section) => {
    setItems([...items.filter((_, i) => i !== idx), { ...items[idx], section }]); setDirty(true)
  }
  const removeItem = (idx) => { setItems(items.filter((_, i) => i !== idx)); setDirty(true) }
  // Naik / turun hanya di dalam kelompoknya (mis. Part Boks), karena tampilan dikelompokkan seperti cetak
  const move = (idx, d) => {
    let j = idx + d
    while (j >= 0 && j < items.length && groupKey(items[j]) !== groupKey(items[idx])) j += d
    if (j < 0 || j >= items.length) return
    const arr = [...items]; [arr[idx], arr[j]] = [arr[j], arr[idx]]; setItems(arr); setDirty(true)
  }

  async function save() {
    if (negoAsk && !(await confirmDialog(`${negoAsk} baris memakai jumlah nego, padahal qty, harga, atau Disc %-nya sudah diubah. Jumlah baris itu tetap angka nego (tidak dihitung ulang). Lanjut simpan?`,
      { title: 'Jumlah nego belum dicek', ok: 'Simpan dengan jumlah nego', cancel: 'Periksa dulu' }))) return false
    const missing = findMissing(document.getElementById('estimate-form'))
    if (!est.vehicle) missing.unshift('Kendaraan')
    if (missing.length) { const m = missingMessage(missing); setError(m); toast(m, 'error'); return false }
    let ok = false
    setBusy(true); setError('')
    try {
      const head = {
        vehicle_id: est.vehicle.id, customer_id: est.vehicle.customer_id,
        ...(await resolveInsurance(est)), km: est.km === '' ? null : Number(est.km),
        complaint: est.complaint || null, notes: est.notes || null, discount_total: Number(est.discount_total) || 0,
      }
      const kopId = est.letterhead_id || defaultLetterhead(kops)?.id
      if (kopId) head.letterhead_id = kopId
      let estId = est.id
      if (!estId) {
        const { data, error } = await supabase.from('estimates').insert({ ...head, branch_id: branch.id, work_order_id: est.work_order_id || null, is_additional: Boolean(est.is_additional), parent_work_order_id: est.parent_work_order_id || null }).select('id').single()
        if (error) throw error
        estId = data.id
      } else {
        const { error } = await supabase.from('estimates').update(head).eq('id', estId)
        if (error) throw error
      }
      const payload = inGroupOrder(items).map(({ item_type, part_id, batch_id, service_id, description, part_no, qty, unit, unit_price, discount_percent, section, final_total }) =>
        ({ item_type, part_id, batch_id, service_id, description, part_no: item_type === 'sparepart' ? (part_no || '').trim() : '', qty: qty || 1, unit, unit_price: unit_price || 0, discount_percent: discount_percent || 0, section: section || 'kabin', final_total: hasFinal({ final_total }) ? Math.round(Number(final_total)) : null }))
      const { error } = await supabase.rpc('save_estimate_items', { p_estimate_id: estId, p_items: payload })
      if (error) throw error
      toast('Estimasi disimpan')
      ok = estId
      draft.clear()
      if (!est.id) setDirty(false)
      if (!est.id) nav(`/estimasi/${estId}`, { replace: true })
      else await load()
    } catch (err) { setError(errMsg(err)) }
    setBusy(false)
    return ok
  }

  // Simpan dulu perubahan yang belum disimpan, supaya pratinjau sesuai isi layar
  async function openPreview() {
    if (dirty && editable && !(await save())) return
    setPreviewOpen(true)
  }

  // Unduh Excel langsung (simpan dulu kalau ada perubahan, supaya isinya sesuai layar)
  async function excel() {
    if (dirty && editable && !(await save())) return
    setBusy(true)
    try {
      const d = await fetchEstimate(est.id)
      const { data: kops } = await supabase.from('letterheads').select('*').eq('branch_id', d.branch_id)
        .order('is_default', { ascending: false }).order('sort_order').order('created_at')
      const kop = resolveLetterhead(kops, d.letterhead_id, d.branch)
      const signers = await fetchSigners(d.branch_id)
      await downloadEstimateXlsx(d, kop, signers.find((x) => x.is_default))
    } catch (err) { setError(errMsg(err)) }
    setBusy(false)
  }

  async function revise() {
    setBusy(true); setError('')
    const { data, error } = await supabase.rpc('revise_estimate', { p_estimate_id: est.id })
    setBusy(false)
    if (error) return setError(errMsg(error))
    toast('Revisi baru dibuat')
    nav(`/estimasi/${data}`)
  }

  async function toWorkOrder() {
    if (!items.length) return setError('Tambahkan minimal satu baris sparepart atau jasa dulu.')
    let estId = est.id
    if (!estId || (dirty && editable)) {
      estId = await save()
      if (!estId) return
    }
    setBusy(true); setError('')
    const { data, error } = await supabase.rpc('apply_estimate_to_work_order', { p_estimate_id: estId })
    setBusy(false)
    if (error) return setError(errMsg(error))
    toast(est.work_order_id ? 'Work order diperbarui dari estimasi' : 'Estimasi masuk ke work order')
    nav(`/work-order/${data}`)
  }

  // Hapus draf revisi terakhir: versi sebelumnya kembali jadi versi terbaru
  async function removeRevision() {
    if (!(await confirmDialog(`Hapus draf Revisi ${est.revision}? Versi sebelumnya kembali jadi versi terbaru.`, { title: 'Hapus draf revisi', ok: 'Hapus', danger: true }))) return
    setBusy(true); setError('')
    const { data, error } = await supabase.rpc('delete_estimate_revision', { p_estimate_id: est.id })
    setBusy(false)
    if (error) return setError(errMsg(error))
    toast('Draf revisi dihapus')
    nav(`/estimasi/${data}`, { replace: true })
  }

  async function remove() {
    if (!(await confirmDialog('Hapus estimasi draf ini?', { title: 'Hapus estimasi', ok: 'Hapus', danger: true }))) return
    const { error } = await supabase.from('estimates').delete().eq('id', est.id)
    if (error) return setError(errMsg(error))
    nav('/estimasi')
  }

  const kind = est.is_additional ? 'Estimasi tambahan' : 'Estimasi'
  const title = est.id ? `${est.is_additional ? 'Tambahan · ' : ''}${est.number}${est.revision ? ' · Revisi ' + est.revision : ''}` : kind + ' baru'

  return (
    <div>
      <PageHead title={title} sub={est.id ? tanggal(est.estimate_date) : null}>
        {est.id && <StatusBadge status={est.status} labels={EST_STATUS} />}
        {est.id && seePrice && <button className="btn" onClick={openPreview} disabled={busy}>Cetak / PDF</button>}
        {est.id && seePrice && <button className="btn btn-excel" onClick={excel} disabled={busy}>Excel</button>}
      </PageHead>
      <ErrorBox error={error} />
      <DraftNotice draft={draft} />
      {!est.is_latest && (
        <div className="alert alert-info">Ini versi lama. <Link to={`/estimasi/${versions.at(-1)?.id}`}>Buka versi terbaru</Link></div>
      )}

      <div id="estimate-form">
      <div className="card">
        <div className="grid-2">
          <Field label="Kendaraan" required>
            {editable && !est.id && !sp.get('wo') && !sp.get('parent') ? (
              <VehiclePicker value={est.vehicle} onChange={async (v) => {
                const link = v ? await openWorkOrderFor(v.id) : NO_LINK
                setHead({ vehicle: v, km: v?.last_km ?? est.km, ...insuranceFrom(v), ...link })
              }} allowCreate={can(role, 'editCustomers')} hideFinished />
            ) : (
              <div className="picked">
                <div>
                  <strong className="plate">{est.vehicle?.plate_number}</strong> {[est.vehicle?.brand, est.vehicle?.model].filter(Boolean).join(' ')}
                  <div className="muted small">{est.vehicle?.customer?.name}</div>
                </div>
                {est.vehicle && <Link className="btn btn-sm" to={`/kendaraan/${est.vehicle.id}`}>Lihat</Link>}
              </div>
            )}
          </Field>
          <Field label="Kilometer"><NumberInput value={est.km} onChange={(x) => setHead({ km: x })} disabled={!editable} step={1} /></Field>
        </div>
        {kops && kops.filter((l) => l.is_active || l.id === est.letterhead_id).length > 1 && (
          <div className="grid-2">
            <Field label="Kop surat" hint="Bisa diganti lagi saat cetak">
              <select value={est.letterhead_id || defaultLetterhead(kops)?.id || ''} onChange={(e) => setHead({ letterhead_id: e.target.value })} disabled={!editable}>
                <LetterheadOptions rows={kops} value={est.letterhead_id} />
              </select>
            </Field>
          </div>
        )}
        {est.vehicle && <InsuranceFields value={est} onChange={setHead} ownerName={est.vehicle.customer?.name} disabled={!editable} />}
        <div className="grid-2">
          <Field label="Keluhan / permintaan pelanggan"><textarea rows={2} value={est.complaint} onChange={(e) => setHead({ complaint: e.target.value })} disabled={!editable} /></Field>
          <Field label={est.is_additional ? 'Catatan pengerjaan tambahan' : 'Catatan'}><textarea rows={2} value={est.notes} onChange={(e) => setHead({ notes: e.target.value })} disabled={!editable} /></Field>
        </div>
        {est.is_additional && (
          <div className="alert alert-extra">
            <span className="badge badge-extra">Pengerjaan tambahan</span>{' '}
            {est.work_order
              ? <>Unit tambahan: work order <Link to={`/work-order/${est.work_order.id}`}>{est.work_order.number}</Link></>
              : 'Saat dimasukkan, estimasi ini menjadi unit (work order) baru dengan No. SPK sendiri'}
            {est.parent_wo && <>, tambahan dari <Link to={`/work-order/${est.parent_wo.id}`}>{est.parent_wo.number}</Link></>}.
          </div>
        )}
        {!est.is_additional && est.work_order && (
          <p className="small">
            {est.id ? 'Terhubung ke' : 'Kendaraan ini sedang di antrian. Estimasi akan masuk ke'} work order <Link to={`/work-order/${est.work_order.id}`}>{est.work_order.number}</Link>.
          </p>
        )}
      </div>

      <div className="section-head">
        <h2>Rincian</h2>
        {editable && (
          <div className="row gap">
            <button className="btn" onClick={() => openPicker('part')}>+ Sparepart</button>
            <button className="btn" onClick={() => openPicker('jasa')}>+ Jasa</button>
          </div>
        )}
      </div>

      {editable && seePrice && (
        <div className="bulk-disc">
          {[['sparepart', 'Diskon semua part'], ['jasa', 'Diskon semua jasa']].map(([type, label]) => (
            <div key={type} className="bulk-disc-row">
              <span>{label}</span>
              <NumberInput value={bulkDisc[type]} onChange={(x) => setBulkDisc({ ...bulkDisc, [type]: Math.min(100, x || 0) })} max={100} aria-label={label + ' (%)'} />
              <span className="muted">%</span>
              <button className="btn btn-sm" onClick={() => applyBulk(type)}>Terapkan</button>
            </div>
          ))}
          <div className="muted small">Diskon dipasang ke semua baris dan baris baru. Disc % tiap baris tetap bisa diubah atau dikosongkan. Untuk harga hasil nego, ketik langsung jumlah akhirnya di kolom Jumlah. Harga dan Disc % tidak ikut berubah.</div>
        </div>
      )}

      <div className={'items' + (seePrice ? '' : ' no-price')}>
        <div className="item-head">
          <span className="r">No</span><span>Keterangan</span><span>No. Part</span><span className="r">Qty</span>{seePrice && <><span className="r">Harga</span><span className="r">Disc %</span><span className="r">Jumlah</span></>}<span />
        </div>
        {!items.length && <div className="empty">Belum ada baris. {editable && 'Tambah sparepart atau jasa.'}</div>}
        {groups.map((g) => (
          <div key={g.key} className="item-group">
            <div className="item-group-head"><span>{g.no}. {g.title}</span><span className="muted small">{g.items.length} baris</span></div>
            {g.items.map(({ _idx: idx }, n) => { const it = items[idx]; return (
              <div key={idx} className={'item-row item-' + it.item_type}>
                <span className="item-no">{n + 1}</span>
                <div className="item-desc">
                  <span className={'tag tag-' + it.item_type}>{it.item_type === 'sparepart' ? 'Part' : 'Jasa'}</span>
                  {editable ? (
                    <select className="item-section" value={it.section || 'kabin'} onChange={(e) => changeSection(idx, e.target.value)} aria-label={`Kategori baris ${idx + 1}`}>
                      {SECTIONS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                    </select>
                  ) : <span className={'tag tag-sec-' + (it.section || 'kabin')}>{sectionLabel(it.section)}</span>}
                  {editable ? (
                    <input value={it.description} onChange={(e) => setItem(idx, { description: e.target.value })} placeholder="Keterangan" aria-label={`Keterangan baris ${idx + 1}`} required />
                  ) : <span>{it.description}</span>}
                  {(() => {
                    const manual = it.item_type === 'sparepart' ? !it.part_id : !it.service_id
                    // Simpan ke katalog tetap bisa walau estimasi sudah terkunci (sudah masuk work order / versi lama):
                    // yang disimpan hanya katalognya, isi estimasi tidak berubah.
                    const canCat = Boolean(est.id || editable) && can(role, it.item_type === 'sparepart' ? 'editParts' : 'editServices')
                    const notes = []
                    if (manual) notes.push(<span key="m">Di luar katalog{canCat && (catalogDone.has(idx) ? <> · <span>sudah disimpan ke katalog</span></> : <> · <button type="button" className="btn-link" onClick={() => setCatalogRow(idx)}>Simpan ke katalog</button></>)}</span>)
                    if (dupRows.has(idx)) notes.push(<span key="d" className="warn-text">Dobel, sudah ada di baris {rowNo.get(items.findIndex((x) => partKey(x) === partKey(it)))}</span>)
                    if (partHistory?.get(partKey(it))) notes.push(<span key="h" className="warn-text">{historyText(partHistory.get(partKey(it)))}</span>)
                    return notes.length > 0 && <div className="muted small item-sub">{notes.flatMap((n, k) => (k ? [' · ', n] : [n]))}</div>
                  })()}
                </div>
                <label className="item-pn"><span className="m-label">No. Part</span>
                  {it.item_type !== 'sparepart' ? <span className="muted">–</span>
                    : editable ? <input value={it.part_no || ''} onChange={(e) => setItem(idx, { part_no: e.target.value.toUpperCase() })} placeholder="No. part" aria-label={`Nomor part baris ${idx + 1}`} />
                    : <span>{it.part_no || <span className="muted">–</span>}</span>}
                </label>
                <label className="item-num"><span className="m-label">Qty</span>
                  {editable ? <NumberInput value={it.qty} onChange={(x) => setNum(idx, { qty: x })} /> : <span>{num(it.qty)} {it.unit}</span>}
                </label>
                {seePrice && <>
                  <label className="item-num"><span className="m-label">Harga</span>
                    {editable ? <NumberInput value={it.unit_price} onChange={(x) => setNum(idx, { unit_price: x })} step={500} /> : <span>{rupiah(it.unit_price)}</span>}
                  </label>
                  <label className="item-num"><span className="m-label">Disc %</span>
                    {editable ? <NumberInput value={round2(it.discount_percent)} onChange={(x) => setNum(idx, { discount_percent: Math.min(100, x || 0) })} max={100} aria-label={`Disc % baris ${idx + 1}`} /> : <span>{num(it.discount_percent)}</span>}
                  </label>
                  {editable ? (
                    <label className="item-num item-total"><span className="m-label">Jumlah</span>
                      <NumberInput value={lineTotal(it)} onChange={(x) => setItem(idx, { final_total: x === '' || x === null ? null : x, _negoAsk: false })} step={1} aria-label={`Jumlah (harga akhir) baris ${idx + 1}`} title="Ketik jumlah akhir hasil nego. Harga dan Disc % tidak berubah." />
                      {hasFinal(it) && <span className="item-final small">Jumlah nego · <button type="button" className="btn-link" onClick={() => setItem(idx, { final_total: null, _negoAsk: false })} title={`Kembali ke hitungan harga x qty - diskon (${rupiah(lineTotal({ ...it, final_total: null }))})`}>hitung ulang</button></span>}
                    </label>
                  ) : <div className="item-num item-total"><span className="m-label">Jumlah</span><strong>{rupiah(lineTotal(it))}</strong>{hasFinal(it) && <span className="item-final small">Jumlah nego</span>}</div>}
                </>}
                <div className="item-act">
                  {editable && <>
                    <button className="btn-icon" onClick={() => move(idx, -1)} disabled={n === 0} aria-label="Naik"><ArrowUp size={16} strokeWidth={1.75} /></button>
                    <button className="btn-icon" onClick={() => move(idx, 1)} disabled={n === g.items.length - 1} aria-label="Turun"><ArrowDown size={16} strokeWidth={1.75} /></button>
                    <button className="btn-icon danger" onClick={() => removeItem(idx)} aria-label="Hapus"><X size={16} strokeWidth={1.75} /></button>
                  </>}
                </div>
                {editable && seePrice && it._negoAsk && hasFinal(it) && (
                  <div className="alert alert-warn small nego-ask">
                    Qty, harga, atau Disc % baris ini diubah, tapi Jumlah masih angka nego {rupiah(lineTotal(it))}.{' '}
                    <button type="button" className="btn btn-sm" onClick={() => setItem(idx, { final_total: null, _negoAsk: false })}>Hitung ulang jadi {rupiah(lineTotal({ ...it, final_total: null }))}</button>{' '}
                    <button type="button" className="btn btn-sm" onClick={() => setItem(idx, { _negoAsk: false })}>Tetap {rupiah(lineTotal(it))}</button>
                  </div>
                )}
              </div>
            )})}
            {seePrice && <div className="item-group-sub"><span>Subtotal {g.no}</span><strong>{rupiah(g.items.reduce((t, i) => t + lineTotal(i), 0))}</strong></div>}
          </div>
        ))}
        {seePrice && <div className="totals">
          {groups.map((g) => (
            <div key={g.key} className="muted"><span>{g.no}. {g.title.charAt(0) + g.title.slice(1).toLowerCase()}</span><span>{rupiah(g.items.reduce((t, i) => t + lineTotal(i), 0))}</span></div>
          ))}
          <div><span>Subtotal</span><span>{rupiah(subtotal)}</span></div>
          <div><span>Diskon total (Rp)</span>
            {editable ? <NumberInput value={est.discount_total} onChange={(x) => setHead({ discount_total: x || 0 })} step={1000} className="r" /> : <span>{rupiah(est.discount_total)}</span>}
          </div>
          <div className="grand"><span>Total</span>
            {editable ? <NumberInput value={total} onChange={(x) => setHead({ discount_total: Math.max(0, subtotal - (x || 0)) })} max={subtotal} step={1000} className="r" aria-label="Total akhir" title="Ketik total akhir hasil nego. Diskon total dihitung otomatis." /> : <span>{rupiah(total)}</span>}
          </div>
          <div className="muted small">Harga belum termasuk PPN.</div>
        </div>}
      </div>
      </div>

      <div className="action-bar">
        {editable && <button className="btn" onClick={save} disabled={busy}>{busy ? 'Menyimpan…' : est.id ? 'Simpan' : 'Simpan draf'}</button>}
        {est.is_latest && can(role, 'applyEstimate') && editable && (
          <button className="btn btn-primary" onClick={toWorkOrder} disabled={busy}>
            {est.work_order_id ? 'Simpan & perbarui work order' : 'Masukkan ke work order'}
          </button>
        )}
        {canStatus && est.status !== 'draf' && !woInvoiced && <button className="btn" onClick={revise} disabled={busy}>Buat revisi</button>}
        {est.work_order && est.status === 'disetujui' && <Link className="btn" to={`/work-order/${est.work_order.id}`}>Buka work order</Link>}
        {editable && est.id && est.revision === 0 && !est.work_order_id && <button className="btn btn-link danger" onClick={remove}>Hapus draf</button>}
        {editable && est.id && est.revision > 0 && <button className="btn btn-link danger" onClick={removeRevision} disabled={busy}>Hapus draf revisi</button>}
      </div>
      {est.status !== 'draf' && est.is_latest && can(role, 'editEstimates') && woInvoiced && (
        <p className="small muted">Work order estimasi ini sudah masuk invoice terbit, jadi estimasinya tidak bisa direvisi. Pekerjaan yang masih kurang dibuat lewat <b>+ Pengerjaan tambahan</b> di <Link to={`/work-order/${est.work_order_id}`}>work order</Link>, lalu ditagih di invoice baru.</p>
      )}
      {est.status !== 'draf' && est.is_latest && can(role, 'editEstimates') && !woInvoiced && (
        <p className="small muted">Estimasi ini sudah masuk work order. Untuk mengubahnya, klik <b>Buat revisi</b>, ubah, lalu klik <b>Simpan &amp; perbarui work order</b>. Isi work order akan diganti dengan revisi terbaru.</p>
      )}

      {versions.length > 1 && (
        <div className="card mt">
          <h3 className="section-title">Riwayat versi</h3>
          <div className="versions">
            {versions.map((v) => (
              <Link key={v.id} to={`/estimasi/${v.id}`} className={'version' + (v.id === est.id ? ' current' : '')}>
                <strong>{v.revision === 0 ? 'Asli' : 'Revisi ' + v.revision}</strong>
                {seePrice && <span>{rupiah(v.total)}</span>}
                <StatusBadge status={v.status} labels={EST_STATUS} />
              </Link>
            ))}
          </div>
        </div>
      )}

      {previewOpen && <EstimatePreview id={est.id} onClose={() => setPreviewOpen(false)} />}
      {picker === 'part' && <PartPickerModal section={lastSection} vehicle={est.vehicle} existing={items} history={partHistory}
        added={pickedCount} onAddQty={addQty} onClose={closePicker} onPick={addItem} canAddCatalog={can(role, 'editParts')} />}
      {picker === 'jasa' && <ServicePickerModal section={lastSection} vehicle={est.vehicle} existing={items} added={pickedCount} onClose={closePicker} onPick={addItem} canAddCatalog={can(role, 'editServices')} />}
      {catalogRow !== null && items[catalogRow] && (() => {
        const it = items[catalogRow]
        const isPart = it.item_type === 'sparepart'
        return <CatalogAddModal type={it.item_type} onClose={() => setCatalogRow(null)}
          initial={{ name: it.description, code: it.part_no, section: it.section, unit: it.unit || 'pcs', price: it.unit_price, }}
          vehicle={est.vehicle}
          onSaved={(row, reused) => {
            setCatalogRow(null)
            if (!editable) {
              // Estimasi terkunci: hanya katalog yang bertambah, baris estimasi dibiarkan apa adanya
              setCatalogDone((s) => new Set(s).add(catalogRow))
              return toast(`${row.name} ${reused ? 'sudah ada di katalog' : 'disimpan ke katalog'}. Bisa langsung dipilih di estimasi berikutnya.`)
            }
            setItem(catalogRow, isPart ? { part_id: row.id, _code: row.code, part_no: it.part_no || row.code } : { service_id: row.id })
            toast(`${row.name} ${reused ? 'sudah ada di katalog, baris ini sekarang memakai item katalog itu' : 'disimpan ke katalog'}. Klik Simpan untuk menyimpan estimasi.`)
          }} />
      })()}
    </div>
  )
}

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI']
const groupKey = (it) => `${it.item_type}-${it.section || 'kabin'}`
// Urutkan baris per kelompok cetak; urutan di dalam kelompok tetap
const inGroupOrder = (arr) => estimateGroups(arr).flatMap((g) => g.items)

// Diskon yang sama di semua baris satu jenis (untuk mengisi ulang kolom diskon semua part / jasa)
function commonDiscount(items, type) {
  const ds = items.filter((i) => i.item_type === type).map((i) => Number(i.discount_percent) || 0)
  return ds.length && ds.every((d) => d === ds[0]) ? ds[0] : 0
}

async function woHasEstimate(woId) {
  const { count } = await supabase.from('estimates').select('id', { count: 'exact', head: true }).eq('work_order_id', woId)
  return (count || 0) > 0
}

// Jika kendaraan masih ada di antrian, estimasi otomatis ditautkan ke work order itu.
const NO_LINK = { work_order: null, work_order_id: null, is_additional: false, parent_work_order_id: null, parent_wo: null }

// Kendaraan masih di bengkel:
// - ada work order tanpa estimasi -> estimasi utama untuk work order itu
// - semua work order sudah punya estimasi -> pengerjaan tambahan (unit baru)
async function openWorkOrderFor(vehicleId) {
  const { data } = await supabase.from('work_orders').select('id, number, is_additional, estimates!estimates_work_order_id_fkey(id)')
    .eq('vehicle_id', vehicleId).in('status', ['antri', 'dikerjakan', 'menunggu_sparepart'])
    .order('entered_at', { ascending: false })
  const open = data || []
  const empty = open.find((w) => !w.estimates?.length)
  if (empty) return { ...NO_LINK, work_order: { id: empty.id, number: empty.number }, work_order_id: empty.id }
  const parent = open.find((w) => !w.is_additional) || open[0]
  if (parent) {
    // Kop surat ikut estimasi work order asal
    const { data: kop } = await supabase.rpc('wo_letterhead', { p_wo: parent.id })
    return { ...NO_LINK, is_additional: true, parent_work_order_id: parent.id, parent_wo: { id: parent.id, number: parent.number }, ...(kop ? { letterhead_id: kop } : {}) }
  }
  return NO_LINK
}
