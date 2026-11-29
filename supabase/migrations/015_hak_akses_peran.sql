-- =====================================================================
-- 015 — Perubahan hak akses per peran (masukan Pemilik)
--
--  1. Estimasi (buat, ubah, revisi) dan "Masukkan ke work order" / pengerjaan
--     tambahan: hanya Pemilik, Kepala Bengkel (dan Developer).
--     Admin, Finance, Gudang hanya melihat.
--  2. Work order (status, mekanik, catatan, batalkan): Admin juga bisa.
--     Kendaraan masuk (buat work order baru) tetap Pemilik / Kepala Bengkel.
--  3. Katalog sparepart: Pemilik / Kepala Bengkel. Gudang hanya melihat.
--  4. Daftar jasa: Kepala Bengkel juga bisa mengubah.
--  5. Gudang: Admin bisa melihat daftar barang & stok (tanpa harga beli).
--  6. Barang masuk / keluar / batalkan barang keluar: Kepala Bengkel juga bisa.
--  7. Harga beli (modal) batch bisa diubah Pemilik, Kepala Bengkel, Finance.
--  8. Supplier: Kepala Bengkel bisa mengubah, Admin bisa melihat.
--  9. Pengaturan Invoice: Kepala Bengkel bisa mengubah kop, nomor, kolom
--     tambahan, rekening bank, dan penandatangan.
--
-- Developer selalu punya semua akses Pemilik (lihat 012).
-- Jalankan SEKALI di Supabase SQL Editor setelah 014.
-- =====================================================================

-- Ganti pemeriksaan peran di dalam fungsi yang sudah ada tanpa menyalin seluruh isinya
-- (semua versi parameternya). Berhenti dengan pesan jika fungsinya tidak sesuai yang diharapkan.
do $$
declare
  r record;
  f record;
  d text;
  n int;
begin
  for r in select * from (values
      ('revise_estimate',              $a$has_role('pemilik','kepala_bengkel','admin')$a$, $a$has_role('pemilik','kepala_bengkel')$a$),
      ('apply_estimate_to_work_order', $a$has_role('pemilik','kepala_bengkel','admin')$a$, $a$has_role('pemilik','kepala_bengkel')$a$),
      ('stock_in',                     $a$has_role('pemilik','gudang')$a$, $a$has_role('pemilik','kepala_bengkel','gudang')$a$),
      ('stock_out',                    $a$has_role('pemilik','gudang')$a$, $a$has_role('pemilik','kepala_bengkel','gudang')$a$),
      ('cancel_stock_out',             $a$has_role('pemilik','gudang')$a$, $a$has_role('pemilik','kepala_bengkel','gudang')$a$)
    ) as t(fn, old_txt, new_txt)
  loop
    n := 0;
    for f in select p.oid from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = r.fn loop
      d := pg_get_functiondef(f.oid);
      if strpos(d, r.old_txt) > 0 then
        d := replace(d, r.old_txt, r.new_txt);
        d := replace(d, 'Hanya Gudang atau Pemilik yang bisa', 'Hanya Gudang, Kepala Bengkel, atau Pemilik yang bisa');
        execute d;
        n := n + 1;
      elsif strpos(d, r.new_txt) > 0 then
        n := n + 1;  -- sudah diperbarui sebelumnya
      end if;
    end loop;
    if n = 0 then
      raise exception 'Pembaruan 015 berhenti: fungsi % tidak sesuai yang diharapkan. Pastikan 001–014 sudah dijalankan.', r.fn;
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 1. Estimasi: Pemilik / Kepala Bengkel
-- ---------------------------------------------------------------------
drop policy if exists estimates_insert on public.estimates;
create policy estimates_insert on public.estimates for insert to authenticated
  with check (public.has_role('pemilik','kepala_bengkel') and public.can_access_branch(branch_id));
drop policy if exists estimates_update on public.estimates;
create policy estimates_update on public.estimates for update to authenticated
  using (public.has_role('pemilik','kepala_bengkel') and public.can_access_branch(branch_id))
  with check (public.has_role('pemilik','kepala_bengkel') and public.can_access_branch(branch_id));
drop policy if exists estimates_delete on public.estimates;
create policy estimates_delete on public.estimates for delete to authenticated
  using (public.has_role('pemilik','kepala_bengkel') and public.can_access_branch(branch_id)
         and status = 'draf' and revision = 0 and work_order_id is null);
