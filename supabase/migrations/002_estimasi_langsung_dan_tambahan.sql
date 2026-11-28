-- =====================================================================
--  PEMBARUAN 002 — Estimasi langsung ke work order, revisi mengganti isi lama,
--                  dan estimasi tambahan.
--  Jalankan SEKALI di Supabase: SQL Editor > New query > tempel > Run.
--  (File 001 sudah dijalankan sebelumnya, jangan dijalankan ulang.)
-- =====================================================================

-- 1. Penanda estimasi tambahan & asal baris di work order
alter table public.estimates
  add column if not exists is_additional boolean not null default false;

alter table public.work_order_items
  add column if not exists source_estimate_number text;   -- nomor estimasi asal baris ini

-- Baris lama (sebelum pembaruan ini) diberi nomor estimasi asalnya jika bisa ditebak.
update public.work_order_items i
   set source_estimate_number = e.number
  from public.estimates e
 where i.source_estimate_number is null
   and e.work_order_id = i.work_order_id
   and e.is_latest
   and not exists (select 1 from public.estimates e2
                    where e2.work_order_id = i.work_order_id and e2.is_latest and e2.number <> e.number);

-- 2. Revisi ikut menyalin penanda "tambahan"
create or replace function public.revise_estimate(p_estimate_id uuid) returns uuid
language plpgsql set search_path = public as $$
declare v_old public.estimates; v_new uuid;
begin
  if not public.has_role('pemilik','kepala_bengkel','admin') then
    raise exception 'Anda tidak punya akses untuk merevisi estimasi';
  end if;
  select * into v_old from public.estimates where id = p_estimate_id for update;
  if not found then raise exception 'Estimasi tidak ditemukan'; end if;
  if not v_old.is_latest then raise exception 'Hanya versi terbaru yang bisa direvisi'; end if;

  update public.estimates set is_latest = false where id = v_old.id;

  insert into public.estimates (branch_id, number, revision, previous_id, is_latest, vehicle_id, customer_id,
                                insurer_id, work_order_id, is_additional, status, km, complaint, notes, discount_total)
  values (v_old.branch_id, v_old.number, v_old.revision + 1, v_old.id, true, v_old.vehicle_id, v_old.customer_id,
          v_old.insurer_id, v_old.work_order_id, v_old.is_additional, 'draf', v_old.km, v_old.complaint, v_old.notes,
          v_old.discount_total)
  returning id into v_new;

  insert into public.estimate_items (estimate_id, sort_order, item_type, part_id, batch_id, service_id,
                                     description, qty, unit, unit_price, discount_percent)
  select v_new, sort_order, item_type, part_id, batch_id, service_id, description, qty, unit, unit_price, discount_percent
    from public.estimate_items where estimate_id = v_old.id;

  return v_new;
end $$;

-- 3. Masukkan estimasi ke work order (tanpa menunggu persetujuan pelanggan).
--    - Jika kendaraan sudah ada di antrian, estimasi masuk ke work order itu (tidak membuat nopol dobel).
--    - Jika work order itu sudah punya estimasi lain, estimasi ini otomatis menjadi "estimasi tambahan".
--    - Revisi mengganti baris dari estimasi yang sama; baris dari estimasi lain tidak disentuh.
--    Boleh dilakukan Pemilik, Kepala Bengkel, dan Admin.
create or replace function public.apply_estimate_to_work_order(p_estimate_id uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_est public.estimates; v_wo uuid;
begin
  if not public.has_role('pemilik','kepala_bengkel','admin') then
    raise exception 'Anda tidak punya akses untuk memasukkan estimasi ke work order';
  end if;
  select * into v_est from public.estimates where id = p_estimate_id;
  if not found or not public.can_access_branch(v_est.branch_id) then raise exception 'Estimasi tidak ditemukan'; end if;
  if v_est.status = 'ditolak' then raise exception 'Estimasi ini berstatus Ditolak'; end if;
  if not v_est.is_latest then raise exception 'Gunakan versi estimasi terbaru'; end if;

  v_wo := v_est.work_order_id;

  -- Cari work order yang masih aktif untuk kendaraan yang sama
  if v_wo is null then
    select w.id into v_wo from public.work_orders w
     where w.vehicle_id = v_est.vehicle_id and w.branch_id = v_est.branch_id
       and w.status in ('antri','dikerjakan','menunggu_sparepart','selesai')
     order by w.entered_at desc limit 1;
    if v_wo is not null and exists (select 1 from public.estimates e
                                     where e.work_order_id = v_wo and e.number <> v_est.number) then
      update public.estimates set is_additional = true
       where number = v_est.number and branch_id = v_est.branch_id;
      v_est.is_additional := true;
    end if;
  end if;

  if v_wo is null then
    insert into public.work_orders (branch_id, vehicle_id, customer_id, insurer_id, km_in, complaint, created_by)
    values (v_est.branch_id, v_est.vehicle_id, v_est.customer_id, v_est.insurer_id, v_est.km, v_est.complaint, auth.uid())
    returning id into v_wo;
  end if;

  update public.estimates set work_order_id = v_wo
   where number = v_est.number and branch_id = v_est.branch_id;

  if exists (select 1 from public.work_order_items
              where work_order_id = v_wo and stock_confirmed_at is not null
                and (source_estimate_number = v_est.number or (source_estimate_number is null and not v_est.is_additional))) then
    raise exception 'Sebagian sparepart dari estimasi ini sudah keluar dari stok, baris work order tidak bisa diganti otomatis';
  end if;

  -- Ganti baris lama dari estimasi yang sama (revisi menggantikan, bukan menambah)
  delete from public.work_order_items
   where work_order_id = v_wo
     and (source_estimate_number = v_est.number or (source_estimate_number is null and not v_est.is_additional));

  insert into public.work_order_items (work_order_id, sort_order, item_type, part_id, batch_id, service_id,
                                       description, qty, unit, unit_price, discount_percent, source_estimate_number)
  select v_wo, sort_order, item_type, part_id, batch_id, service_id, description, qty, unit, unit_price,
         discount_percent, v_est.number
    from public.estimate_items where estimate_id = v_est.id;

  update public.estimates set status = 'disetujui' where id = v_est.id;

  return v_wo;
end $$;
