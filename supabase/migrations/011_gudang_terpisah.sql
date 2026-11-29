-- =====================================================================
--  PEMBARUAN 011 — Gudang terpisah dari Katalog Sparepart (masukan uji Minggu 2)
--  - Katalog Sparepart sekarang HANYA untuk estimasi (daftar barang & harga).
--  - Gudang punya daftar barang sendiri dengan kategori SPAREPART atau MATERIAL.
--    Barang baru bisa langsung ditambahkan saat barang masuk / pembelian.
--  - Barang keluar dicatat oleh Gudang: pilih batch, jumlah, dan NOPOL (work order)
--    tujuannya. Tidak ada lagi pengeluaran otomatis saat work order selesai.
--    Barang keluar yang salah input bisa dibatalkan (barang kembali ke batchnya).
--  - Omzet & laba: jasa dari work order yang selesai + sparepart/material yang
--    dikeluarkan gudang ke nopol itu (harga jual & harga beli batchnya).
--  - Piutang menampilkan juga kendaraan yang sudah selesai tetapi belum ditagih.
--  Data stok yang sudah ada dipindahkan otomatis ke daftar barang gudang.
--  Jalankan SEKALI di Supabase (setelah 010): SQL Editor > New query > tempel > Run.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Daftar barang gudang (sparepart & material)
-- ---------------------------------------------------------------------
create sequence if not exists public.stock_item_sp_no;   -- kode SP-0001 (sparepart)
create sequence if not exists public.stock_item_mt_no;   -- kode MT-0001 (material)

create table if not exists public.stock_items (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique,
  name        text not null,
  category    text not null default 'sparepart' check (category in ('sparepart','material')),
  brand       text,
  unit        text not null default 'pcs',
  min_stock   numeric(12,2) not null default 0,
  notes       text,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists stock_items_name_idx on public.stock_items (lower(name));

-- Kode otomatis bila dikosongkan: SP-0001 (sparepart) / MT-0001 (material)
create or replace function public.tg_stock_item_code() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.name := btrim(new.name);
  if coalesce(btrim(new.code), '') = '' then
    loop
      new.code := case new.category when 'material' then 'MT-' || lpad(nextval('public.stock_item_mt_no')::text, 4, '0')
                                                 else 'SP-' || lpad(nextval('public.stock_item_sp_no')::text, 4, '0') end;
      exit when not exists (select 1 from public.stock_items where code = new.code and id <> new.id);
    end loop;
  else
    new.code := upper(btrim(new.code));
  end if;
  return new;
end $$;
drop trigger if exists stock_items_code on public.stock_items;
create trigger stock_items_code before insert or update on public.stock_items
  for each row execute function public.tg_stock_item_code();
drop trigger if exists stock_items_updated on public.stock_items;
create trigger stock_items_updated before update on public.stock_items
  for each row execute function public.tg_set_updated_at();

alter table public.stock_items enable row level security;
drop policy if exists stock_items_select on public.stock_items;
drop policy if exists stock_items_insert on public.stock_items;
drop policy if exists stock_items_update on public.stock_items;
create policy stock_items_select on public.stock_items for select to authenticated
  using (public.has_role('pemilik','kepala_bengkel','finance','gudang'));
-- Finance boleh menambah barang baru saat mencatat pembelian
create policy stock_items_insert on public.stock_items for insert to authenticated
  with check (public.has_role('pemilik','finance','gudang'));
create policy stock_items_update on public.stock_items for update to authenticated
  using (public.has_role('pemilik','gudang')) with check (public.has_role('pemilik','gudang'));

-- ---------------------------------------------------------------------
-- 2. Pindahkan stok yang sudah ada: batch, riwayat, dan baris pembelian
--    sekarang menunjuk ke barang gudang (bukan ke katalog sparepart).
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'stock_batches' and column_name = 'part_id') then
    insert into public.stock_items (id, code, name, category, brand, unit, min_stock, is_active)
    select p.id, p.code, p.name, 'sparepart', p.brand, p.unit, p.min_stock, true
      from public.parts p
     where exists (select 1 from public.stock_batches b where b.part_id = p.id)
        or exists (select 1 from public.stock_movements m where m.part_id = p.id)
        or exists (select 1 from public.purchase_items pi where pi.part_id = p.id)
    on conflict (id) do nothing;

    alter table public.stock_batches drop constraint if exists stock_batches_part_id_fkey;
    alter table public.stock_batches rename column part_id to item_id;
    alter table public.stock_batches add constraint stock_batches_item_id_fkey
      foreign key (item_id) references public.stock_items(id);

    alter table public.stock_movements drop constraint if exists stock_movements_part_id_fkey;
    alter table public.stock_movements rename column part_id to item_id;
    alter table public.stock_movements add constraint stock_movements_item_id_fkey
      foreign key (item_id) references public.stock_items(id);

    alter table public.purchase_items drop constraint if exists purchase_items_part_id_fkey;
    alter table public.purchase_items rename column part_id to item_id;
    alter table public.purchase_items add constraint purchase_items_item_id_fkey
      foreign key (item_id) references public.stock_items(id);
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 3. Riwayat stok: nopol tujuan, harga saat keluar, pembatalan
-- ---------------------------------------------------------------------
alter table public.stock_movements
  add column if not exists work_order_id   uuid references public.work_orders(id),
  add column if not exists unit_buy_price  numeric(14,2),
  add column if not exists unit_sell_price numeric(14,2),
  add column if not exists cancelled_at    timestamptz,
  add column if not exists cancelled_by    uuid references auth.users(id),
  add column if not exists reversal_of     uuid references public.stock_movements(id);
