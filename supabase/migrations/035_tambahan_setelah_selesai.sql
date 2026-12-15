-- =====================================================================
-- 035 — Pengerjaan tambahan setelah kendaraan Selesai / Diambil
--
--  Kadang mobil sudah selesai (bahkan sudah diambil dan diinvoice), lalu
--  saat dicek ternyata masih perlu pengerjaan tambahan. Sekarang:
--   - Estimasi pengerjaan tambahan yang dibuat dari work order asal
--     (tombol "+ Pengerjaan tambahan") boleh dibuat walaupun work order
--     asalnya sudah Selesai atau Diambil, tanpa mengubah status work
--     order lama ke Dikerjakan.
--   - Saat dimasukkan ke work order, tambahan menjadi unit work order baru
--     yang terhubung ke work order asal, dan ditagih lewat invoice baru.
--   - Invoice lama tidak perlu dibatalkan dan tetap utuh; revisi estimasi
--     utama yang sudah diinvoice tetap terkunci.
--  Estimasi biasa (bukan tambahan dari work order asal) untuk kendaraan
--  yang Selesai tetap ditolak seperti sebelumnya.
--
-- Jalankan SEKALI di Supabase SQL Editor setelah 034.
-- =====================================================================

-- Estimasi tambahan yang sah: punya work order asal untuk kendaraan yang sama
-- dan work order asal itu tidak dibatalkan.
create or replace function public.estimate_has_valid_parent(p_vehicle uuid, p_parent uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p_parent is not null and exists (
    select 1 from public.work_orders
     where id = p_parent and vehicle_id = p_vehicle and status <> 'batal')
$$;

create or replace function public.tg_estimate_vehicle_finished() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_plate text;
begin
  -- Estimasi baru (bukan revisi), atau kendaraannya diganti
  if (tg_op = 'INSERT' and new.previous_id is null)
     or (tg_op = 'UPDATE' and new.vehicle_id is distinct from old.vehicle_id) then
    if new.vehicle_id is not null and public.vehicle_is_finished(new.vehicle_id)
       and not (new.is_additional and public.estimate_has_valid_parent(new.vehicle_id, new.parent_work_order_id)) then
      select plate_number into v_plate from public.vehicles where id = new.vehicle_id;
      raise exception 'Kendaraan % sudah selesai dikerjakan (menunggu diambil), jadi tidak bisa dibuat estimasi baru. Jika masih ada pekerjaan, buka work order-nya lalu pilih "+ Pengerjaan tambahan".', v_plate;
    end if;
  end if;
  return new;
end $$;

-- Masukkan estimasi ke work order: estimasi tambahan dari work order asal
-- tetap boleh walaupun kendaraannya sudah Selesai / Diambil.
-- Fungsi yang sedang terpasang diambil apa adanya (sudah ada final_total
-- dari 033), lalu hanya pemeriksaan "kendaraan selesai" yang diganti.
do $$
declare
  d text;
  a_old text := $a$if v_wo is null and public.vehicle_is_finished(v_est.vehicle_id) then$a$;
  a_new text := $a$if v_wo is null and public.vehicle_is_finished(v_est.vehicle_id)
     and not (v_est.is_additional and public.estimate_has_valid_parent(v_est.vehicle_id, v_est.parent_work_order_id)) then$a$;
  b_old text := $a$Jika masih ada pekerjaan, ubah status work order-nya kembali ke Dikerjakan.$a$;
  b_new text := $a$Jika masih ada pekerjaan, buka work order-nya lalu pilih "+ Pengerjaan tambahan".$a$;
begin
  d := pg_get_functiondef('public.apply_estimate_to_work_order(uuid)'::regprocedure);
  if position('estimate_has_valid_parent' in d) > 0 then return; end if;  -- sudah dijalankan sebelumnya
  if position(a_old in d) = 0 then
    raise exception 'Fungsi apply_estimate_to_work_order berbeda dari yang diharapkan, migrasi dihentikan tanpa perubahan';
  end if;
  execute replace(replace(d, a_old, a_new), b_old, b_new);
end $$;

notify pgrst, 'reload schema';