drop policy if exists estimate_items_write on public.estimate_items;
create policy estimate_items_write on public.estimate_items for all to authenticated
  using (public.has_role('pemilik','kepala_bengkel')
         and exists (select 1 from public.estimates e where e.id = estimate_id and public.can_access_branch(e.branch_id)))
  with check (public.has_role('pemilik','kepala_bengkel')
         and exists (select 1 from public.estimates e where e.id = estimate_id and public.can_access_branch(e.branch_id)));

-- ---------------------------------------------------------------------
-- 2. Work order: Admin bisa ubah status, mekanik, catatan (kendaraan masuk tetap P / KB)
-- ---------------------------------------------------------------------
drop policy if exists work_orders_update on public.work_orders;
create policy work_orders_update on public.work_orders for update to authenticated
  using (public.has_role('pemilik','kepala_bengkel','admin') and public.can_access_branch(branch_id))
  with check (public.has_role('pemilik','kepala_bengkel','admin') and public.can_access_branch(branch_id));
drop policy if exists wo_mechanics_write on public.work_order_mechanics;
create policy wo_mechanics_write on public.work_order_mechanics for all to authenticated
  using (public.has_role('pemilik','kepala_bengkel','admin')
         and exists (select 1 from public.work_orders w where w.id = work_order_id and public.can_access_branch(w.branch_id)))
  with check (public.has_role('pemilik','kepala_bengkel','admin')
         and exists (select 1 from public.work_orders w where w.id = work_order_id and public.can_access_branch(w.branch_id)));

-- ---------------------------------------------------------------------
-- 3. Katalog sparepart: Pemilik / Kepala Bengkel (Gudang hanya melihat)
-- ---------------------------------------------------------------------
drop policy if exists parts_write on public.parts;
create policy parts_write on public.parts for all to authenticated
  using (public.has_role('pemilik','kepala_bengkel')) with check (public.has_role('pemilik','kepala_bengkel'));
drop policy if exists part_photos_insert on storage.objects;
create policy part_photos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'part-photos' and public.has_role('pemilik','kepala_bengkel'));
drop policy if exists part_photos_update on storage.objects;
create policy part_photos_update on storage.objects for update to authenticated
  using (bucket_id = 'part-photos' and public.has_role('pemilik','kepala_bengkel'));
drop policy if exists part_photos_delete on storage.objects;
create policy part_photos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'part-photos' and public.has_role('pemilik','kepala_bengkel'));

-- ---------------------------------------------------------------------
-- 4. Daftar jasa: Pemilik / Kepala Bengkel / Finance
-- ---------------------------------------------------------------------
drop policy if exists services_write on public.services;
create policy services_write on public.services for all to authenticated
  using (public.has_role('pemilik','kepala_bengkel','finance')) with check (public.has_role('pemilik','kepala_bengkel','finance'));

-- ---------------------------------------------------------------------
-- 5. Gudang: Admin bisa melihat daftar barang & stok, tanpa harga beli.
--    Tabel batch & riwayat stok menyimpan harga beli, jadi Admin membacanya
--    lewat fungsi di bawah (harga beli dikosongkan), bukan langsung dari tabel.
-- ---------------------------------------------------------------------
drop policy if exists stock_items_select on public.stock_items;
create policy stock_items_select on public.stock_items for select to authenticated
  using (public.has_role('pemilik','kepala_bengkel','admin','finance','gudang'));

-- Barang baru boleh ditambahkan saat barang masuk (Kepala Bengkel juga), atau saat pembelian (Finance)
drop policy if exists stock_items_insert on public.stock_items;
create policy stock_items_insert on public.stock_items for insert to authenticated
  with check (public.has_role('pemilik','kepala_bengkel','finance','gudang'));

create or replace function public.get_item_stock(p_branch uuid default null)
returns table (item_id uuid, qty numeric)
language plpgsql stable security definer set search_path = public as $$
declare v_branch uuid := coalesce(p_branch, public.my_branch());
begin
  if not public.can_access_branch(v_branch) or not public.has_role('pemilik','kepala_bengkel','admin','finance','gudang') then return; end if;
  return query
    select b.item_id, sum(b.qty_remaining)::numeric from public.stock_batches b
     where b.branch_id = v_branch group by b.item_id;
