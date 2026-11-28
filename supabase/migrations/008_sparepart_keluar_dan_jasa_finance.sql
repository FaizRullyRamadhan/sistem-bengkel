-- =====================================================================
--  PEMBARUAN 008 — Sparepart keluar dari work order + jasa oleh Finance
--                  (Minggu 2, hari 10)
--  - Setiap baris sparepart di work order memakai batch stok tertentu.
--    Batch bisa dipilih/diganti di work order (oleh Pemilik, Kepala Bengkel,
--    Gudang), termasuk memecah satu baris ke dua batch jika stok satu batch kurang.
--  - Saat work order menjadi SELESAI (atau langsung Diambil), semua sparepart
--    otomatis keluar dari stok sesuai batch-nya. Bisa juga dikeluarkan lebih awal
--    dengan tombol "Keluarkan sparepart".
--  - Baris yang sudah keluar dari stok terkunci. Untuk mengoreksi, kembalikan
--    dulu ke stok (Gudang/Pemilik). Work order yang dibatalkan otomatis
--    mengembalikan sparepart-nya ke stok.
--  - Finance (dan Pemilik, Kepala Bengkel) bisa menambah/mengubah/menghapus
--    baris jasa di work order. Jasa ini masuk omzet jasa.
--  - Diskon total dari estimasi ikut disimpan di work order (dipakai invoice).
--  Jalankan SEKALI di Supabase (setelah 007): SQL Editor > New query > tempel > Run.
-- =====================================================================

alter table public.work_order_items
  add column if not exists manual_line boolean not null default false;   -- ditambah langsung di work order (bukan dari estimasi)

alter table public.work_orders
  add column if not exists discount_total numeric(14,2) not null default 0;

-- Isi diskon total dari estimasi yang sudah masuk work order
update public.work_orders w
   set discount_total = coalesce((select sum(e.discount_total) from public.estimates e
                                   where e.work_order_id = w.id and e.is_latest and e.status = 'disetujui'), 0);

-- Work order yang SUDAH Selesai/Diambil sebelum pembaruan ini: sparepart-nya dianggap
-- sudah keluar (sebelum stok dicatat di sistem), supaya tetap bisa dibuatkan invoice.
update public.work_order_items i
   set stock_confirmed_at = now()
  from public.work_orders w
 where w.id = i.work_order_id and w.status in ('selesai','diambil')
   and i.item_type = 'sparepart' and i.stock_confirmed_at is null;

-- ---------------------------------------------------------------------
-- 1. Kunci baris yang sudah keluar dari stok
-- ---------------------------------------------------------------------
create or replace function public.tg_wo_item_stock_lock() returns trigger
language plpgsql as $$
begin
  if coalesce(current_setting('bengkel.stock_op', true), '') = '1' then
    return coalesce(new, old);
  end if;
  if tg_op = 'DELETE' then
    if old.stock_confirmed_at is not null then
      raise exception 'Sparepart "%" sudah keluar dari stok. Kembalikan ke stok dulu sebelum dihapus.', old.description;
    end if;
    return old;
  end if;
  if old.stock_confirmed_at is not null and (
       new.qty is distinct from old.qty or new.batch_id is distinct from old.batch_id or new.part_id is distinct from old.part_id
       or new.stock_confirmed_at is distinct from old.stock_confirmed_at or new.stock_movement_id is distinct from old.stock_movement_id) then
    raise exception 'Sparepart "%" sudah keluar dari stok. Kembalikan ke stok dulu sebelum diubah.', old.description;
  end if;
  return new;
end $$;
drop trigger if exists work_order_items_stock_lock on public.work_order_items;
create trigger work_order_items_stock_lock before update or delete on public.work_order_items
  for each row execute function public.tg_wo_item_stock_lock();

