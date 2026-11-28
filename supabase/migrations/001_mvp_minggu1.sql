-- =====================================================================
--  SISTEM BENGKEL — SKEMA DATABASE MVP (Minggu 1, sudah disiapkan untuk Minggu 2)
--  Jalankan SEKALI di Supabase: Dashboard > SQL Editor > New query > tempel > Run.
--
--  Isi file ini:
--   1. Tipe data (enum)
--   2. Tabel inti Minggu 1: cabang, pengguna, mekanik, pelanggan, kendaraan,
--      katalog sparepart, daftar jasa, estimasi, work order (antrian + SPK)
--   3. Tabel Minggu 2 (belum dipakai aplikasi): stok per batch, supplier,
--      pembelian + hutang, invoice + PPN + kolom tambahan, pembayaran, rekening
--   4. Fungsi & trigger: penomoran dokumen, total estimasi, aturan SPK, dll.
--   5. Row Level Security (hak akses per peran & per cabang)
--   6. Storage (file SPK dan foto sparepart)
--   7. Data awal (cabang pertama)
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. ENUM
-- ---------------------------------------------------------------------
create type public.app_role        as enum ('pemilik','kepala_bengkel','admin','finance','gudang');
create type public.customer_type   as enum ('perorangan','perusahaan','asuransi');
create type public.estimate_status as enum ('draf','dikirim','disetujui','ditolak');
create type public.wo_status       as enum ('antri','dikerjakan','menunggu_sparepart','selesai','diambil','batal');
create type public.spk_issuer      as enum ('pelanggan','asuransi');
create type public.item_type       as enum ('sparepart','jasa');
-- Minggu 2
create type public.payment_term    as enum ('tunai','tempo');
create type public.payment_method  as enum ('tunai','transfer');
create type public.pay_status      as enum ('belum_bayar','sebagian','lunas');
create type public.invoice_status  as enum ('terbit','batal');
create type public.stock_move_type as enum (
  'masuk_pembelian','masuk_retur','masuk_penyesuaian','saldo_awal',
  'keluar_work_order','keluar_retur_supplier','keluar_rusak','keluar_penyesuaian',
  'transfer_keluar','transfer_masuk','opname'
);


-- ---------------------------------------------------------------------
-- 1b. FUNGSI BANTU HAK AKSES (dipakai di RLS & nilai default)
--     Ditulis plpgsql supaya bisa dibuat sebelum tabel profiles ada.
-- ---------------------------------------------------------------------
create or replace function public.my_role() returns public.app_role
language plpgsql stable security definer set search_path = public as $$
begin
  return (select p.role from public.profiles p where p.id = auth.uid() and p.is_active);
end $$;

create or replace function public.my_branch() returns uuid
language plpgsql stable security definer set search_path = public as $$
begin
  return (select p.branch_id from public.profiles p where p.id = auth.uid() and p.is_active);
end $$;

create or replace function public.has_role(variadic roles public.app_role[]) returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  return coalesce(public.my_role() = any(roles), false);
end $$;

-- Pemilik boleh semua cabang; peran lain hanya cabangnya sendiri.
create or replace function public.can_access_branch(b uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare r public.app_role := public.my_role();
begin
  return r is not null and (r = 'pemilik' or b = public.my_branch());
end $$;

-- ---------------------------------------------------------------------
-- 2. TABEL INTI (MINGGU 1)
-- ---------------------------------------------------------------------
create table public.branches (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique,              -- dipakai di nomor dokumen, mis. CAB1
  name        text not null,
  address     text,
  phone       text,
  email       text,
  logo_url    text,
  ppn_rate    numeric(5,2) not null default 11,  -- persen, dipakai invoice (Minggu 2)
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);

create table public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  full_name   text,
  email       text,
  role        public.app_role,                   -- NULL = belum diberi akses
  branch_id   uuid references public.branches(id),
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);

create table public.mechanics (
  id          uuid primary key default gen_random_uuid(),
  branch_id   uuid not null references public.branches(id),
  name        text not null,
  phone       text,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);