end $$;

-- Daftar batch. Harga beli hanya terisi untuk peran yang boleh melihatnya.
create or replace function public.stock_batch_list(p_branch uuid default null, p_item uuid default null, p_only_available boolean default false)
returns setof jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_branch uuid := coalesce(p_branch, public.my_branch());
        v_buy boolean := public.has_role('pemilik','kepala_bengkel','finance','gudang');
begin
  if not public.can_access_branch(v_branch) or not public.has_role('pemilik','kepala_bengkel','admin','finance','gudang') then return; end if;
  return query
    select (to_jsonb(b) - 'buy_price') || jsonb_build_object('buy_price', case when v_buy then b.buy_price end)
      from public.stock_batches b
     where b.branch_id = v_branch
       and (p_item is null or b.item_id = p_item)
       and (not p_only_available or b.qty_remaining > 0)
     order by b.received_at;
end $$;

-- Riwayat masuk/keluar satu barang (kartu stok). Harga beli hanya untuk peran yang boleh melihatnya.
create or replace function public.stock_move_list(p_branch uuid, p_item uuid)
returns setof jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_branch uuid := coalesce(p_branch, public.my_branch());
        v_buy boolean := public.has_role('pemilik','kepala_bengkel','finance','gudang');
begin
  if not public.can_access_branch(v_branch) or not public.has_role('pemilik','kepala_bengkel','admin','finance','gudang') then return; end if;
  return query
    select (to_jsonb(m) - 'unit_buy_price')
           || jsonb_build_object('unit_buy_price', case when v_buy then m.unit_buy_price end,
                                 'batch', case when b.id is not null then jsonb_build_object('batch_code', b.batch_code) end)
      from public.stock_movements m
      left join public.stock_batches b on b.id = m.batch_id
     where m.branch_id = v_branch and m.item_id = p_item
     order by m.created_at
     limit 1000;
end $$;

-- Barang keluar ke satu work order (dipakai di halaman work order)
create or replace function public.wo_stock_issues(p_wo uuid)
returns table (movement_id uuid, created_at timestamptz, item_id uuid, item_code text, item_name text, category text,
               unit text, batch_code text, qty numeric, unit_sell_price numeric, unit_buy_price numeric,
               notes text, cancelled_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare v_branch uuid;
        v_buy boolean := public.has_role('pemilik','kepala_bengkel','finance','gudang');
begin
  select w.branch_id into v_branch from public.work_orders w where w.id = p_wo;
  if v_branch is null or not public.can_access_branch(v_branch)
     or not public.has_role('pemilik','kepala_bengkel','admin','finance','gudang') then return; end if;
  return query
    select m.id, m.created_at, m.item_id, si.code, si.name, si.category, si.unit, b.batch_code, -m.qty,
           m.unit_sell_price, case when v_buy then m.unit_buy_price end, m.notes, m.cancelled_at
      from public.stock_movements m
      join public.stock_items si on si.id = m.item_id
      left join public.stock_batches b on b.id = m.batch_id
     where m.work_order_id = p_wo and m.qty < 0
     order by m.created_at;
end $$;

-- ---------------------------------------------------------------------
-- 7. Ubah harga beli (modal) satu batch: Pemilik / Kepala Bengkel / Finance.
--    Modal barang yang sudah keluar dari batch ini ikut diperbarui (laporan laba).
--    Nota pembelian & hutang supplier tidak berubah. Invoice yang sudah terbit tidak berubah.
-- ---------------------------------------------------------------------
create or replace function public.set_batch_buy_price(p_batch uuid, p_buy numeric) returns void
language plpgsql security definer set search_path = public as $$
declare v_branch uuid;
begin
  if not public.has_role('pemilik','kepala_bengkel','finance') then
    raise exception 'Hanya Pemilik, Kepala Bengkel, atau Finance yang bisa mengubah harga beli';
  end if;
  if coalesce(p_buy, -1) < 0 then raise exception 'Harga beli tidak boleh kosong atau minus'; end if;
  select branch_id into v_branch from public.stock_batches where id = p_batch for update;
  if v_branch is null or not public.can_access_branch(v_branch) then raise exception 'Batch stok tidak ditemukan'; end if;
  update public.stock_batches set buy_price = p_buy where id = p_batch;
  update public.stock_movements set unit_buy_price = p_buy where batch_id = p_batch;
end $$;

-- ---------------------------------------------------------------------
-- 8. Supplier: Kepala Bengkel bisa mengubah, Admin bisa melihat
-- ---------------------------------------------------------------------
drop policy if exists suppliers_select on public.suppliers;
create policy suppliers_select on public.suppliers for select to authenticated
  using (public.has_role('pemilik','kepala_bengkel','admin','finance','gudang'));
drop policy if exists suppliers_write on public.suppliers;
create policy suppliers_write on public.suppliers for all to authenticated
  using (public.has_role('pemilik','kepala_bengkel','finance','gudang'))
  with check (public.has_role('pemilik','kepala_bengkel','finance','gudang'));

-- ---------------------------------------------------------------------
-- 9. Pengaturan Invoice: Kepala Bengkel bisa mengubah
-- ---------------------------------------------------------------------
drop policy if exists bank_accounts_write on public.bank_accounts;
create policy bank_accounts_write on public.bank_accounts for all to authenticated
  using (public.has_role('pemilik','kepala_bengkel','finance') and public.can_access_branch(branch_id))
  with check (public.has_role('pemilik','kepala_bengkel','finance') and public.can_access_branch(branch_id));
drop policy if exists invoice_signers_write on public.invoice_signers;
create policy invoice_signers_write on public.invoice_signers for all to authenticated
  using (public.has_role('pemilik','kepala_bengkel','finance') and public.can_access_branch(branch_id))
  with check (public.has_role('pemilik','kepala_bengkel','finance') and public.can_access_branch(branch_id));
drop policy if exists invoice_field_defs_write on public.invoice_field_defs;
create policy invoice_field_defs_write on public.invoice_field_defs for all to authenticated
  using (public.has_role('pemilik','kepala_bengkel') and public.can_access_branch(branch_id))
  with check (public.has_role('pemilik','kepala_bengkel') and public.can_access_branch(branch_id));

drop policy if exists branding_insert on storage.objects;
create policy branding_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'branding' and public.has_role('pemilik','kepala_bengkel'));
drop policy if exists branding_update on storage.objects;
create policy branding_update on storage.objects for update to authenticated
  using (bucket_id = 'branding' and public.has_role('pemilik','kepala_bengkel'));