create index if not exists stock_movements_wo_idx on public.stock_movements (work_order_id);

update public.stock_movements m
   set unit_buy_price = b.buy_price, unit_sell_price = b.sell_price
  from public.stock_batches b
 where b.id = m.batch_id and m.unit_buy_price is null;
update public.stock_movements
   set work_order_id = ref_id
 where ref_table = 'work_orders' and work_order_id is null
   and ref_id in (select id from public.work_orders);

-- ---------------------------------------------------------------------
-- 4. Hapus pengeluaran otomatis dari work order (sekarang dicatat Gudang)
-- ---------------------------------------------------------------------
drop trigger if exists work_orders_stock on public.work_orders;
drop trigger if exists work_order_items_stock_lock on public.work_order_items;
drop function if exists public.tg_work_order_stock();
drop function if exists public.tg_wo_item_stock_lock();
drop function if exists public.issue_wo_parts(uuid);
drop function if exists public.return_wo_item(uuid);
drop function if exists public.set_wo_item_batch(uuid, uuid, numeric, boolean);
drop function if exists public.issue_wo_parts_internal(uuid);
drop function if exists public.return_wo_item_internal(uuid, text);
drop function if exists public.get_part_stock(uuid);
drop function if exists public.get_part_batches(uuid, uuid);
drop function if exists public.stock_in(uuid, numeric, numeric, numeric, public.stock_move_type, text, uuid);
drop function if exists public.stock_out(uuid, numeric, public.stock_move_type, text);
drop function if exists public.stock_in_internal(uuid, uuid, numeric, numeric, numeric, public.stock_move_type, text, text, uuid, uuid);
drop function if exists public.stock_out_internal(uuid, numeric, public.stock_move_type, text, text, uuid);
drop function if exists public.next_batch_code(uuid, uuid);