-- ---------------------------------------------------------------------
-- 2. Keluarkan semua sparepart work order dari stok (yang belum keluar)
-- ---------------------------------------------------------------------
create or replace function public.issue_wo_parts_internal(p_wo uuid) returns int
language plpgsql security definer set search_path = public as $$
declare v_no text; v_missing text; r record; v_mv uuid; n int := 0;
begin
  select number into v_no from public.work_orders where id = p_wo;
  select string_agg(i.description, ', ' order by i.sort_order) into v_missing
    from public.work_order_items i
   where i.work_order_id = p_wo and i.item_type = 'sparepart' and i.part_id is not null
     and i.stock_confirmed_at is null and i.batch_id is null;
  if v_missing is not null then
    raise exception 'Pilih batch stok dulu untuk sparepart: %', v_missing;
  end if;
  perform set_config('bengkel.stock_op', '1', true);
  for r in select i.id, i.batch_id, i.qty from public.work_order_items i
            where i.work_order_id = p_wo and i.item_type = 'sparepart' and i.part_id is not null
              and i.stock_confirmed_at is null
            order by i.sort_order loop
    v_mv := public.stock_out_internal(r.batch_id, r.qty, 'keluar_work_order', 'Work order ' || v_no, 'work_orders', p_wo);
    update public.work_order_items set stock_confirmed_at = now(), stock_movement_id = v_mv where id = r.id;
    n := n + 1;
  end loop;
  perform set_config('bengkel.stock_op', '', true);
  return n;
end $$;
revoke execute on function public.issue_wo_parts_internal(uuid) from public, anon, authenticated;

