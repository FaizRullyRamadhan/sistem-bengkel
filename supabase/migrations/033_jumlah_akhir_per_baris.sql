-- =====================================================================
-- 033 — Jumlah akhir per baris (harga akhir hasil nego)
--
--  Saat nego sebelum SPK terbit, Jumlah tiap baris estimasi bisa diisi
--  langsung dengan harga akhir. Harga dan Disc % TIDAK ikut berubah:
--  Jumlah akhir disimpan di kolom tersendiri (final_total) dan dipakai
--  sebagai Jumlah baris (line_total). Kosong = dihitung seperti biasa
--  (qty x harga - diskon).
--
--  Jumlah akhir ikut tersalin ke revisi berikutnya, ke work order, dan
--  ke invoice, jadi subtotal, total, omzet, dan laporan memakai angka nego.
--
-- Jalankan SEKALI di Supabase SQL Editor setelah 032 (aman diulang).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Kolom final_total + line_total memakai final_total bila diisi
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['estimate_items', 'work_order_items', 'invoice_items'] loop
    if exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = t and column_name = 'final_total') then
      continue;  -- sudah dijalankan sebelumnya
    end if;
    execute format('alter table public.%I add column final_total numeric(14,2) check (final_total >= 0)', t);
    execute format('alter table public.%I drop column line_total', t);
    execute format('alter table public.%I add column line_total numeric(14,2) generated always as '
                   '(coalesce(final_total, round(qty * unit_price * (1 - discount_percent / 100), 0))) stored', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 2. Simpan baris estimasi (dengan Jumlah akhir)
-- ---------------------------------------------------------------------
create or replace function public.save_estimate_items(p_estimate_id uuid, p_items jsonb) returns void
language plpgsql set search_path = public as $$
begin
  delete from public.estimate_items where estimate_id = p_estimate_id;
  insert into public.estimate_items (estimate_id, sort_order, item_type, part_id, batch_id, service_id,
                                     description, part_no, qty, unit, unit_price, discount_percent, section, final_total)
  select p_estimate_id,
         (x.ord - 1)::int,
         (x.item->>'item_type')::public.item_type,
         nullif(x.item->>'part_id', '')::uuid,
         nullif(x.item->>'batch_id', '')::uuid,
         nullif(x.item->>'service_id', '')::uuid,
         coalesce(nullif(btrim(x.item->>'description'), ''), '-'),
         nullif(upper(btrim(x.item->>'part_no')), ''),
         coalesce(nullif(x.item->>'qty', '')::numeric, 1),
         nullif(x.item->>'unit', ''),
         coalesce(nullif(x.item->>'unit_price', '')::numeric, 0),
         coalesce(nullif(x.item->>'discount_percent', '')::numeric, 0),
         case when x.item->>'section' = 'boks' then 'boks' else 'kabin' end,
         round(nullif(x.item->>'final_total', '')::numeric, 0)
    from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) with ordinality as x(item, ord);
end $$;

-- ---------------------------------------------------------------------
-- 3. Revisi estimasi: salin Jumlah akhir tiap baris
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
                                     description, part_no, qty, unit, unit_price, discount_percent, section, final_total)
  select v_new, sort_order, item_type, part_id, batch_id, service_id, description, part_no, qty, unit, unit_price, discount_percent, section, final_total
    from public.estimate_items where estimate_id = v_old.id;

  return v_new;
end $$;

-- ---------------------------------------------------------------------
-- 4. Estimasi -> work order, dan work order -> invoice: salin Jumlah akhir.
--    Fungsi yang sedang terpasang diambil apa adanya, lalu hanya daftar
--    kolom salinan baris yang ditambah final_total.
-- ---------------------------------------------------------------------
do $$
declare
  fn record;
  d text;
  n text;
begin
  for fn in
    select * from (values
      ('public.apply_estimate_to_work_order(uuid)',
       'unit_price, discount_percent, source_estimate_number)', 'unit_price, discount_percent, final_total, source_estimate_number)',
       'discount_percent, v_est.number', 'discount_percent, final_total, v_est.number'),
      ('public.issue_invoice(uuid)',
       'unit_price, discount_percent, work_order_id)', 'unit_price, discount_percent, final_total, work_order_id)',
       'i.unit_price, i.discount_percent, i.work_order_id', 'i.unit_price, i.discount_percent, i.final_total, i.work_order_id')
    ) as v(sig, a_old, a_new, b_old, b_new)
  loop
    d := pg_get_functiondef(fn.sig::regprocedure);
    if position('final_total' in d) > 0 then continue; end if;  -- sudah dijalankan sebelumnya
    if position(fn.a_old in d) = 0 or position(fn.b_old in d) = 0 then
      raise exception 'Fungsi % berbeda dari yang diharapkan, migrasi dihentikan tanpa perubahan', fn.sig;
    end if;
    n := replace(replace(d, fn.a_old, fn.a_new), fn.b_old, fn.b_new);
    execute n;
  end loop;
end $$;

notify pgrst, 'reload schema';
