-- =====================================================================
-- 041 — Perbaikan hasil audit (Desember 2026)
--
--  1. Kop surat invoice mengikuti kop estimasinya. Draf invoice baru
--     memakai kop estimasi terbaru work order-nya (bukan selalu kop utama).
--     Estimasi pengerjaan tambahan memakai kop estimasi work order asal.
--  2. Estimasi yang work order-nya sudah masuk invoice terbit tidak bisa
--     direvisi lagi (pekerjaan kurang dibuat lewat "+ Pengerjaan tambahan").
--     Draf revisi terakhir bisa dihapus; versi sebelumnya kembali jadi terbaru.
--     Revisi estimasi hanya Pemilik / Kepala Bengkel (sesuai 015).
--  3. Setelah work order masuk invoice terbit, tanggal selesai, pelanggan,
--     asuransi, dan tertanggung tidak bisa diubah lagi. Tanggal diambil
--     tetap bisa diisi.
--  4. Work order yang dibuka ulang (kembali ke Antri / Dikerjakan /
--     Menunggu Sparepart) dikosongkan tanggal selesai & diambilnya, supaya
--     terisi ulang saat Selesai lagi (bulan omzet ikut benar).
--  5. Kendaraan punya kolom ukuran truk (TRUK BESAR / TRUK KECIL) untuk
--     menyaring jasa dan sparepart boks di estimasi. Diisi otomatis untuk
--     kendaraan yang merek/tipenya HINO DUTRO (TRUK KECIL) atau HINO 500
--     (TRUK BESAR); sisanya bisa diisi di data kendaraan.
--
-- Jalankan di Supabase SQL Editor setelah 040. Aman diulang.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Kop surat invoice & estimasi tambahan
-- ---------------------------------------------------------------------
-- Kop estimasi terbaru sebuah work order (estimasi utama dulu, lalu tambahan)
create or replace function public.wo_letterhead(p_wo uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select e.letterhead_id from public.estimates e
   where e.work_order_id = p_wo and e.is_latest and e.letterhead_id is not null
   order by e.is_additional, e.created_at
   limit 1
$$;

create or replace function public.tg_invoice_letterhead() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- invoice own risk: sama dengan tagihan asuransinya
  if new.letterhead_id is null and new.related_invoice_id is not null then
    select letterhead_id into new.letterhead_id from public.invoices where id = new.related_invoice_id;
  end if;
  -- invoice dari work order: kop estimasinya
  if new.letterhead_id is null and new.work_order_id is not null then
    new.letterhead_id := public.wo_letterhead(new.work_order_id);
  end if;
  if new.letterhead_id is null then new.letterhead_id := public.default_letterhead(new.branch_id); end if;
  return new;
end $$;

create or replace function public.tg_estimate_letterhead() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- revisi: sama dengan versi sebelumnya
  if new.letterhead_id is null and new.previous_id is not null then
    select letterhead_id into new.letterhead_id from public.estimates where id = new.previous_id;
  end if;
  -- pengerjaan tambahan: sama dengan estimasi work order asal
  if new.letterhead_id is null and new.parent_work_order_id is not null then
    new.letterhead_id := public.wo_letterhead(new.parent_work_order_id);
  end if;
  if new.letterhead_id is null then new.letterhead_id := public.default_letterhead(new.branch_id); end if;
  return new;
end $$;

-- ---------------------------------------------------------------------
-- 2. Revisi estimasi: dikunci setelah invoice terbit, draf revisi bisa dihapus
-- ---------------------------------------------------------------------
create or replace function public.revise_estimate(p_estimate_id uuid) returns uuid
language plpgsql set search_path = public as $$
declare v_old public.estimates; v_new uuid;
begin
  if not public.has_role('pemilik','kepala_bengkel') then
    raise exception 'Anda tidak punya akses untuk merevisi estimasi';
  end if;
  select * into v_old from public.estimates where id = p_estimate_id for update;
  if not found then raise exception 'Estimasi tidak ditemukan'; end if;
  if not v_old.is_latest then raise exception 'Hanya versi terbaru yang bisa direvisi'; end if;
  if v_old.work_order_id is not null and public.wo_is_invoiced(v_old.work_order_id) then
    raise exception 'Work order estimasi ini sudah masuk invoice terbit, jadi estimasinya tidak bisa direvisi. Pekerjaan yang masih kurang dibuat lewat "+ Pengerjaan tambahan" di work order.';
  end if;

  update public.estimates set is_latest = false where id = v_old.id;

  insert into public.estimates (branch_id, number, revision, previous_id, is_latest, vehicle_id, customer_id,
                                insurer_id, insured_name, work_order_id, is_additional, parent_work_order_id, status, km,
                                complaint, notes, discount_total, letterhead_id)
  values (v_old.branch_id, v_old.number, v_old.revision + 1, v_old.id, true, v_old.vehicle_id, v_old.customer_id,
          v_old.insurer_id, v_old.insured_name, v_old.work_order_id, v_old.is_additional, v_old.parent_work_order_id, 'draf', v_old.km,
          v_old.complaint, v_old.notes, v_old.discount_total, v_old.letterhead_id)
  returning id into v_new;

  insert into public.estimate_items (estimate_id, sort_order, item_type, part_id, batch_id, service_id,
                                     description, part_no, qty, unit, unit_price, discount_percent, section, final_total)
  select v_new, sort_order, item_type, part_id, batch_id, service_id, description, part_no, qty, unit, unit_price, discount_percent, section, final_total
    from public.estimate_items where estimate_id = v_old.id;

  return v_new;
end $$;

-- Hapus draf revisi terakhir (revisi 1, 2, ...). Versi sebelumnya kembali jadi versi terbaru.
create or replace function public.delete_estimate_revision(p_estimate_id uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v public.estimates;
begin
  if not public.has_role('pemilik','kepala_bengkel') then
    raise exception 'Anda tidak punya akses untuk menghapus revisi estimasi';
  end if;
  select * into v from public.estimates where id = p_estimate_id for update;
  if not found or not public.can_access_branch(v.branch_id) then raise exception 'Estimasi tidak ditemukan'; end if;
  if v.revision = 0 or v.previous_id is null then raise exception 'Ini estimasi asli, bukan revisi'; end if;
  if v.status <> 'draf' or not v.is_latest then raise exception 'Hanya draf revisi terakhir yang bisa dihapus'; end if;

  delete from public.estimates where id = v.id;
  update public.estimates set is_latest = true where id = v.previous_id;
  return v.previous_id;
end $$;
revoke execute on function public.delete_estimate_revision(uuid) from public, anon;
grant execute on function public.delete_estimate_revision(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 3 & 4. Kunci data work order setelah invoice, dan buka ulang work order
-- ---------------------------------------------------------------------
create or replace function public.tg_wo_invoice_lock() returns trigger
language plpgsql as $$
begin
  if (new.status is distinct from old.status and new.status not in ('selesai','diambil')
      or new.discount_total is distinct from old.discount_total
      or date_trunc('minute', new.finished_at) is distinct from date_trunc('minute', old.finished_at)
      or new.customer_id is distinct from old.customer_id
      or new.insurer_id is distinct from old.insurer_id
      or nullif(btrim(new.insured_name), '') is distinct from nullif(btrim(old.insured_name), ''))
     and public.wo_is_invoiced(new.id) then
    raise exception 'Work order ini sudah masuk invoice terbit, jadi tanggal selesai, pelanggan, asuransi, status, dan diskonnya tidak bisa diubah. Batalkan invoice dulu bila memang perlu diubah.';
  end if;
  return new;
end $$;

-- Trigger status (isi dari 030), ditambah: dibuka ulang = tanggal selesai & diambil dikosongkan
create or replace function public.tg_work_order_status() returns trigger
language plpgsql as $$
declare v_has_spk boolean := coalesce(btrim(new.spk_number), '') <> '';
begin
  if new.status in ('dikerjakan','menunggu_sparepart','selesai','diambil') and not v_has_spk then
    raise exception 'Kendaraan belum SPK. Isi No. SPK dulu sebelum mulai dikerjakan.';
  end if;
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    if new.status = 'dikerjakan' and new.started_at is null then new.started_at := now(); end if;
    if new.status = 'selesai' then
      new.finished_at  := coalesce(new.finished_at, now());
      new.picked_up_at := null;
    end if;
    if new.status = 'diambil' then
      new.finished_at  := coalesce(new.finished_at, now());
      new.picked_up_at := coalesce(new.picked_up_at, now());
    end if;
    -- Dibuka ulang: belum selesai lagi
    if tg_op = 'UPDATE' and new.status in ('antri','dikerjakan','menunggu_sparepart')
       and old.status in ('selesai','diambil') then
      new.finished_at  := null;
      new.picked_up_at := null;
    end if;
  end if;

  -- Tahapan pengerjaan
  if new.status = 'antri' then
    new.work_stage := null;
  elsif new.status = 'dikerjakan' and new.work_stage is null then
    new.work_stage := 'bongkar';
  end if;
  if new.work_stage is null then
    new.work_stage_at := null;
  elsif tg_op = 'INSERT' or new.work_stage is distinct from old.work_stage then
    new.work_stage_at := now();
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------
-- 5. Ukuran truk di data kendaraan
-- ---------------------------------------------------------------------
alter table public.vehicles add column if not exists truck_size text;
alter table public.vehicles drop constraint if exists vehicles_truck_size_chk;
alter table public.vehicles add constraint vehicles_truck_size_chk
  check (truck_size is null or truck_size in ('TRUK BESAR', 'TRUK KECIL'));

update public.vehicles set truck_size = 'TRUK KECIL'
 where truck_size is null and concat_ws(' ', brand, model) ilike '%dutro%';
update public.vehicles set truck_size = 'TRUK BESAR'
 where truck_size is null and concat_ws(' ', brand, model) ~* '(^|[^0-9])500([^0-9]|$)';

notify pgrst, 'reload schema';

grant execute on function public.wo_letterhead(uuid) to authenticated;
grant execute on function public.wo_is_invoiced(uuid) to authenticated;