drop policy if exists branding_delete on storage.objects;
create policy branding_delete on storage.objects for delete to authenticated
  using (bucket_id = 'branding' and public.has_role('pemilik','kepala_bengkel'));

-- Kop & nomor invoice disimpan di data cabang. Pengaturan cabang lainnya tetap hanya Pemilik,
-- jadi Kepala Bengkel menyimpan kop lewat fungsi ini (hanya kolom kop & nomor invoice).
create or replace function public.save_invoice_letterhead(p_branch uuid, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('pemilik','kepala_bengkel') then
    raise exception 'Hanya Pemilik atau Kepala Bengkel yang bisa mengubah kop invoice';
  end if;
  if p_branch is null or not public.can_access_branch(p_branch) then raise exception 'Cabang tidak ditemukan'; end if;
  if coalesce(btrim(p->>'company_name'), '') = '' then raise exception 'Isi nama perusahaan'; end if;
  update public.branches
     set company_name     = btrim(p->>'company_name'),
         address          = nullif(btrim(p->>'address'), ''),
         postal_code      = nullif(btrim(p->>'postal_code'), ''),
         phone            = nullif(btrim(p->>'phone'), ''),
         email            = nullif(btrim(p->>'email'), ''),
         city             = nullif(btrim(p->>'city'), ''),
         invoice_prefix   = coalesce(nullif(upper(btrim(p->>'invoice_prefix')), ''), code),
         invoice_top_days = greatest(coalesce(nullif(p->>'invoice_top_days', '')::int, 0), 0),
         invoice_top_note = coalesce(p->>'invoice_top_note', ''),
         invoice_footer   = nullif(btrim(p->>'invoice_footer'), ''),
         ppn_rate         = greatest(coalesce(nullif(p->>'ppn_rate', '')::numeric, 0), 0),
         logo_url         = nullif(btrim(p->>'logo_url'), '')
   where id = p_branch;
  if not found then raise exception 'Cabang tidak ditemukan'; end if;
end $$;
