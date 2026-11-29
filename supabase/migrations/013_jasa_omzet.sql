-- =====================================================================
-- 013 — Jasa untuk omzet diinput terpisah (tidak dari estimasi)
--
-- - Tabel baru wo_jasa: jasa per nopol (work order) yang dihitung ke omzet.
--   Diinput oleh Finance (juga Pemilik / Kepala Bengkel / Developer) dari menu
--   "Input Jasa" atau dari halaman work order.
-- - Laporan omzet & laba: kolom Jasa sekarang HANYA dari wo_jasa.
--   Jasa di estimasi / work order tetap dipakai untuk tagihan (invoice) saja.
-- - Jasa yang dulu ditambahkan Finance langsung di work order (baris manual)
--   disalin ke wo_jasa supaya tidak hilang dari omzet.
-- - Pencarian nopol (dipakai Gudang & input jasa) sekarang juga untuk Finance.
--
-- Jalankan SEKALI di Supabase SQL Editor setelah 012.
-- =====================================================================

create table if not exists public.wo_jasa (
  id             uuid primary key default gen_random_uuid(),
  branch_id      uuid not null references public.branches(id),
  work_order_id  uuid not null references public.work_orders(id) on delete cascade,
  service_id     uuid references public.services(id) on delete set null,
  description    text not null check (btrim(description) <> ''),
  qty            numeric(12,2) not null default 1 check (qty > 0),
  unit_price     numeric(14,2) not null default 0 check (unit_price >= 0),
  amount         numeric(14,2) generated always as (round(qty * unit_price, 0)) stored,
  notes          text,
  created_by     uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at     timestamptz not null default now(),
  updated_by     uuid references public.profiles(id) on delete set null,
  updated_at     timestamptz
);
create index if not exists wo_jasa_wo_idx on public.wo_jasa (work_order_id);
create index if not exists wo_jasa_branch_idx on public.wo_jasa (branch_id, created_at desc);

alter table public.wo_jasa enable row level security;
drop policy if exists wo_jasa_select on public.wo_jasa;
create policy wo_jasa_select on public.wo_jasa for select to authenticated
  using (public.has_role('pemilik','kepala_bengkel','finance') and public.can_access_branch(branch_id));
-- Tidak ada izin tulis langsung: tambah / ubah / hapus lewat fungsi di bawah.

-- Salin jasa yang dulu ditambahkan langsung di work order (bukan dari estimasi)
insert into public.wo_jasa (branch_id, work_order_id, service_id, description, qty, unit_price, notes, created_by)
select w.branch_id, i.work_order_id, i.service_id, i.description, i.qty,
       round(i.unit_price * (1 - coalesce(i.discount_percent, 0) / 100), 2),
       'Dipindahkan dari jasa yang ditambahkan di work order', null
  from public.work_order_items i
  join public.work_orders w on w.id = i.work_order_id
 where i.item_type = 'jasa' and i.manual_line
   and not exists (select 1 from public.wo_jasa j where j.work_order_id = i.work_order_id);