-- Kembalikan satu baris ke batch asalnya
create or replace function public.return_wo_item_internal(p_item uuid, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare v_i public.work_order_items; v_b public.stock_batches;
begin
  select * into v_i from public.work_order_items where id = p_item for update;
  if v_i.stock_confirmed_at is null then return; end if;
  perform set_config('bengkel.stock_op', '1', true);
  if v_i.batch_id is null or v_i.stock_movement_id is null then
    -- baris lama (sebelum stok dicatat di sistem): cukup buka kuncinya
    update public.work_order_items set stock_confirmed_at = null, stock_movement_id = null where id = p_item;
    perform set_config('bengkel.stock_op', '', true);
    return;
  end if;
  perform set_config('bengkel.stock_op', '', true);
  select * into v_b from public.stock_batches where id = v_i.batch_id for update;
  update public.stock_batches set qty_remaining = qty_remaining + v_i.qty where id = v_b.id;
  insert into public.stock_movements (branch_id, part_id, batch_id, movement_type, qty, ref_table, ref_id, notes)
  values (v_b.branch_id, v_b.part_id, v_b.id, 'masuk_retur', v_i.qty, 'work_orders', v_i.work_order_id, p_note);
  perform set_config('bengkel.stock_op', '1', true);
  update public.work_order_items set stock_confirmed_at = null, stock_movement_id = null where id = p_item;
  perform set_config('bengkel.stock_op', '', true);
end $$;
revoke execute on function public.return_wo_item_internal(uuid, text) from public, anon, authenticated;

-- Otomatis: Selesai/Diambil -> sparepart keluar. Batal -> sparepart kembali ke stok.
create or replace function public.tg_work_order_stock() returns trigger
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  if new.status is not distinct from old.status then return new; end if;
  if new.status in ('selesai','diambil') then
    perform public.issue_wo_parts_internal(new.id);
  elsif new.status = 'batal' then
    for r in select id from public.work_order_items where work_order_id = new.id and stock_confirmed_at is not null loop
      perform public.return_wo_item_internal(r.id, 'Work order ' || new.number || ' dibatalkan');
    end loop;
  end if;
  return new;
end $$;
drop trigger if exists work_orders_stock on public.work_orders;
create trigger work_orders_stock after update of status on public.work_orders
  for each row execute function public.tg_work_order_stock();

-- ---------------------------------------------------------------------
-- 3. Fungsi untuk aplikasi
-- ---------------------------------------------------------------------
create or replace function public.wo_check_access(p_wo uuid, variadic roles public.app_role[]) returns public.work_orders
language plpgsql security definer set search_path = public as $$
declare v public.work_orders;
begin
  if public.my_role() is null or not (public.my_role() = any(roles)) then
    raise exception 'Anda tidak punya akses untuk tindakan ini';
  end if;
  select * into v from public.work_orders where id = p_wo;
  if not found or not public.can_access_branch(v.branch_id) then raise exception 'Work order tidak ditemukan'; end if;
  if v.status = 'batal' then raise exception 'Work order ini sudah dibatalkan'; end if;
  return v;
end $$;
revoke execute on function public.wo_check_access(uuid, public.app_role[]) from public, anon, authenticated;

-- Keluarkan sparepart lebih awal (sebelum Selesai)
create or replace function public.issue_wo_parts(p_wo uuid) returns int
language plpgsql security definer set search_path = public as $$
declare v public.work_orders;
begin
  v := public.wo_check_access(p_wo, 'pemilik', 'kepala_bengkel', 'gudang');
  if not v.has_spk then raise exception 'Kendaraan belum SPK'; end if;
  return public.issue_wo_parts_internal(p_wo);
end $$;

-- Kembalikan sparepart satu baris ke stok (koreksi)
create or replace function public.return_wo_item(p_item uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_wo uuid;
begin
  select work_order_id into v_wo from public.work_order_items where id = p_item;
  if v_wo is null then raise exception 'Baris tidak ditemukan'; end if;
  perform public.wo_check_access(v_wo, 'pemilik', 'gudang');
  perform public.return_wo_item_internal(p_item, 'Dikembalikan dari work order');
end $$;

-- Pilih / ganti batch untuk baris sparepart. Jika p_qty lebih kecil dari jumlah baris,
-- baris dipecah: p_qty memakai batch ini, sisanya tetap di baris lama (pilih batch lain).
create or replace function public.set_wo_item_batch(
  p_item uuid, p_batch uuid, p_qty numeric default null, p_use_batch_price boolean default false
) returns void
language plpgsql security definer set search_path = public as $$
declare v_i public.work_order_items; v_b public.stock_batches; v_w public.work_orders;
begin
  select * into v_i from public.work_order_items where id = p_item for update;
  if not found then raise exception 'Baris tidak ditemukan'; end if;
  v_w := public.wo_check_access(v_i.work_order_id, 'pemilik', 'kepala_bengkel', 'gudang');
  if v_i.item_type <> 'sparepart' or v_i.part_id is null then raise exception 'Baris ini bukan sparepart dari katalog'; end if;
  if v_i.stock_confirmed_at is not null then raise exception 'Sparepart ini sudah keluar dari stok. Kembalikan ke stok dulu.'; end if;
  select * into v_b from public.stock_batches where id = p_batch;
  if not found or v_b.part_id <> v_i.part_id or v_b.branch_id <> v_w.branch_id then
    raise exception 'Batch tidak cocok dengan sparepart ini';
  end if;

  if p_qty is not null and p_qty > 0 and p_qty < v_i.qty then
    update public.work_order_items set qty = qty - p_qty where id = p_item;
    insert into public.work_order_items (work_order_id, sort_order, item_type, part_id, batch_id, service_id, description,
                                         qty, unit, unit_price, discount_percent, source_estimate_number, manual_line)
    values (v_i.work_order_id, v_i.sort_order, 'sparepart', v_i.part_id, p_batch, null, v_i.description, p_qty, v_i.unit,
            case when p_use_batch_price then v_b.sell_price else v_i.unit_price end, v_i.discount_percent,
            v_i.source_estimate_number, v_i.manual_line);
  else
    update public.work_order_items
       set batch_id = p_batch,
           unit_price = case when p_use_batch_price then v_b.sell_price else unit_price end
     where id = p_item;
  end if;
end $$;

-- Jasa: tambah (p_item null) atau ubah. Pemilik, Kepala Bengkel, Finance.
create or replace function public.save_wo_service(
  p_wo uuid, p_item uuid, p_service uuid, p_description text, p_qty numeric, p_unit_price numeric, p_discount numeric default 0
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid := p_item; v_type public.item_type;
begin
  perform public.wo_check_access(p_wo, 'pemilik', 'kepala_bengkel', 'finance');
  if coalesce(btrim(p_description), '') = '' then raise exception 'Isi nama jasa'; end if;
  if coalesce(p_qty, 0) <= 0 then raise exception 'Jumlah harus lebih dari 0'; end if;
  if coalesce(p_unit_price, -1) < 0 then raise exception 'Harga jasa tidak boleh kosong atau minus'; end if;
  if coalesce(p_discount, 0) < 0 or coalesce(p_discount, 0) > 100 then raise exception 'Diskon harus 0 sampai 100%%'; end if;
  if v_id is null then
    insert into public.work_order_items (work_order_id, sort_order, item_type, service_id, description, qty, unit_price,
                                         discount_percent, manual_line)
    values (p_wo, coalesce((select max(sort_order) + 1 from public.work_order_items where work_order_id = p_wo), 0),
            'jasa', p_service, btrim(p_description), p_qty, p_unit_price, coalesce(p_discount, 0), true)
    returning id into v_id;
  else
    select item_type into v_type from public.work_order_items where id = v_id and work_order_id = p_wo;
    if v_type is null then raise exception 'Baris tidak ditemukan'; end if;
    if v_type <> 'jasa' then raise exception 'Hanya baris jasa yang bisa diubah di sini'; end if;
    update public.work_order_items
       set service_id = coalesce(p_service, service_id), description = btrim(p_description), qty = p_qty,
           unit_price = p_unit_price, discount_percent = coalesce(p_discount, 0)
     where id = v_id;
  end if;
  return v_id;
end $$;

create or replace function public.delete_wo_service(p_item uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_i public.work_order_items;
begin
  select * into v_i from public.work_order_items where id = p_item;
  if not found then raise exception 'Baris tidak ditemukan'; end if;
  perform public.wo_check_access(v_i.work_order_id, 'pemilik', 'kepala_bengkel', 'finance');
  if v_i.item_type <> 'jasa' then raise exception 'Hanya baris jasa yang bisa dihapus di sini'; end if;
  delete from public.work_order_items where id = p_item;
end $$;

-- ---------------------------------------------------------------------
-- 4. Estimasi -> work order: sama seperti pembaruan 005, ditambah
--    - baris yang ditambahkan langsung di work order (jasa Finance) tidak ikut terhapus
--    - diskon total estimasi disimpan di work order
-- ---------------------------------------------------------------------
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
    select w.id into v_wo from public.work_orders w
     where w.vehicle_id = v_est.vehicle_id and w.branch_id = v_est.branch_id
       and w.status in ('antri','dikerjakan','menunggu_sparepart','selesai')
       and not exists (select 1 from public.estimates e where e.work_order_id = w.id)
     order by w.entered_at desc limit 1;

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
    insert into public.work_orders (branch_id, vehicle_id, customer_id, insurer_id, insured_name, km_in, complaint,
                                    is_additional, parent_work_order_id, created_by)
    values (v_est.branch_id, v_est.vehicle_id, v_est.customer_id, v_est.insurer_id, v_est.insured_name, v_est.km,
            case when v_est.is_additional then coalesce(nullif(v_est.notes, ''), v_est.complaint) else v_est.complaint end,
            v_est.is_additional, v_est.parent_work_order_id, auth.uid())
    returning id into v_wo;
  end if;

  update public.estimates set work_order_id = v_wo
   where number = v_est.number and branch_id = v_est.branch_id;

  if exists (select 1 from public.work_order_items
              where work_order_id = v_wo and not manual_line and stock_confirmed_at is not null) then
    raise exception 'Sebagian sparepart sudah keluar dari stok, baris work order tidak bisa diganti otomatis. Kembalikan ke stok dulu.';
  end if;

  delete from public.work_order_items where work_order_id = v_wo and not manual_line;

  insert into public.work_order_items (work_order_id, sort_order, item_type, part_id, batch_id, service_id,
                                       description, qty, unit, unit_price, discount_percent, source_estimate_number)
  select v_wo, sort_order, item_type, part_id, batch_id, service_id, description, qty, unit, unit_price,
         discount_percent, v_est.number
    from public.estimate_items where estimate_id = v_est.id;

  update public.work_orders set discount_total = v_est.discount_total where id = v_wo;
  update public.estimates set status = 'disetujui' where id = v_est.id;

  return v_wo;
end $$;
