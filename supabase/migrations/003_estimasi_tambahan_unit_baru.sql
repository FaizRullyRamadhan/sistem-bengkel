-- =====================================================================
--  PEMBARUAN 003 — Estimasi tambahan menjadi UNIT (work order) BARU
--  dengan No. SPK sendiri, walaupun no. polisinya sama.
--  Satu estimasi = satu work order. Revisi tetap mengganti isi work order-nya.
--  Jalankan SEKALI di Supabase: SQL Editor > New query > tempel > Run.
-- =====================================================================

-- 1. Tautan work order tambahan ke work order asal
alter table public.work_orders
  add column if not exists parent_work_order_id uuid references public.work_orders(id),
  add column if not exists is_additional boolean not null default false;
create index if not exists work_orders_parent_idx on public.work_orders (parent_work_order_id);

-- Estimasi tambahan mencatat work order asalnya sebelum punya work order sendiri
alter table public.estimates
  add column if not exists parent_work_order_id uuid references public.work_orders(id);

-- 2. Masukkan estimasi ke work order.
--    - Estimasi utama: masuk ke work order kendaraan yang masih antri dan BELUM punya estimasi;
--      jika tidak ada, dibuat work order baru.
--    - Estimasi tambahan: selalu menjadi work order (unit) BARU, tertaut ke work order asal,
--      dengan SPK sendiri.
--    - Revisi: mengganti isi work order milik estimasi tersebut.
create or replace function public.apply_estimate_to_work_order(p_estimate_id uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_est public.estimates; v_wo uuid; v_parent uuid;
begin
  if not public.has_role('pemilik','kepala_bengkel','admin') then
    raise exception 'Anda tidak punya akses untuk memasukkan estimasi ke work order';
  end if;
  select * into v_est from public.estimates where id = p_estimate_id;
  if not found or not public.can_access_branch(v_est.branch_id) then raise exception 'Estimasi tidak ditemukan'; end if;
  if v_est.status = 'ditolak' then raise exception 'Estimasi ini berstatus Ditolak'; end if;
  if not v_est.is_latest then raise exception 'Gunakan versi estimasi terbaru'; end if;

  v_wo := v_est.work_order_id;

  if v_wo is null and not v_est.is_additional then
    -- Kendaraan yang sudah masuk antrian tapi belum punya estimasi
    select w.id into v_wo from public.work_orders w
     where w.vehicle_id = v_est.vehicle_id and w.branch_id = v_est.branch_id
       and w.status in ('antri','dikerjakan','menunggu_sparepart','selesai')
       and not exists (select 1 from public.estimates e where e.work_order_id = w.id)
     order by w.entered_at desc limit 1;

    -- Kendaraan masih di bengkel dan sudah punya estimasi -> estimasi ini menjadi tambahan
    if v_wo is null then
      select w.id into v_parent from public.work_orders w
       where w.vehicle_id = v_est.vehicle_id and w.branch_id = v_est.branch_id
         and w.status in ('antri','dikerjakan','menunggu_sparepart','selesai')
       order by w.is_additional, w.entered_at limit 1;
      if v_parent is not null then
        update public.estimates set is_additional = true, parent_work_order_id = v_parent
         where number = v_est.number and branch_id = v_est.branch_id;
        v_est.is_additional := true;
        v_est.parent_work_order_id := v_parent;
      end if;
    end if;
  end if;

  if v_wo is null then
    insert into public.work_orders (branch_id, vehicle_id, customer_id, insurer_id, km_in, complaint,
                                    is_additional, parent_work_order_id, created_by)
    values (v_est.branch_id, v_est.vehicle_id, v_est.customer_id, v_est.insurer_id, v_est.km,
            case when v_est.is_additional then coalesce(nullif(v_est.notes, ''), v_est.complaint) else v_est.complaint end,
            v_est.is_additional, v_est.parent_work_order_id, auth.uid())
    returning id into v_wo;
  end if;

  update public.estimates set work_order_id = v_wo
   where number = v_est.number and branch_id = v_est.branch_id;

  if exists (select 1 from public.work_order_items
              where work_order_id = v_wo and stock_confirmed_at is not null) then
    raise exception 'Sebagian sparepart sudah keluar dari stok, baris work order tidak bisa diganti otomatis';
  end if;

  -- Satu estimasi = satu work order: isi work order diganti dengan versi estimasi terbaru
  delete from public.work_order_items where work_order_id = v_wo;

  insert into public.work_order_items (work_order_id, sort_order, item_type, part_id, batch_id, service_id,
                                       description, qty, unit, unit_price, discount_percent, source_estimate_number)
  select v_wo, sort_order, item_type, part_id, batch_id, service_id, description, qty, unit, unit_price,
         discount_percent, v_est.number
    from public.estimate_items where estimate_id = v_est.id;

  update public.estimates set status = 'disetujui' where id = v_est.id;

  return v_wo;
end $$;

-- 3. Revisi ikut menyalin tautan work order asal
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
                                insurer_id, work_order_id, is_additional, parent_work_order_id, status, km,
                                complaint, notes, discount_total)
  values (v_old.branch_id, v_old.number, v_old.revision + 1, v_old.id, true, v_old.vehicle_id, v_old.customer_id,
          v_old.insurer_id, v_old.work_order_id, v_old.is_additional, v_old.parent_work_order_id, 'draf', v_old.km,
          v_old.complaint, v_old.notes, v_old.discount_total)
  returning id into v_new;

  insert into public.estimate_items (estimate_id, sort_order, item_type, part_id, batch_id, service_id,
                                     description, qty, unit, unit_price, discount_percent)
  select v_new, sort_order, item_type, part_id, batch_id, service_id, description, qty, unit, unit_price, discount_percent
    from public.estimate_items where estimate_id = v_old.id;

  return v_new;
end $$;