-- ---------------------------------------------------------------------
-- 5. Fungsi stok (menggantikan pembaruan 006)
-- ---------------------------------------------------------------------
create or replace function public.next_batch_code(p_branch uuid, p_item uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v_day text := to_char(now() at time zone 'Asia/Jakarta', 'YYMMDD'); v_n int;
begin
  select count(*) + 1 into v_n from public.stock_batches
   where branch_id = p_branch and item_id = p_item and batch_code like 'B' || v_day || '-%';
  return 'B' || v_day || '-' || lpad(v_n::text, 2, '0');
end $$;
revoke execute on function public.next_batch_code(uuid, uuid) from public, anon, authenticated;

create or replace function public.stock_in_internal(
  p_branch uuid, p_item uuid, p_qty numeric, p_buy numeric, p_sell numeric,
  p_type public.stock_move_type, p_notes text, p_ref_table text default null, p_ref_id uuid default null,
  p_purchase_item uuid default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_batch uuid;
begin
  if coalesce(p_qty, 0) <= 0 then raise exception 'Jumlah masuk harus lebih dari 0'; end if;
  if coalesce(p_buy, 0) < 0 or coalesce(p_sell, 0) < 0 then raise exception 'Harga tidak boleh minus'; end if;
  if not exists (select 1 from public.stock_items where id = p_item) then raise exception 'Barang gudang tidak ditemukan'; end if;

  insert into public.stock_batches (branch_id, item_id, batch_code, qty_in, qty_remaining, buy_price, sell_price,
                                    source, purchase_item_id, notes)
  values (p_branch, p_item, public.next_batch_code(p_branch, p_item), p_qty, p_qty, coalesce(p_buy, 0), coalesce(p_sell, 0),
          case p_type when 'masuk_pembelian' then 'pembelian' when 'masuk_retur' then 'retur'
                      when 'saldo_awal' then 'saldo_awal' else 'penyesuaian' end,
          p_purchase_item, nullif(btrim(p_notes), ''))
  returning id into v_batch;

  insert into public.stock_movements (branch_id, item_id, batch_id, movement_type, qty, ref_table, ref_id, notes,
                                      unit_buy_price, unit_sell_price)
  values (p_branch, p_item, v_batch, p_type, p_qty, p_ref_table, p_ref_id, nullif(btrim(p_notes), ''),
          coalesce(p_buy, 0), coalesce(p_sell, 0));
  return v_batch;
end $$;
revoke execute on function public.stock_in_internal(uuid, uuid, numeric, numeric, numeric, public.stock_move_type, text, text, uuid, uuid)
  from public, anon, authenticated;

create or replace function public.stock_out_internal(
  p_batch uuid, p_qty numeric, p_type public.stock_move_type, p_notes text,
  p_ref_table text default null, p_ref_id uuid default null, p_wo uuid default null, p_sell numeric default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_b public.stock_batches; v_mv uuid; v_name text;
begin
  if coalesce(p_qty, 0) <= 0 then raise exception 'Jumlah keluar harus lebih dari 0'; end if;
  select * into v_b from public.stock_batches where id = p_batch for update;
  if not found then raise exception 'Batch stok tidak ditemukan'; end if;
  if v_b.qty_remaining < p_qty then
    select name into v_name from public.stock_items where id = v_b.item_id;
    raise exception 'Stok % batch % tidak cukup: sisa %, diminta %',
      v_name, coalesce(v_b.batch_code, '-'), trim_scale(v_b.qty_remaining), trim_scale(p_qty);
  end if;
  update public.stock_batches set qty_remaining = qty_remaining - p_qty where id = p_batch;
  insert into public.stock_movements (branch_id, item_id, batch_id, movement_type, qty, ref_table, ref_id, notes,
                                      work_order_id, unit_buy_price, unit_sell_price)
  values (v_b.branch_id, v_b.item_id, p_batch, p_type, -p_qty, p_ref_table, p_ref_id, nullif(btrim(p_notes), ''),
          p_wo, v_b.buy_price, coalesce(p_sell, v_b.sell_price))
  returning id into v_mv;
  return v_mv;
end $$;
revoke execute on function public.stock_out_internal(uuid, numeric, public.stock_move_type, text, text, uuid, uuid, numeric)
  from public, anon, authenticated;

-- Barang masuk selain pembelian (stok awal, retur, penyesuaian). Gudang & Pemilik.
create or replace function public.stock_in(
  p_item uuid, p_qty numeric, p_buy numeric, p_sell numeric,
  p_type public.stock_move_type default 'saldo_awal', p_notes text default null, p_branch uuid default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_branch uuid := coalesce(p_branch, public.my_branch());
begin
  if not public.has_role('pemilik','gudang') then
    raise exception 'Hanya Gudang atau Pemilik yang bisa input barang masuk';
  end if;
  if not public.can_access_branch(v_branch) then raise exception 'Cabang tidak ditemukan'; end if;
  if p_type not in ('saldo_awal','masuk_retur','masuk_penyesuaian') then
    raise exception 'Jenis barang masuk tidak dikenal. Barang dari supplier dicatat lewat menu Pembelian.';
  end if;
  return public.stock_in_internal(v_branch, p_item, p_qty, p_buy, p_sell, p_type, p_notes);
end $$;

-- Barang keluar. Gudang & Pemilik.
--  - keluar_work_order: ke nopol (work order) tertentu, masuk omzet dengan harga jual p_sell
--    (kosong = harga jual batch).
--  - keluar_retur_supplier / keluar_rusak / keluar_penyesuaian: wajib ada keterangan.
create or replace function public.stock_out(
  p_batch uuid, p_qty numeric, p_type public.stock_move_type default 'keluar_work_order',
  p_wo uuid default null, p_sell numeric default null, p_notes text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_branch uuid; v_wo public.work_orders; v_plate text;
begin
  if not public.has_role('pemilik','gudang') then
    raise exception 'Hanya Gudang atau Pemilik yang bisa input barang keluar';
  end if;
  select branch_id into v_branch from public.stock_batches where id = p_batch;
  if v_branch is null or not public.can_access_branch(v_branch) then raise exception 'Batch stok tidak ditemukan'; end if;

  if p_type = 'keluar_work_order' then
    if p_wo is null then raise exception 'Pilih nopol tujuan barang keluar'; end if;
    select * into v_wo from public.work_orders where id = p_wo;
    if not found or v_wo.branch_id <> v_branch then raise exception 'Work order tujuan tidak ditemukan'; end if;
    if v_wo.status = 'batal' then raise exception 'Work order % sudah dibatalkan', v_wo.number; end if;
    if p_sell is not null and p_sell < 0 then raise exception 'Harga jual tidak boleh minus'; end if;
    select plate_number into v_plate from public.vehicles where id = v_wo.vehicle_id;
    return public.stock_out_internal(p_batch, p_qty, p_type,
             concat_ws(' · ', 'Ke ' || v_plate || ' (' || v_wo.number || ')', nullif(btrim(p_notes), '')),
             'work_orders', p_wo, p_wo, p_sell);
  elsif p_type in ('keluar_retur_supplier','keluar_rusak','keluar_penyesuaian') then
    if coalesce(btrim(p_notes), '') = '' then raise exception 'Isi keterangan barang keluar'; end if;
    return public.stock_out_internal(p_batch, p_qty, p_type, p_notes);
  end if;
  raise exception 'Jenis barang keluar tidak dikenal';
end $$;

-- Batalkan barang keluar yang salah input: jumlahnya kembali ke batch asal.
create or replace function public.cancel_stock_out(p_movement uuid, p_reason text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_m public.stock_movements;
begin
  if not public.has_role('pemilik','gudang') then
    raise exception 'Hanya Gudang atau Pemilik yang bisa membatalkan barang keluar';
  end if;
  select * into v_m from public.stock_movements where id = p_movement for update;
  if not found or not public.can_access_branch(v_m.branch_id) then raise exception 'Data barang keluar tidak ditemukan'; end if;
  if v_m.qty >= 0 or v_m.batch_id is null
     or v_m.movement_type not in ('keluar_work_order','keluar_retur_supplier','keluar_rusak','keluar_penyesuaian')
     or coalesce(v_m.ref_table, '') = 'purchases' then
    raise exception 'Hanya barang keluar yang bisa dibatalkan di sini';
  end if;
  if v_m.cancelled_at is not null then raise exception 'Barang keluar ini sudah dibatalkan'; end if;

  update public.stock_batches set qty_remaining = qty_remaining - v_m.qty where id = v_m.batch_id;
  insert into public.stock_movements (branch_id, item_id, batch_id, movement_type, qty, ref_table, ref_id, notes,
                                      work_order_id, unit_buy_price, unit_sell_price, reversal_of)
  values (v_m.branch_id, v_m.item_id, v_m.batch_id,
          case when v_m.movement_type = 'keluar_work_order' then 'masuk_retur' else 'masuk_penyesuaian' end::public.stock_move_type,
          -v_m.qty, v_m.ref_table, v_m.ref_id,
          concat_ws(' · ', 'Batal keluar', v_m.notes, nullif(btrim(p_reason), '')),
          v_m.work_order_id, v_m.unit_buy_price, v_m.unit_sell_price, v_m.id);
  update public.stock_movements set cancelled_at = now(), cancelled_by = auth.uid() where id = p_movement;
end $$;

-- Sisa stok per barang (untuk peringatan stok minimum)
create or replace function public.get_item_stock(p_branch uuid default null)
returns table (item_id uuid, qty numeric)
language plpgsql stable security definer set search_path = public as $$
declare v_branch uuid := coalesce(p_branch, public.my_branch());
begin
  if not public.can_access_branch(v_branch) or not public.has_role('pemilik','kepala_bengkel','finance','gudang') then return; end if;
  return query
    select b.item_id, sum(b.qty_remaining)::numeric from public.stock_batches b
     where b.branch_id = v_branch group by b.item_id;
end $$;

-- Pilihan nopol / work order tujuan barang keluar (cari no. polisi, no. WO, atau no. SPK)
create or replace function public.stock_wo_options(p_term text default null, p_branch uuid default null)
returns table (work_order_id uuid, number text, plate_number text, vehicle text, customer_name text,
               status public.wo_status, spk_number text, entered_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare v_branch uuid := coalesce(p_branch, public.my_branch());
        v_t text := replace(lower(coalesce(btrim(p_term), '')), ' ', '');
begin
  if not public.can_access_branch(v_branch) or not public.has_role('pemilik','kepala_bengkel','gudang') then return; end if;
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

-- Barang gudang yang keluar ke satu work order
create or replace function public.wo_stock_issues(p_wo uuid)
returns table (movement_id uuid, created_at timestamptz, item_id uuid, item_code text, item_name text, category text,
               unit text, batch_code text, qty numeric, unit_sell_price numeric, unit_buy_price numeric,
               notes text, cancelled_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare v_branch uuid;
begin
  select branch_id into v_branch from public.work_orders where id = p_wo;
  if v_branch is null or not public.can_access_branch(v_branch)
     or not public.has_role('pemilik','kepala_bengkel','finance','gudang') then return; end if;
  return query
    select m.id, m.created_at, m.item_id, si.code, si.name, si.category, si.unit, b.batch_code, -m.qty,
           m.unit_sell_price, m.unit_buy_price, m.notes, m.cancelled_at
      from public.stock_movements m
      join public.stock_items si on si.id = m.item_id
      left join public.stock_batches b on b.id = m.batch_id
     where m.work_order_id = p_wo and m.qty < 0
     order by m.created_at;
end $$;

-- Work order tidak bisa dibatalkan selama masih ada barang gudang yang keluar ke sana
create or replace function public.tg_wo_cancel_stock_check() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'batal' and old.status is distinct from 'batal'
     and exists (select 1 from public.stock_movements
                  where work_order_id = new.id and qty < 0 and cancelled_at is null and reversal_of is null) then
    raise exception 'Masih ada barang gudang yang dikeluarkan ke work order ini. Minta Gudang membatalkan barang keluarnya dulu.';
  end if;
  return new;
end $$;
drop trigger if exists work_orders_cancel_stock on public.work_orders;
create trigger work_orders_cancel_stock before update of status on public.work_orders
  for each row execute function public.tg_wo_cancel_stock_check();

-- ---------------------------------------------------------------------
-- 6. Pembelian memakai barang gudang (menggantikan pembaruan 007)
--    p_items : [{item_id, qty, buy_price, sell_price}, ...]
-- ---------------------------------------------------------------------
create or replace function public.create_purchase(p_header jsonb, p_items jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_branch uuid := public.my_branch();
  v_id uuid; v_item uuid; v_no text; x jsonb;
  v_term public.payment_term := coalesce(nullif(p_header->>'payment_term', ''), 'tunai')::public.payment_term;
  v_date date := coalesce(nullif(p_header->>'purchase_date', '')::date, (now() at time zone 'Asia/Jakarta')::date);
  v_due date := nullif(p_header->>'due_date', '')::date;
  v_sub numeric; v_disc numeric := coalesce(nullif(p_header->>'discount', '')::numeric, 0);
  v_tax numeric := coalesce(nullif(p_header->>'tax', '')::numeric, 0);
  v_total numeric; v_days int;
begin
  if not public.has_role('pemilik','finance','gudang') then
    raise exception 'Hanya Pemilik, Finance, atau Gudang yang bisa mencatat pembelian';
  end if;
  if v_branch is null then raise exception 'Akun Anda belum terhubung ke cabang'; end if;
  if jsonb_array_length(coalesce(p_items, '[]'::jsonb)) = 0 then raise exception 'Isi minimal satu barang'; end if;
  select payment_term_days into v_days from public.suppliers where id = (p_header->>'supplier_id')::uuid;
  if not found then raise exception 'Pilih supplier'; end if;
  if v_disc < 0 or v_tax < 0 then raise exception 'Diskon dan pajak tidak boleh minus'; end if;
  if v_term = 'tempo' then
    v_due := coalesce(v_due, v_date + coalesce(v_days, 0));
    if v_due < v_date then raise exception 'Jatuh tempo tidak boleh sebelum tanggal pembelian'; end if;
  else
    v_due := null;
  end if;

  insert into public.purchases (branch_id, supplier_id, purchase_date, supplier_invoice_no, payment_term, due_date,
                                discount, tax, notes)
  values (v_branch, (p_header->>'supplier_id')::uuid, v_date, nullif(btrim(p_header->>'supplier_invoice_no'), ''),
          v_term, v_due, v_disc, v_tax, nullif(btrim(p_header->>'notes'), ''))
  returning id, number into v_id, v_no;

  for x in select * from jsonb_array_elements(p_items) loop
    if coalesce((x->>'qty')::numeric, 0) <= 0 then raise exception 'Jumlah setiap baris harus lebih dari 0'; end if;
    insert into public.purchase_items (purchase_id, item_id, qty, qty_received, buy_price, sell_price)
    values (v_id, (x->>'item_id')::uuid, (x->>'qty')::numeric, (x->>'qty')::numeric,
            coalesce(nullif(x->>'buy_price', '')::numeric, 0), coalesce(nullif(x->>'sell_price', '')::numeric, 0))
    returning id into v_item;
    perform public.stock_in_internal(v_branch, (x->>'item_id')::uuid, (x->>'qty')::numeric,
              coalesce(nullif(x->>'buy_price', '')::numeric, 0), coalesce(nullif(x->>'sell_price', '')::numeric, 0),
              'masuk_pembelian', 'Pembelian ' || v_no, 'purchases', v_id, v_item);
  end loop;

  select coalesce(sum(line_total), 0) into v_sub from public.purchase_items where purchase_id = v_id;
  v_total := greatest(v_sub - v_disc, 0) + v_tax;
  update public.purchases set subtotal = v_sub, total = v_total where id = v_id;

  if v_term = 'tunai' and v_total > 0 then
    insert into public.purchase_payments (purchase_id, paid_at, amount, method, bank_account_id, notes)
    values (v_id, v_date, v_total, coalesce(nullif(p_header->>'pay_method', ''), 'tunai')::public.payment_method,
            nullif(p_header->>'bank_account_id', '')::uuid, 'Dibayar saat pembelian');
  end if;
  perform public.refresh_purchase_paid(v_id);
  return v_id;
end $$;

-- ---------------------------------------------------------------------
-- 7. Estimasi -> work order: tanpa pemeriksaan stok (katalog tidak terhubung ke gudang)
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

  delete from public.work_order_items where work_order_id = v_wo and not manual_line;

  insert into public.work_order_items (work_order_id, sort_order, item_type, part_id, service_id,
                                       description, qty, unit, unit_price, discount_percent, source_estimate_number)
  select v_wo, sort_order, item_type, part_id, service_id, description, qty, unit, unit_price,
         discount_percent, v_est.number
    from public.estimate_items where estimate_id = v_est.id;

  update public.work_orders set discount_total = v_est.discount_total where id = v_wo;
  update public.estimates set status = 'disetujui' where id = v_est.id;

  return v_wo;
end $$;

-- ---------------------------------------------------------------------
-- 8. Terbitkan invoice tanpa mengeluarkan stok (menggantikan pembaruan 009)
--    Modal sparepart/material diambil dari barang yang dikeluarkan gudang ke work order-nya.
-- ---------------------------------------------------------------------
create or replace function public.issue_invoice(p_id uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v public.invoices; w record; v_cost numeric; v_or uuid; v_cust public.customers; v_wo public.work_orders;
begin
  v := public.inv_check(p_id);
  if v.status <> 'draf' then raise exception 'Invoice ini sudah terbit'; end if;
  if v.kind <> 'own_risk' and not exists (select 1 from public.invoice_work_orders where invoice_id = p_id) then
    raise exception 'Invoice belum berisi work order';
  end if;
  for w in select iw.work_order_id, wo.number, wo.status from public.invoice_work_orders iw
             join public.work_orders wo on wo.id = iw.work_order_id where iw.invoice_id = p_id loop
    if w.status not in ('selesai','diambil') then raise exception 'Work order % belum Selesai', w.number; end if;
    if exists (select 1 from public.invoice_work_orders iw2 join public.invoices i2 on i2.id = iw2.invoice_id
                where iw2.work_order_id = w.work_order_id and i2.id <> p_id and i2.status = 'terbit' and i2.kind <> 'own_risk') then
      raise exception 'Work order % sudah masuk invoice lain', w.number;
    end if;
  end loop;

  perform public.recalc_invoice(p_id);
  select * into v from public.invoices where id = p_id;
  if v.kind = 'asuransi' and v.own_risk_amount > (v.subtotal_parts + v.subtotal_services - v.discount) then
    raise exception 'Own risk lebih besar dari total perbaikan';
  end if;
  if v.total <= 0 and not (v.kind = 'asuransi' and v.own_risk_amount > 0) then
    raise exception 'Total invoice Rp 0. Periksa isi work order.';
  end if;

  -- salin baris pekerjaan (arsip isi invoice)
  delete from public.invoice_items where invoice_id = p_id;
  insert into public.invoice_items (invoice_id, sort_order, item_type, part_id, service_id, description, qty, unit,
                                    unit_price, discount_percent, work_order_id)
  select p_id, row_number() over (order by iw.sort_order, i.sort_order)::int, i.item_type, i.part_id, i.service_id,
         i.description, i.qty, i.unit, i.unit_price, i.discount_percent, i.work_order_id
    from public.work_order_items i join public.invoice_work_orders iw on iw.work_order_id = i.work_order_id
   where iw.invoice_id = p_id;
  select coalesce(sum(-m.qty * coalesce(m.unit_buy_price, 0)), 0) into v_cost
    from public.stock_movements m join public.invoice_work_orders iw on iw.work_order_id = m.work_order_id
   where iw.invoice_id = p_id;

  update public.invoices
     set status = 'terbit', issued_at = now(), issued_by = auth.uid(), cost_of_parts = round(v_cost, 0),
         number = case when external_billing then null else public.next_invoice_number(branch_id, invoice_date) end,
         due_date = case when payment_term = 'tempo' then public.add_working_days(invoice_date, coalesce(top_days, 0)) else invoice_date end
   where id = p_id;

  -- Invoice own risk ke pemilik kendaraan
  if v.kind = 'asuransi' and v.own_risk_amount > 0 then
    select * into v_cust from public.customers where id = v.customer_id;
    select * into v_wo from public.work_orders where id = v.work_order_id;
    insert into public.invoices (branch_id, kind, work_order_id, vehicle_id, customer_id, bill_to_id, bill_to_name, vehicle_desc,
                                 plate_number, repair_description, estimate_ref, payment_term, invoice_date, due_date,
                                 own_risk_amount, ppn_rate, bank_account_id, signer_id, extra_fields, extra_show,
                                 related_invoice_id, status, issued_at, issued_by, number)
    values (v.branch_id, 'own_risk', v.work_order_id, v.vehicle_id, v.customer_id, v.customer_id,
            coalesce(nullif(v_wo.insured_name, ''), v_cust.name), v.vehicle_desc, v.plate_number,
            'Own Risk (Risiko Sendiri) Klaim ' || coalesce((select name from public.customers where id = v.bill_to_id), 'Asuransi'),
            v.estimate_ref, 'tunai', v.invoice_date, v.invoice_date, v.own_risk_amount, v.ppn_rate, v.bank_account_id, v.signer_id,
            v.extra_fields, array['no_spk','no_klaim'], p_id, 'terbit', now(), auth.uid(),
            public.next_invoice_number(v.branch_id, v.invoice_date))
    returning id into v_or;
    perform public.recalc_invoice(v_or);
    update public.invoices set related_invoice_id = v_or where id = p_id;
  end if;
  return p_id;
end $$;

-- ---------------------------------------------------------------------
-- 9. Laporan
-- ---------------------------------------------------------------------
-- Omzet & laba per work order (nopol):
--  - work order Selesai/Diambil dengan tanggal selesai di periode, dan
--  - work order yang belum selesai tetapi sudah menerima barang dari gudang (done_date kosong).
--  Jasa = baris jasa work order. Sparepart/material = barang keluar gudang ke work order itu
--  (harga jual saat keluar); modal = harga beli batchnya. Barang keluar yang dibatalkan tidak dihitung.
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
             and exists (select 1 from public.stock_movements m where m.work_order_id = w.id)))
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
    select i.work_order_id, sum(i.line_total) as jasa
      from public.work_order_items i
     where i.item_type = 'jasa' and i.work_order_id in (select wo.id from wo)
     group by i.work_order_id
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

-- Work order Selesai/Diambil yang belum punya invoice terbit (termasuk yang invoicenya masih draf)
create or replace function public.unbilled_work_orders(p_branch uuid default null)
returns table (work_order_id uuid, number text, plate_number text, spk_number text, customer_name text,
               insurer_name text, status public.wo_status, finished_at timestamptz, amount numeric, draft_invoice_id uuid)
language plpgsql stable security definer set search_path = public as $$
declare v_branch uuid := coalesce(p_branch, public.my_branch());
begin
  if not public.can_access_branch(v_branch) or not public.has_role('pemilik','kepala_bengkel','admin','finance') then return; end if;
  return query
    select w.id, w.number, v.plate_number, w.spk_number, c.name, ins.name, w.status, w.finished_at, public.wo_amount(w.id),
           (select i.id from public.invoice_work_orders iw join public.invoices i on i.id = iw.invoice_id
             where iw.work_order_id = w.id and i.status = 'draf' and i.kind <> 'own_risk' limit 1)
      from public.work_orders w
      join public.vehicles v on v.id = w.vehicle_id
      left join public.customers c on c.id = w.customer_id
      left join public.customers ins on ins.id = w.insurer_id
     where w.branch_id = v_branch and w.status in ('selesai','diambil')
       and not exists (select 1 from public.invoice_work_orders iw join public.invoices i on i.id = iw.invoice_id
                        where iw.work_order_id = w.id and i.status = 'terbit' and i.kind <> 'own_risk')
     order by w.finished_at;
end $$;