-- ---------------------------------------------------------------------
-- Tambah (p_id null) / ubah jasa omzet
-- ---------------------------------------------------------------------
create or replace function public.save_wo_jasa(
  p_id uuid, p_wo uuid, p_service uuid, p_description text, p_qty numeric, p_unit_price numeric, p_notes text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_old public.wo_jasa; v_w public.work_orders; v_id uuid := p_id;
begin
  if p_id is not null then
    select * into v_old from public.wo_jasa where id = p_id;
    if not found or not public.can_access_branch(v_old.branch_id) then raise exception 'Data jasa tidak ditemukan'; end if;
    p_wo := coalesce(p_wo, v_old.work_order_id);
  end if;
  if p_wo is null then raise exception 'Pilih nopol / work order dulu'; end if;
  v_w := public.wo_check_access(p_wo, 'pemilik', 'kepala_bengkel', 'finance');
  if coalesce(btrim(p_description), '') = '' then raise exception 'Isi nama jasa'; end if;
  if coalesce(p_qty, 0) <= 0 then raise exception 'Jumlah harus lebih dari 0'; end if;
  if coalesce(p_unit_price, -1) < 0 then raise exception 'Harga jasa tidak boleh kosong atau minus'; end if;

  if v_id is null then
    insert into public.wo_jasa (branch_id, work_order_id, service_id, description, qty, unit_price, notes)
    values (v_w.branch_id, p_wo, p_service, btrim(p_description), p_qty, p_unit_price, nullif(btrim(p_notes), ''))
    returning id into v_id;
  else
    update public.wo_jasa
       set branch_id = v_w.branch_id, work_order_id = p_wo, service_id = p_service, description = btrim(p_description),
           qty = p_qty, unit_price = p_unit_price, notes = nullif(btrim(p_notes), ''),
           updated_by = auth.uid(), updated_at = now()
     where id = v_id;
  end if;
  return v_id;
end $$;

create or replace function public.delete_wo_jasa(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v public.wo_jasa;
begin
  select * into v from public.wo_jasa where id = p_id;
  if not found or not public.can_access_branch(v.branch_id) then raise exception 'Data jasa tidak ditemukan'; end if;
  if not public.has_role('pemilik', 'kepala_bengkel', 'finance') then
    raise exception 'Anda tidak punya akses untuk tindakan ini';
  end if;
  delete from public.wo_jasa where id = p_id;
end $$;

-- ---------------------------------------------------------------------
-- Pencarian nopol / work order (Gudang untuk barang keluar, Finance untuk input jasa)
-- ---------------------------------------------------------------------
create or replace function public.stock_wo_options(p_term text default null, p_branch uuid default null)
returns table (work_order_id uuid, number text, plate_number text, vehicle text, customer_name text,
               status public.wo_status, spk_number text, entered_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare v_branch uuid := coalesce(p_branch, public.my_branch());
        v_t text := replace(lower(coalesce(btrim(p_term), '')), ' ', '');
begin
  if not public.can_access_branch(v_branch) or not public.has_role('pemilik','kepala_bengkel','gudang','finance') then return; end if;
  return query
    select w.id, w.number, v.plate_number, btrim(concat_ws(' ', v.brand, v.model)), c.name, w.status, w.spk_number, w.entered_at
      from public.work_orders w
      join public.vehicles v on v.id = w.vehicle_id
      left join public.customers c on c.id = w.customer_id
     where w.branch_id = v_branch and w.status <> 'batal'
       and (v_t = ''
            or strpos(replace(lower(v.plate_number), ' ', ''), v_t) > 0
            or strpos(lower(coalesce(w.number, '')), v_t) > 0
            or strpos(replace(lower(coalesce(w.spk_number, '')), ' ', ''), v_t) > 0)
       and (v_t <> '' or w.status <> 'diambil' or w.picked_up_at > now() - interval '30 days')
     order by (w.status = 'diambil'), w.entered_at desc
     limit 20;
end $$;

-- ---------------------------------------------------------------------
-- Laporan omzet & laba per work order (nopol)
--  - work order Selesai/Diambil dengan tanggal selesai di periode, dan
--  - work order yang belum selesai tetapi sudah ada barang gudang / jasa (done_date kosong).
--  Jasa = jasa yang diinput per nopol (wo_jasa), BUKAN dari estimasi.
--  Sparepart/material = barang keluar gudang ke work order itu (harga jual saat keluar);
--  modal = harga beli batchnya. Barang keluar yang dibatalkan tidak dihitung.
-- ---------------------------------------------------------------------
create or replace function public.report_omzet(p_from date, p_to date, p_branch uuid default null)
returns table (work_order_id uuid, wo_number text, spk_number text, plate_number text, customer_name text,
               insurer_name text, status public.wo_status, done_date date, jasa numeric, sparepart numeric,
               material numeric, modal_sparepart numeric, modal_material numeric)
language plpgsql stable security definer set search_path = public as $$
declare v_branch uuid := coalesce(p_branch, public.my_branch());
begin
  if not public.can_access_branch(v_branch) or not public.has_role('pemilik','kepala_bengkel','finance') then return; end if;
  return query
  with wo as (
    select w.* from public.work_orders w
     where w.branch_id = v_branch
       and ((w.status in ('selesai','diambil')
             and (w.finished_at at time zone 'Asia/Jakarta')::date between p_from and p_to)
            or (w.status in ('antri','dikerjakan','menunggu_sparepart')
             and (exists (select 1 from public.stock_movements m where m.work_order_id = w.id)
                  or exists (select 1 from public.wo_jasa j where j.work_order_id = w.id))))
  ), mv as (
    select m.work_order_id,
           sum(-m.qty * coalesce(m.unit_sell_price, 0)) filter (where si.category = 'sparepart') as sp,
           sum(-m.qty * coalesce(m.unit_sell_price, 0)) filter (where si.category = 'material')  as mt,
           sum(-m.qty * coalesce(m.unit_buy_price, 0))  filter (where si.category = 'sparepart') as msp,
           sum(-m.qty * coalesce(m.unit_buy_price, 0))  filter (where si.category = 'material')  as mmt
      from public.stock_movements m join public.stock_items si on si.id = m.item_id
     where m.work_order_id in (select wo.id from wo)
     group by m.work_order_id
  ), js as (
    select j.work_order_id, sum(j.amount) as jasa
      from public.wo_jasa j
     where j.work_order_id in (select wo.id from wo)
     group by j.work_order_id
  )
  select wo.id, wo.number, wo.spk_number, v.plate_number, c.name, ins.name, wo.status,
         case when wo.status in ('selesai','diambil') then (wo.finished_at at time zone 'Asia/Jakarta')::date end,
         round(coalesce(js.jasa, 0)), round(coalesce(mv.sp, 0)), round(coalesce(mv.mt, 0)),
         round(coalesce(mv.msp, 0)), round(coalesce(mv.mmt, 0))
    from wo
    join public.vehicles v on v.id = wo.vehicle_id
    left join public.customers c on c.id = wo.customer_id
    left join public.customers ins on ins.id = wo.insurer_id
    left join mv on mv.work_order_id = wo.id
    left join js on js.work_order_id = wo.id
   order by wo.finished_at nulls last, wo.number;
end $$;