-- Pelanggan & kendaraan berlaku untuk semua cabang.
create table public.customers (
  id              uuid primary key default gen_random_uuid(),
  type            public.customer_type not null default 'perorangan',
  name            text not null,
  phone           text,
  email           text,
  address         text,
  contact_person  text,                          -- untuk perusahaan / asuransi
  notes           text,
  created_by      uuid default auth.uid() references auth.users(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index customers_name_idx on public.customers (lower(name));

create table public.vehicles (
  id              uuid primary key default gen_random_uuid(),
  customer_id     uuid not null references public.customers(id),
  plate_number    text not null,
  brand           text,
  model           text,
  year            int,
  color           text,
  chassis_number  text,
  engine_number   text,
  last_km         int,
  notes           text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
-- No. polisi unik, tidak peduli spasi / huruf besar-kecil.
create unique index vehicles_plate_uidx on public.vehicles (upper(regexp_replace(plate_number, '\s', '', 'g')));
create index vehicles_customer_idx on public.vehicles (customer_id);

create table public.parts (
  id              uuid primary key default gen_random_uuid(),
  code            text not null unique,
  name            text not null,
  brand           text,
  category        text,
  unit            text not null default 'pcs',
  min_stock       numeric(12,2) not null default 0,
  photo_url       text,
  compatibility   text,                          -- kecocokan kendaraan (opsional)
  ref_sell_price  numeric(14,2),                 -- harga jual acuan; harga sebenarnya per batch
  is_active       boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index parts_name_idx on public.parts (lower(name));

create table public.services (
  id              uuid primary key default gen_random_uuid(),
  name            text not null,
  category        text,
  standard_price  numeric(14,2) not null default 0,
  is_active       boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

-- Penghitung nomor dokumen per cabang, per jenis, per bulan.
create table public.doc_counters (
  branch_id  uuid not null references public.branches(id),
  doc_type   text not null,          -- EST, WO, INV, PO
  period     text not null,          -- 2026/11
  last_no    int  not null default 0,
  primary key (branch_id, doc_type, period)
);

-- ---------------------------------------------------------------------
-- 3a. STOK PER BATCH (tabel dibuat sekarang karena estimasi memilih batch)
-- ---------------------------------------------------------------------
create table public.stock_batches (
  id                uuid primary key default gen_random_uuid(),
  branch_id         uuid not null references public.branches(id),
  part_id           uuid not null references public.parts(id),
  batch_code        text,
  received_at       timestamptz not null default now(),
  qty_in            numeric(12,2) not null check (qty_in > 0),
  qty_remaining     numeric(12,2) not null check (qty_remaining >= 0),
  buy_price         numeric(14,2) not null default 0,
  sell_price        numeric(14,2) not null default 0,
  source            text not null default 'pembelian', -- pembelian / retur / penyesuaian / saldo_awal / transfer
  purchase_item_id  uuid,                              -- diisi di Minggu 2
  notes             text,
  created_by        uuid default auth.uid() references auth.users(id) on delete set null,
  created_at        timestamptz not null default now()
);
create index stock_batches_part_idx on public.stock_batches (branch_id, part_id);

create table public.stock_movements (
  id             uuid primary key default gen_random_uuid(),
  branch_id      uuid not null references public.branches(id),
  part_id        uuid not null references public.parts(id),
  batch_id       uuid references public.stock_batches(id),
  movement_type  public.stock_move_type not null,
  qty            numeric(12,2) not null,           -- positif = masuk, negatif = keluar
  ref_table      text,                             -- work_orders / purchases / ...
  ref_id         uuid,
  notes          text,
  created_by     uuid default auth.uid() references auth.users(id) on delete set null,
  created_at     timestamptz not null default now()
);
create index stock_movements_part_idx on public.stock_movements (branch_id, part_id, created_at);

-- ---------------------------------------------------------------------
-- 2b. ESTIMASI & WORK ORDER
-- ---------------------------------------------------------------------
create table public.work_orders (
  id               uuid primary key default gen_random_uuid(),
  branch_id        uuid not null default public.my_branch() references public.branches(id),
  number           text,
  vehicle_id       uuid not null references public.vehicles(id),
  customer_id      uuid not null references public.customers(id),
  insurer_id       uuid references public.customers(id),   -- jika ditanggung asuransi
  status           public.wo_status not null default 'antri',
  km_in            int,
  complaint        text,                                   -- keluhan pelanggan
  work_notes       text,                                   -- catatan pengerjaan
  -- SPK
  spk_number       text,
  spk_date         date,
  spk_issuer       public.spk_issuer,
  spk_issuer_name  text,
  spk_file_path    text,                                   -- path di storage bucket "spk"
  has_spk          boolean generated always as (coalesce(btrim(spk_number), '') <> '') stored,
  claim_number     text,
  po_number        text,
  -- waktu
  entered_at       timestamptz not null default now(),
  started_at       timestamptz,
  finished_at      timestamptz,
  picked_up_at     timestamptz,
  created_by       uuid default auth.uid() references auth.users(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (branch_id, number)
);
create index work_orders_status_idx on public.work_orders (branch_id, status);
create index work_orders_vehicle_idx on public.work_orders (vehicle_id);

create table public.estimates (
  id              uuid primary key default gen_random_uuid(),
  branch_id       uuid not null default public.my_branch() references public.branches(id),
  number          text,                       -- sama untuk semua revisi
  revision        int  not null default 0,    -- 0 = asli, 1 = Revisi 1, dst.
  previous_id     uuid references public.estimates(id),
  is_latest       boolean not null default true,
  vehicle_id      uuid not null references public.vehicles(id),
  customer_id     uuid not null references public.customers(id),
  insurer_id      uuid references public.customers(id),
  work_order_id   uuid references public.work_orders(id),
  status          public.estimate_status not null default 'draf',
  estimate_date   date not null default (now() at time zone 'Asia/Jakarta')::date,
  km              int,
  complaint       text,
  notes           text,
  subtotal        numeric(14,2) not null default 0,
  discount_total  numeric(14,2) not null default 0 check (discount_total >= 0),
  total           numeric(14,2) not null default 0,
  created_by      uuid default auth.uid() references auth.users(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (branch_id, number, revision)
);
create index estimates_vehicle_idx on public.estimates (vehicle_id);
create index estimates_wo_idx on public.estimates (work_order_id);

create table public.estimate_items (
  id                uuid primary key default gen_random_uuid(),
  estimate_id       uuid not null references public.estimates(id) on delete cascade,
  sort_order        int not null default 0,
  item_type         public.item_type not null,
  part_id           uuid references public.parts(id),
  batch_id          uuid references public.stock_batches(id),
  service_id        uuid references public.services(id),
  description       text not null,
  qty               numeric(12,2) not null default 1 check (qty > 0),
  unit              text,
  unit_price        numeric(14,2) not null default 0 check (unit_price >= 0),
  discount_percent  numeric(5,2) not null default 0 check (discount_percent between 0 and 100),
  line_total        numeric(14,2) generated always as (round(qty * unit_price * (1 - discount_percent / 100), 0)) stored
);
create index estimate_items_est_idx on public.estimate_items (estimate_id);

create table public.work_order_mechanics (
  work_order_id  uuid not null references public.work_orders(id) on delete cascade,
  mechanic_id    uuid not null references public.mechanics(id),
  primary key (work_order_id, mechanic_id)
);

create table public.work_order_items (
  id                  uuid primary key default gen_random_uuid(),
  work_order_id       uuid not null references public.work_orders(id) on delete cascade,
  sort_order          int not null default 0,
  item_type           public.item_type not null,
  part_id             uuid references public.parts(id),
  batch_id            uuid references public.stock_batches(id),
  service_id          uuid references public.services(id),
  description         text not null,
  qty                 numeric(12,2) not null default 1 check (qty > 0),
  unit                text,
  unit_price          numeric(14,2) not null default 0 check (unit_price >= 0),
  discount_percent    numeric(5,2) not null default 0 check (discount_percent between 0 and 100),
  line_total          numeric(14,2) generated always as (round(qty * unit_price * (1 - discount_percent / 100), 0)) stored,
  stock_confirmed_at  timestamptz,               -- Minggu 2: saat stok dikurangi
  stock_movement_id   uuid references public.stock_movements(id)
);
create index work_order_items_wo_idx on public.work_order_items (work_order_id);

-- ---------------------------------------------------------------------
-- 3b. TABEL MINGGU 2 (belum dipakai aplikasi, struktur sudah siap)
-- ---------------------------------------------------------------------
create table public.bank_accounts (
  id              uuid primary key default gen_random_uuid(),
  branch_id       uuid not null references public.branches(id),
  bank_name       text not null,
  account_number  text not null,
  account_name    text not null,
  is_active       boolean not null default true,
  created_at      timestamptz not null default now()
);

create table public.suppliers (
  id                 uuid primary key default gen_random_uuid(),
  name               text not null,
  contact_person     text,
  phone              text,
  address            text,
  payment_term_days  int not null default 0,     -- termin pembayaran (hari)
  notes              text,
  is_active          boolean not null default true,
  created_at         timestamptz not null default now()
);

create table public.purchases (
  id                   uuid primary key default gen_random_uuid(),
  branch_id            uuid not null references public.branches(id),
  number               text,
  supplier_id          uuid not null references public.suppliers(id),
  purchase_date        date not null default (now() at time zone 'Asia/Jakarta')::date,
  supplier_invoice_no  text,
  payment_term         public.payment_term not null default 'tunai',
  due_date             date,
  subtotal             numeric(14,2) not null default 0,
  discount             numeric(14,2) not null default 0,
  tax                  numeric(14,2) not null default 0,
  total                numeric(14,2) not null default 0,
  paid_amount          numeric(14,2) not null default 0,
  pay_status           public.pay_status not null default 'belum_bayar',
  notes                text,
  created_by           uuid default auth.uid() references auth.users(id) on delete set null,
  created_at           timestamptz not null default now(),
  unique (branch_id, number)
);

create table public.purchase_items (
  id            uuid primary key default gen_random_uuid(),
  purchase_id   uuid not null references public.purchases(id) on delete cascade,
  part_id       uuid not null references public.parts(id),
  qty           numeric(12,2) not null check (qty > 0),
  qty_received  numeric(12,2) not null default 0,
  buy_price     numeric(14,2) not null default 0,
  sell_price    numeric(14,2) not null default 0,   -- harga jual untuk batch baru
  line_total    numeric(14,2) generated always as (round(qty * buy_price, 0)) stored
);
alter table public.stock_batches
  add constraint stock_batches_purchase_item_fk foreign key (purchase_item_id) references public.purchase_items(id);

create table public.purchase_payments (
  id               uuid primary key default gen_random_uuid(),
  purchase_id      uuid not null references public.purchases(id),
  paid_at          date not null default (now() at time zone 'Asia/Jakarta')::date,
  amount           numeric(14,2) not null check (amount > 0),
  method           public.payment_method not null,
  bank_account_id  uuid references public.bank_accounts(id),
  notes            text,
  created_by       uuid default auth.uid() references auth.users(id) on delete set null,
  created_at       timestamptz not null default now()
);

-- Daftar kolom tambahan invoice (No. PO, No. SPK, No. Polisi, No. Klaim, kolom bebas).
create table public.invoice_field_defs (
  id            uuid primary key default gen_random_uuid(),
  branch_id     uuid not null references public.branches(id),
  field_key     text not null,
  label         text not null,
  show_default  boolean not null default true,
  sort_order    int not null default 0,
  unique (branch_id, field_key)
);

create table public.invoices (
  id                 uuid primary key default gen_random_uuid(),
  branch_id          uuid not null references public.branches(id),
  number             text,                        -- INV/CAB1/2026/11/0001
  work_order_id      uuid references public.work_orders(id),
  customer_id        uuid not null references public.customers(id),
  bill_to_id         uuid references public.customers(id),   -- mis. asuransi yang ditagih
  invoice_date       date not null default (now() at time zone 'Asia/Jakarta')::date,
  payment_term       public.payment_term not null default 'tunai',
  due_date           date,
  subtotal_parts     numeric(14,2) not null default 0,
  subtotal_services  numeric(14,2) not null default 0,
  discount           numeric(14,2) not null default 0,
  use_ppn            boolean not null default false,  -- harga di sistem belum termasuk PPN
  ppn_rate           numeric(5,2) not null default 0,
  ppn_amount         numeric(14,2) not null default 0,
  total              numeric(14,2) not null default 0,
  paid_amount        numeric(14,2) not null default 0,
  pay_status         public.pay_status not null default 'belum_bayar',
  status             public.invoice_status not null default 'terbit',
  cancel_reason      text,
  cancelled_at       timestamptz,
  cancelled_by       uuid references auth.users(id),
  extra_fields       jsonb not null default '{}'::jsonb,  -- {"no_po": "...", "no_spk": "...", ...}
  notes              text,
  created_by         uuid default auth.uid() references auth.users(id) on delete set null,
  created_at         timestamptz not null default now(),
  unique (branch_id, number)
);

create table public.invoice_items (
  id                uuid primary key default gen_random_uuid(),
  invoice_id        uuid not null references public.invoices(id) on delete cascade,
  sort_order        int not null default 0,
  item_type         public.item_type not null,
  part_id           uuid references public.parts(id),
  batch_id          uuid references public.stock_batches(id),
  service_id        uuid references public.services(id),
  description       text not null,
  qty               numeric(12,2) not null default 1 check (qty > 0),
  unit              text,
  unit_price        numeric(14,2) not null default 0,
  discount_percent  numeric(5,2) not null default 0,
  buy_price         numeric(14,2),                 -- dari batch, untuk hitung laba
  line_total        numeric(14,2) generated always as (round(qty * unit_price * (1 - discount_percent / 100), 0)) stored
);

create table public.invoice_payments (
  id               uuid primary key default gen_random_uuid(),
  invoice_id       uuid not null references public.invoices(id),
  paid_at          date not null default (now() at time zone 'Asia/Jakarta')::date,
  amount           numeric(14,2) not null check (amount > 0),
  method           public.payment_method not null,
  bank_account_id  uuid references public.bank_accounts(id),
  reference        text,
  notes            text,
  created_by       uuid default auth.uid() references auth.users(id) on delete set null,
  created_at       timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 4. FUNGSI & TRIGGER
-- ---------------------------------------------------------------------

-- 4.1 updated_at otomatis
create or replace function public.tg_set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

create trigger customers_updated   before update on public.customers   for each row execute function public.tg_set_updated_at();
create trigger vehicles_updated    before update on public.vehicles    for each row execute function public.tg_set_updated_at();
create trigger parts_updated       before update on public.parts       for each row execute function public.tg_set_updated_at();
create trigger services_updated    before update on public.services    for each row execute function public.tg_set_updated_at();
create trigger estimates_updated   before update on public.estimates   for each row execute function public.tg_set_updated_at();
create trigger work_orders_updated before update on public.work_orders for each row execute function public.tg_set_updated_at();

-- 4.2 Penomoran dokumen: JENIS/KODECABANG/TAHUN/BULAN/0001, mis. EST/CAB1/2026/11/0001
create or replace function public.next_doc_number(p_branch uuid, p_type text) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_period text := to_char(now() at time zone 'Asia/Jakarta', 'YYYY/MM');
  v_no     int;
  v_code   text;
begin
  select code into v_code from public.branches where id = p_branch;
  if v_code is null then
    raise exception 'Cabang tidak ditemukan';
  end if;
  insert into public.doc_counters (branch_id, doc_type, period, last_no)
  values (p_branch, p_type, v_period, 1)
  on conflict (branch_id, doc_type, period)
  do update set last_no = public.doc_counters.last_no + 1
  returning last_no into v_no;
  return p_type || '/' || v_code || '/' || v_period || '/' || lpad(v_no::text, 4, '0');
end $$;
revoke execute on function public.next_doc_number(uuid, text) from public, anon, authenticated;

create or replace function public.tg_assign_number() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.number is null or btrim(new.number) = '' then
    new.number := public.next_doc_number(new.branch_id, tg_argv[0]);
  end if;
  return new;
end $$;

create trigger estimates_number   before insert on public.estimates   for each row execute function public.tg_assign_number('EST');
create trigger work_orders_number before insert on public.work_orders for each row execute function public.tg_assign_number('WO');
create trigger purchases_number   before insert on public.purchases   for each row execute function public.tg_assign_number('PO');
create trigger invoices_number    before insert on public.invoices    for each row execute function public.tg_assign_number('INV');

-- 4.3 Total estimasi dihitung otomatis dari baris
create or replace function public.tg_estimate_total() returns trigger
language plpgsql as $$
begin
  new.total := greatest(new.subtotal - new.discount_total, 0);
  return new;
end $$;
create trigger estimates_total before insert or update on public.estimates
  for each row execute function public.tg_estimate_total();

create or replace function public.tg_estimate_items_changed() returns trigger
language plpgsql as $$
declare v_id uuid := coalesce(new.estimate_id, old.estimate_id);
begin
  update public.estimates
     set subtotal = coalesce((select sum(line_total) from public.estimate_items where estimate_id = v_id), 0)
   where id = v_id;
  return null;
end $$;
create trigger estimate_items_total after insert or update or delete on public.estimate_items
  for each row execute function public.tg_estimate_items_changed();

-- 4.4 Baris estimasi hanya boleh diubah saat status Draf dan versi terbaru.
--     Untuk mengubah estimasi yang sudah dikirim/disetujui, buat revisi.
create or replace function public.tg_estimate_items_lock() returns trigger
language plpgsql as $$
declare v_status public.estimate_status; v_latest boolean;
begin
  select status, is_latest into v_status, v_latest
    from public.estimates where id = coalesce(new.estimate_id, old.estimate_id);
  if v_status is null then
    return coalesce(new, old);           -- estimasi sedang dihapus (cascade)
  end if;
  if v_status <> 'draf' or not v_latest then
    raise exception 'Estimasi ini sudah tidak berstatus Draf. Buat revisi untuk mengubahnya.';
  end if;
  return coalesce(new, old);
end $$;
create trigger estimate_items_lock before insert or update or delete on public.estimate_items
  for each row execute function public.tg_estimate_items_lock();

-- 4.5 Aturan SPK & waktu status work order
create or replace function public.tg_work_order_status() returns trigger
language plpgsql as $$
declare v_has_spk boolean := coalesce(btrim(new.spk_number), '') <> '';
begin
  if new.status in ('dikerjakan','menunggu_sparepart','selesai','diambil') and not v_has_spk then
    raise exception 'Kendaraan belum SPK. Isi No. SPK dulu sebelum mulai dikerjakan.';
  end if;
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    if new.status = 'dikerjakan' and new.started_at is null then new.started_at := now(); end if;
    if new.status = 'selesai'    then new.finished_at  := coalesce(new.finished_at, now()); end if;
    if new.status = 'diambil'    then
      new.finished_at  := coalesce(new.finished_at, now());
      new.picked_up_at := coalesce(new.picked_up_at, now());
    end if;
  end if;
  return new;
end $$;
create trigger work_orders_status before insert or update on public.work_orders
  for each row execute function public.tg_work_order_status();

-- 4.6 Simpan kilometer terakhir kendaraan
create or replace function public.tg_update_vehicle_km() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.km_in is not null then
    update public.vehicles set last_km = new.km_in
     where id = new.vehicle_id and (last_km is null or last_km < new.km_in);
  end if;
  return new;
end $$;
create trigger work_orders_km after insert or update of km_in on public.work_orders
  for each row execute function public.tg_update_vehicle_km();

-- 4.7 Profil otomatis saat pengguna baru dibuat.
--     Pengguna PERTAMA otomatis menjadi Pemilik. Pengguna berikutnya belum punya
--     peran sampai Pemilik mengaturnya di menu Pengaturan > Pengguna.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_first boolean;
begin
  perform pg_advisory_xact_lock(hashtext('bengkel_first_owner'));
  select not exists (select 1 from public.profiles where role = 'pemilik') into v_first;
  insert into public.profiles (id, full_name, email, role, branch_id)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data->>'full_name', ''), split_part(new.email, '@', 1)),
    new.email,
    case when v_first then 'pemilik'::public.app_role else null end,
    case when v_first then (select id from public.branches order by created_at limit 1) else null end
  );
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- 4.8 Estimasi: buat revisi baru (salin header + baris), versi lama tetap tersimpan.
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
                                insurer_id, work_order_id, status, km, complaint, notes, discount_total)
  values (v_old.branch_id, v_old.number, v_old.revision + 1, v_old.id, true, v_old.vehicle_id, v_old.customer_id,
          v_old.insurer_id, v_old.work_order_id, 'draf', v_old.km, v_old.complaint, v_old.notes, v_old.discount_total)
  returning id into v_new;

  insert into public.estimate_items (estimate_id, sort_order, item_type, part_id, batch_id, service_id,
                                     description, qty, unit, unit_price, discount_percent)
  select v_new, sort_order, item_type, part_id, batch_id, service_id, description, qty, unit, unit_price, discount_percent
    from public.estimate_items where estimate_id = v_old.id;

  return v_new;
end $$;

-- 4.9 Estimasi disetujui -> work order (buat baru, atau perbarui work order yang sudah ada di antrian).
create or replace function public.apply_estimate_to_work_order(p_estimate_id uuid) returns uuid
language plpgsql set search_path = public as $$
declare v_est public.estimates; v_wo uuid;
begin
  if not public.has_role('pemilik','kepala_bengkel') then
    raise exception 'Hanya Pemilik atau Kepala Bengkel yang bisa membuat work order';
  end if;
  select * into v_est from public.estimates where id = p_estimate_id;
  if not found then raise exception 'Estimasi tidak ditemukan'; end if;
  if v_est.status <> 'disetujui' then raise exception 'Estimasi harus berstatus Disetujui'; end if;
  if not v_est.is_latest then raise exception 'Gunakan versi estimasi terbaru'; end if;

  v_wo := v_est.work_order_id;
  if v_wo is null then
    insert into public.work_orders (branch_id, vehicle_id, customer_id, insurer_id, km_in, complaint)
    values (v_est.branch_id, v_est.vehicle_id, v_est.customer_id, v_est.insurer_id, v_est.km, v_est.complaint)
    returning id into v_wo;
    update public.estimates set work_order_id = v_wo where number = v_est.number and branch_id = v_est.branch_id;
  else
    if exists (select 1 from public.work_order_items where work_order_id = v_wo and stock_confirmed_at is not null) then
      raise exception 'Sebagian sparepart sudah keluar dari stok, baris work order tidak bisa diganti otomatis';
    end if;
    delete from public.work_order_items where work_order_id = v_wo;
  end if;

  insert into public.work_order_items (work_order_id, sort_order, item_type, part_id, batch_id, service_id,
                                       description, qty, unit, unit_price, discount_percent)
  select v_wo, sort_order, item_type, part_id, batch_id, service_id, description, qty, unit, unit_price, discount_percent
    from public.estimate_items where estimate_id = v_est.id;

  return v_wo;
end $$;

-- 4.10 Input / ubah SPK. Admin boleh mengisi SPK walau tidak boleh mengubah work order lain.
create or replace function public.set_spk(
  p_work_order_id uuid, p_spk_number text, p_spk_date date,
  p_issuer public.spk_issuer, p_issuer_name text, p_file_path text default null,
  p_claim_number text default null
) returns void
language plpgsql security definer set search_path = public as $$
declare v_branch uuid; v_status public.wo_status;
begin
  if not public.has_role('pemilik','kepala_bengkel','admin') then
    raise exception 'Anda tidak punya akses untuk mengisi SPK';
  end if;
  select branch_id, status into v_branch, v_status from public.work_orders where id = p_work_order_id;
  if v_branch is null or not public.can_access_branch(v_branch) then
    raise exception 'Work order tidak ditemukan';
  end if;
  if coalesce(btrim(p_spk_number), '') = '' and v_status <> 'antri' and v_status <> 'batal' then
    raise exception 'No. SPK tidak bisa dikosongkan karena kendaraan sudah dikerjakan';
  end if;
  update public.work_orders
     set spk_number      = nullif(btrim(p_spk_number), ''),
         spk_date        = p_spk_date,
         spk_issuer      = p_issuer,
         spk_issuer_name = nullif(btrim(p_issuer_name), ''),
         spk_file_path   = coalesce(p_file_path, spk_file_path),
         claim_number    = coalesce(nullif(btrim(p_claim_number), ''), claim_number)
   where id = p_work_order_id;
end $$;

-- 4.11 Stok untuk katalog & estimasi. Admin boleh melihat sisa stok & harga jual,
--      tetapi TIDAK melihat harga beli (tabel stock_batches tertutup untuk Admin).
create or replace function public.get_part_stock(p_branch uuid default null)
returns table (part_id uuid, qty numeric)
language plpgsql stable security definer set search_path = public as $$
declare v_branch uuid := coalesce(p_branch, public.my_branch());
begin
  if not public.can_access_branch(v_branch) then return; end if;
  return query
    select b.part_id, sum(b.qty_remaining)::numeric
      from public.stock_batches b
     where b.branch_id = v_branch
     group by b.part_id;
end $$;

create or replace function public.get_part_batches(p_part_id uuid, p_branch uuid default null)
returns table (batch_id uuid, batch_code text, received_at timestamptz, qty_remaining numeric, sell_price numeric)
language plpgsql stable security definer set search_path = public as $$
declare v_branch uuid := coalesce(p_branch, public.my_branch());
begin
  if not public.can_access_branch(v_branch) then return; end if;
  return query
    select b.id, b.batch_code, b.received_at, b.qty_remaining, b.sell_price
      from public.stock_batches b
     where b.branch_id = v_branch and b.part_id = p_part_id and b.qty_remaining > 0
     order by b.received_at;
end $$;


-- 4.12 Simpan semua baris estimasi sekaligus (hapus lama + isi baru dalam satu transaksi).
create or replace function public.save_estimate_items(p_estimate_id uuid, p_items jsonb) returns void
language plpgsql set search_path = public as $$
begin
  delete from public.estimate_items where estimate_id = p_estimate_id;
  insert into public.estimate_items (estimate_id, sort_order, item_type, part_id, batch_id, service_id,
                                     description, qty, unit, unit_price, discount_percent)
  select p_estimate_id,
         (x.ord - 1)::int,
         (x.item->>'item_type')::public.item_type,
         nullif(x.item->>'part_id', '')::uuid,
         nullif(x.item->>'batch_id', '')::uuid,
         nullif(x.item->>'service_id', '')::uuid,
         coalesce(nullif(btrim(x.item->>'description'), ''), '-'),
         coalesce(nullif(x.item->>'qty', '')::numeric, 1),
         nullif(x.item->>'unit', ''),
         coalesce(nullif(x.item->>'unit_price', '')::numeric, 0),
         coalesce(nullif(x.item->>'discount_percent', '')::numeric, 0)
    from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) with ordinality as x(item, ord);
end $$;

-- ---------------------------------------------------------------------
-- 5. ROW LEVEL SECURITY
--    Keterangan peran: pemilik, kepala_bengkel, admin, finance, gudang
-- ---------------------------------------------------------------------
alter table public.branches             enable row level security;
alter table public.profiles             enable row level security;
alter table public.mechanics            enable row level security;
alter table public.customers            enable row level security;
alter table public.vehicles             enable row level security;
alter table public.parts                enable row level security;
alter table public.services             enable row level security;
alter table public.doc_counters         enable row level security;  -- tanpa policy = tertutup
alter table public.stock_batches        enable row level security;
alter table public.stock_movements      enable row level security;
alter table public.estimates            enable row level security;
alter table public.estimate_items       enable row level security;
alter table public.work_orders          enable row level security;
alter table public.work_order_mechanics enable row level security;
alter table public.work_order_items     enable row level security;
alter table public.bank_accounts        enable row level security;
alter table public.suppliers            enable row level security;
alter table public.purchases            enable row level security;
alter table public.purchase_items       enable row level security;
alter table public.purchase_payments    enable row level security;
alter table public.invoice_field_defs   enable row level security;
alter table public.invoices             enable row level security;
alter table public.invoice_items        enable row level security;
alter table public.invoice_payments     enable row level security;

-- Cabang
create policy branches_select on public.branches for select to authenticated using (public.my_role() is not null);
create policy branches_write  on public.branches for all    to authenticated
  using (public.has_role('pemilik')) with check (public.has_role('pemilik'));

-- Profil pengguna: semua staf boleh melihat nama; hanya Pemilik yang mengatur peran.
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.my_role() is not null);
create policy profiles_update on public.profiles for update to authenticated
  using (public.has_role('pemilik')) with check (public.has_role('pemilik'));

-- Mekanik
create policy mechanics_select on public.mechanics for select to authenticated using (public.can_access_branch(branch_id));
create policy mechanics_write  on public.mechanics for all to authenticated
  using (public.has_role('pemilik','kepala_bengkel') and public.can_access_branch(branch_id))
  with check (public.has_role('pemilik','kepala_bengkel') and public.can_access_branch(branch_id));

-- Pelanggan: Gudang tidak boleh melihat. Finance hanya lihat.
create policy customers_select on public.customers for select to authenticated
  using (public.has_role('pemilik','kepala_bengkel','admin','finance'));
create policy customers_insert on public.customers for insert to authenticated
  with check (public.has_role('pemilik','kepala_bengkel','admin'));
create policy customers_update on public.customers for update to authenticated
  using (public.has_role('pemilik','kepala_bengkel','admin')) with check (public.has_role('pemilik','kepala_bengkel','admin'));
create policy customers_delete on public.customers for delete to authenticated using (public.has_role('pemilik'));

-- Kendaraan: semua staf boleh melihat (Gudang perlu no. polisi di work order), ubah oleh Pemilik/KB/Admin.
create policy vehicles_select on public.vehicles for select to authenticated using (public.my_role() is not null);
create policy vehicles_insert on public.vehicles for insert to authenticated
  with check (public.has_role('pemilik','kepala_bengkel','admin'));
create policy vehicles_update on public.vehicles for update to authenticated
  using (public.has_role('pemilik','kepala_bengkel','admin')) with check (public.has_role('pemilik','kepala_bengkel','admin'));
create policy vehicles_delete on public.vehicles for delete to authenticated using (public.has_role('pemilik'));

-- Katalog sparepart: semua lihat, ubah oleh Pemilik & Gudang.
create policy parts_select on public.parts for select to authenticated using (public.my_role() is not null);
create policy parts_write  on public.parts for all to authenticated
  using (public.has_role('pemilik','gudang')) with check (public.has_role('pemilik','gudang'));

-- Daftar jasa: Gudang tidak melihat. Ubah oleh Pemilik & Finance.
create policy services_select on public.services for select to authenticated
  using (public.has_role('pemilik','kepala_bengkel','admin','finance'));
create policy services_write  on public.services for all to authenticated
  using (public.has_role('pemilik','finance')) with check (public.has_role('pemilik','finance'));

-- Stok (batch & mutasi): Admin tidak boleh (lihat sisa stok lewat fungsi get_part_stock).
create policy stock_batches_select on public.stock_batches for select to authenticated
  using (public.has_role('pemilik','kepala_bengkel','finance','gudang') and public.can_access_branch(branch_id));
create policy stock_batches_write on public.stock_batches for all to authenticated
  using (public.has_role('pemilik','gudang') and public.can_access_branch(branch_id))
  with check (public.has_role('pemilik','gudang') and public.can_access_branch(branch_id));
create policy stock_movements_select on public.stock_movements for select to authenticated
  using (public.has_role('pemilik','kepala_bengkel','finance','gudang') and public.can_access_branch(branch_id));
create policy stock_movements_insert on public.stock_movements for insert to authenticated
  with check (public.has_role('pemilik','gudang') and public.can_access_branch(branch_id));

-- Estimasi: semua lihat (cabang sendiri). Tambah/ubah oleh Pemilik, KB, Admin.
create policy estimates_select on public.estimates for select to authenticated using (public.can_access_branch(branch_id));
create policy estimates_insert on public.estimates for insert to authenticated
  with check (public.has_role('pemilik','kepala_bengkel','admin') and public.can_access_branch(branch_id));
create policy estimates_update on public.estimates for update to authenticated
  using (public.has_role('pemilik','kepala_bengkel','admin') and public.can_access_branch(branch_id))
  with check (public.has_role('pemilik','kepala_bengkel','admin') and public.can_access_branch(branch_id));
create policy estimates_delete on public.estimates for delete to authenticated
  using (public.has_role('pemilik','kepala_bengkel','admin') and public.can_access_branch(branch_id)
         and status = 'draf' and revision = 0 and work_order_id is null);

create policy estimate_items_select on public.estimate_items for select to authenticated
  using (exists (select 1 from public.estimates e where e.id = estimate_id and public.can_access_branch(e.branch_id)));
create policy estimate_items_write on public.estimate_items for all to authenticated
  using (public.has_role('pemilik','kepala_bengkel','admin')
         and exists (select 1 from public.estimates e where e.id = estimate_id and public.can_access_branch(e.branch_id)))
  with check (public.has_role('pemilik','kepala_bengkel','admin')
         and exists (select 1 from public.estimates e where e.id = estimate_id and public.can_access_branch(e.branch_id)));

-- Work order: semua lihat. Tambah/ubah oleh Pemilik & KB. (Admin mengisi SPK lewat fungsi set_spk.)
create policy work_orders_select on public.work_orders for select to authenticated using (public.can_access_branch(branch_id));
create policy work_orders_insert on public.work_orders for insert to authenticated
  with check (public.has_role('pemilik','kepala_bengkel') and public.can_access_branch(branch_id));
create policy work_orders_update on public.work_orders for update to authenticated
  using (public.has_role('pemilik','kepala_bengkel') and public.can_access_branch(branch_id))
  with check (public.has_role('pemilik','kepala_bengkel') and public.can_access_branch(branch_id));
create policy work_orders_delete on public.work_orders for delete to authenticated using (public.has_role('pemilik'));

create policy wo_mechanics_select on public.work_order_mechanics for select to authenticated
  using (exists (select 1 from public.work_orders w where w.id = work_order_id and public.can_access_branch(w.branch_id)));
create policy wo_mechanics_write on public.work_order_mechanics for all to authenticated
  using (public.has_role('pemilik','kepala_bengkel')
         and exists (select 1 from public.work_orders w where w.id = work_order_id and public.can_access_branch(w.branch_id)))
  with check (public.has_role('pemilik','kepala_bengkel')
         and exists (select 1 from public.work_orders w where w.id = work_order_id and public.can_access_branch(w.branch_id)));

create policy wo_items_select on public.work_order_items for select to authenticated
  using (exists (select 1 from public.work_orders w where w.id = work_order_id and public.can_access_branch(w.branch_id)));
create policy wo_items_write on public.work_order_items for all to authenticated
  using (public.has_role('pemilik','kepala_bengkel')
         and exists (select 1 from public.work_orders w where w.id = work_order_id and public.can_access_branch(w.branch_id)))
  with check (public.has_role('pemilik','kepala_bengkel')
         and exists (select 1 from public.work_orders w where w.id = work_order_id and public.can_access_branch(w.branch_id)));

-- Rekening bank
create policy bank_accounts_select on public.bank_accounts for select to authenticated using (public.can_access_branch(branch_id));
create policy bank_accounts_write  on public.bank_accounts for all to authenticated
  using (public.has_role('pemilik')) with check (public.has_role('pemilik'));

-- Supplier & pembelian: Pemilik, Finance, Gudang ubah; KB lihat.
create policy suppliers_select on public.suppliers for select to authenticated
  using (public.has_role('pemilik','kepala_bengkel','finance','gudang'));
create policy suppliers_write  on public.suppliers for all to authenticated
  using (public.has_role('pemilik','finance','gudang')) with check (public.has_role('pemilik','finance','gudang'));

create policy purchases_select on public.purchases for select to authenticated
  using (public.has_role('pemilik','kepala_bengkel','finance','gudang') and public.can_access_branch(branch_id));
create policy purchases_write  on public.purchases for all to authenticated
  using (public.has_role('pemilik','finance','gudang') and public.can_access_branch(branch_id))
  with check (public.has_role('pemilik','finance','gudang') and public.can_access_branch(branch_id));

create policy purchase_items_select on public.purchase_items for select to authenticated
  using (exists (select 1 from public.purchases p where p.id = purchase_id
                 and public.has_role('pemilik','kepala_bengkel','finance','gudang') and public.can_access_branch(p.branch_id)));
create policy purchase_items_write on public.purchase_items for all to authenticated
  using (exists (select 1 from public.purchases p where p.id = purchase_id
                 and public.has_role('pemilik','finance','gudang') and public.can_access_branch(p.branch_id)))
  with check (exists (select 1 from public.purchases p where p.id = purchase_id
                 and public.has_role('pemilik','finance','gudang') and public.can_access_branch(p.branch_id)));

create policy purchase_payments_select on public.purchase_payments for select to authenticated
  using (exists (select 1 from public.purchases p where p.id = purchase_id
                 and public.has_role('pemilik','kepala_bengkel','finance') and public.can_access_branch(p.branch_id)));
create policy purchase_payments_insert on public.purchase_payments for insert to authenticated
  with check (exists (select 1 from public.purchases p where p.id = purchase_id
                 and public.has_role('pemilik','finance') and public.can_access_branch(p.branch_id)));

-- Invoice: dibuat Pemilik, KB, Finance. Admin hanya lihat. Gudang tidak. Tidak ada hapus (hanya batal).
create policy invoice_field_defs_select on public.invoice_field_defs for select to authenticated using (public.can_access_branch(branch_id));
create policy invoice_field_defs_write  on public.invoice_field_defs for all to authenticated
  using (public.has_role('pemilik')) with check (public.has_role('pemilik'));

create policy invoices_select on public.invoices for select to authenticated
  using (public.has_role('pemilik','kepala_bengkel','admin','finance') and public.can_access_branch(branch_id));
create policy invoices_insert on public.invoices for insert to authenticated
  with check (public.has_role('pemilik','kepala_bengkel','finance') and public.can_access_branch(branch_id));
create policy invoices_update on public.invoices for update to authenticated
  using (public.has_role('pemilik','kepala_bengkel','finance') and public.can_access_branch(branch_id))
  with check (public.has_role('pemilik','kepala_bengkel','finance') and public.can_access_branch(branch_id));

create policy invoice_items_select on public.invoice_items for select to authenticated
  using (exists (select 1 from public.invoices i where i.id = invoice_id
                 and public.has_role('pemilik','kepala_bengkel','admin','finance') and public.can_access_branch(i.branch_id)));
create policy invoice_items_write on public.invoice_items for all to authenticated
  using (exists (select 1 from public.invoices i where i.id = invoice_id and i.status = 'terbit'
                 and public.has_role('pemilik','kepala_bengkel','finance') and public.can_access_branch(i.branch_id)))
  with check (exists (select 1 from public.invoices i where i.id = invoice_id and i.status = 'terbit'
                 and public.has_role('pemilik','kepala_bengkel','finance') and public.can_access_branch(i.branch_id)));

create policy invoice_payments_select on public.invoice_payments for select to authenticated
  using (exists (select 1 from public.invoices i where i.id = invoice_id
                 and public.has_role('pemilik','kepala_bengkel','finance') and public.can_access_branch(i.branch_id)));
create policy invoice_payments_insert on public.invoice_payments for insert to authenticated
  with check (exists (select 1 from public.invoices i where i.id = invoice_id
                 and public.has_role('pemilik','finance') and public.can_access_branch(i.branch_id)));

-- ---------------------------------------------------------------------
-- 6. STORAGE: file SPK (privat) dan foto sparepart (publik)
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('spk', 'spk', false), ('part-photos', 'part-photos', true)
on conflict (id) do nothing;

create policy spk_files_select on storage.objects for select to authenticated
  using (bucket_id = 'spk' and public.has_role('pemilik','kepala_bengkel','admin','finance'));
create policy spk_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'spk' and public.has_role('pemilik','kepala_bengkel','admin'));

create policy part_photos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'part-photos' and public.has_role('pemilik','gudang'));
create policy part_photos_update on storage.objects for update to authenticated
  using (bucket_id = 'part-photos' and public.has_role('pemilik','gudang'));
create policy part_photos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'part-photos' and public.has_role('pemilik','gudang'));

-- ---------------------------------------------------------------------
-- 7. DATA AWAL
-- ---------------------------------------------------------------------
insert into public.branches (code, name) values ('CAB1', 'Cabang Utama');

insert into public.invoice_field_defs (branch_id, field_key, label, sort_order)
select id, k, l, s from public.branches,
  (values ('no_po','No. PO',1), ('no_spk','No. SPK',2), ('no_polisi','No. Polisi',3), ('no_klaim','No. Klaim',4)) as f(k,l,s)
where code = 'CAB1';
