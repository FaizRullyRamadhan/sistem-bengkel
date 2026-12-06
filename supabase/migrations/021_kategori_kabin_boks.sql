-- =====================================================================
-- 021 — Kategori perbaikan Kabin & Boks
--
--  - Katalog sparepart dan daftar jasa dibedakan menjadi Kabin atau Boks.
--    Data yang sudah ada otomatis menjadi Kabin (bisa diubah per item).
--  - Setiap baris estimasi punya kategori Kabin / Boks, sehingga cetakan
--    estimasi terbagi menjadi:
--      I.   Penggantian part kabin
--      II.  Penggantian part boks
--      III. Jasa perbaikan kabin
--      IV.  Jasa perbaikan boks
--  - Baris estimasi lama otomatis menjadi Kabin.
--  - Revisi estimasi ikut menyalin kategori tiap baris.
--
-- Jalankan SEKALI di Supabase SQL Editor setelah 020.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Kolom kategori (kabin / boks)
-- ---------------------------------------------------------------------
alter table public.parts          add column if not exists section text not null default 'kabin';
alter table public.services       add column if not exists section text not null default 'kabin';
alter table public.estimate_items add column if not exists section text not null default 'kabin';

do $$ begin
  alter table public.parts add constraint parts_section_chk check (section in ('kabin', 'boks'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.services add constraint services_section_chk check (section in ('kabin', 'boks'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.estimate_items add constraint estimate_items_section_chk check (section in ('kabin', 'boks'));
exception when duplicate_object then null; end $$;

create index if not exists parts_section_idx    on public.parts (section);
create index if not exists services_section_idx on public.services (section);

-- ---------------------------------------------------------------------
-- 2. Simpan baris estimasi (sekarang dengan kategori)
-- ---------------------------------------------------------------------
create or replace function public.save_estimate_items(p_estimate_id uuid, p_items jsonb) returns void
language plpgsql set search_path = public as $$
begin
  delete from public.estimate_items where estimate_id = p_estimate_id;
  insert into public.estimate_items (estimate_id, sort_order, item_type, part_id, batch_id, service_id,
                                     description, qty, unit, unit_price, discount_percent, section)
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
         coalesce(nullif(x.item->>'discount_percent', '')::numeric, 0),
         case when x.item->>'section' = 'boks' then 'boks' else 'kabin' end
    from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) with ordinality as x(item, ord);
end $$;

-- ---------------------------------------------------------------------
-- 3. Revisi estimasi: salin kategori tiap baris
--    (kop surat tetap diisi trigger estimates_letterhead dari 019)
-- ---------------------------------------------------------------------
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
                                insurer_id, insured_name, work_order_id, is_additional, parent_work_order_id, status, km,
                                complaint, notes, discount_total)
  values (v_old.branch_id, v_old.number, v_old.revision + 1, v_old.id, true, v_old.vehicle_id, v_old.customer_id,
          v_old.insurer_id, v_old.insured_name, v_old.work_order_id, v_old.is_additional, v_old.parent_work_order_id, 'draf', v_old.km,
          v_old.complaint, v_old.notes, v_old.discount_total)
  returning id into v_new;

  insert into public.estimate_items (estimate_id, sort_order, item_type, part_id, batch_id, service_id,
                                     description, qty, unit, unit_price, discount_percent, section)
  select v_new, sort_order, item_type, part_id, batch_id, service_id, description, qty, unit, unit_price, discount_percent, section
    from public.estimate_items where estimate_id = v_old.id;

  return v_new;
end $$;
