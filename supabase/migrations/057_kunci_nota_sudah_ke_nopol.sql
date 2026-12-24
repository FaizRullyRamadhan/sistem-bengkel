-- =====================================================================
-- 057 — Nota pembelian yang barangnya sudah keluar ke nopol dikunci,
--       hanya Developer yang bisa menghapusnya
--
--  1. Nota yang barangnya sudah keluar ke nopol tidak bisa dibatalkan, dan
--     baris barang itu tidak bisa dilepas dari nota. Sebelumnya ini hanya
--     berlaku untuk barang yang diketik langsung di nota; sekarang juga
--     untuk barang yang ditarik dari barang masuk Gudang.
--     Harga dan jumlahnya tetap bisa diperbaiki lewat Ubah pembelian.
--     Kalau barang keluarnya dibatalkan dulu, kuncinya terbuka lagi.
--  2. Hapus nota (khusus Developer): nota, barisnya, dan pembayarannya
--     terhapus permanen. Nasib barangnya:
--      - pernah keluar / dipakai, atau ditarik dari barang masuk Gudang:
--        batch, stok, dan riwayat keluarnya TETAP ADA, hanya tanpa nota.
--        Modal & omzet nopol tidak berubah, dan barangnya bisa ditarik
--        lagi ke nota yang benar.
--      - diketik langsung di nota dan belum pernah keluar: stoknya ikut
--        terhapus.
--     cek_hapus_nota() hanya membaca dan menampilkan dampaknya.
--
-- Aman dijalankan ulang. Jalankan di Supabase SQL Editor setelah 056.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Kunci: dipakai oleh cancel_purchase dan update_purchase (050)
-- ---------------------------------------------------------------------
create or replace function public._unlink_stock_in(p_pi uuid, p_purchase uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_batch uuid; v_name text; v_nopol text;
begin
  select id into v_batch from public.stock_batches where purchase_item_id = p_pi for update;
  if v_batch is null then return; end if;

  select string_agg(distinct v.plate_number, ', ') into v_nopol
    from public.stock_movements m
    join public.work_orders w on w.id = m.work_order_id
    join public.vehicles v on v.id = w.vehicle_id
   where m.batch_id = v_batch and m.qty < 0 and m.cancelled_at is null;
  if v_nopol is not null then
    select si.name into v_name from public.stock_batches b join public.stock_items si on si.id = b.item_id where b.id = v_batch;
    raise exception '% dari nota ini sudah keluar ke nopol %, jadi nota tidak bisa dibatalkan dan barangnya tidak bisa dilepas dari nota. Perbaiki harga atau jumlahnya lewat Ubah pembelian.', v_name, v_nopol;
  end if;

  update public.stock_batches set purchase_item_id = null where id = v_batch;
  update public.stock_movements set ref_table = null, ref_id = null
   where batch_id = v_batch and movement_type = 'masuk_pembelian' and qty > 0 and ref_table = 'purchases' and ref_id = p_purchase;
end $$;
revoke execute on function public._unlink_stock_in(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. Hapus nota (khusus Developer)
-- ---------------------------------------------------------------------
-- Batch dari nota ini, dan apakah batchnya dipertahankan saat nota dihapus
create or replace function public._hapus_nota_batches(p_id uuid)
returns table (batch_id uuid, tetap boolean)
language sql stable security definer set search_path = public as $$
  select b.id,
         pi.from_stock_in
         or exists (select 1 from public.stock_movements m where m.batch_id = b.id
                     and m.movement_type <> 'masuk_pembelian' and m.ref_table is distinct from 'purchases')
         or exists (select 1 from public.work_order_items x where x.batch_id = b.id)
         or exists (select 1 from public.estimate_items x where x.batch_id = b.id)
         or exists (select 1 from public.invoice_items x where x.batch_id = b.id)
    from public.purchase_items pi join public.stock_batches b on b.purchase_item_id = pi.id
   where pi.purchase_id = p_id;
$$;
revoke execute on function public._hapus_nota_batches(uuid) from public, anon, authenticated;

create or replace function public.cek_hapus_nota(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_p public.purchases; v_ikut jsonb := '[]'; v_tetap jsonb := '[]'; v_n bigint; v_sum numeric; v_txt text;
begin
  if not public.is_developer() then raise exception 'Hapus nota hanya untuk akun Developer'; end if;
  select * into v_p from public.purchases where id = p_id;
  if not found then raise exception 'Nota tidak ditemukan (mungkin sudah dihapus)'; end if;

  select count(*) into v_n from public.purchase_items where purchase_id = p_id;
  v_ikut := v_ikut || jsonb_build_object('label', 'Baris barang di nota', 'n', v_n);
  select count(*), sum(amount) filter (where not is_cancelled) into v_n, v_sum from public.purchase_payments where purchase_id = p_id;
  if v_n > 0 then
    v_ikut := v_ikut || jsonb_build_object('label', 'Pembayaran nota', 'n', v_n,
      'detail', 'Rp ' || replace(to_char(coalesce(v_sum, 0), 'FM999,999,999,999,990'), ',', '.'));
  end if;
  select count(*), string_agg(si.name || ' ' || trim_scale(b.qty_remaining) || ' ' || coalesce(si.unit, ''), ', ' order by si.name)
    into v_n, v_txt
    from public._hapus_nota_batches(p_id) h join public.stock_batches b on b.id = h.batch_id join public.stock_items si on si.id = b.item_id
   where not h.tetap;
  if v_n > 0 then
    v_ikut := v_ikut || jsonb_build_object('label', 'Stok barang yang belum pernah keluar', 'n', v_n, 'detail', v_txt);
  end if;

  select count(*), string_agg(si.name, ', ' order by si.name) into v_n, v_txt
    from public._hapus_nota_batches(p_id) h join public.stock_batches b on b.id = h.batch_id join public.stock_items si on si.id = b.item_id
   where h.tetap;
  if v_n > 0 then
    v_tetap := v_tetap || jsonb_build_object('label', 'Barang yang stok dan riwayatnya tetap di gudang', 'n', v_n, 'detail', v_txt);
  end if;
  select count(distinct v.plate_number), string_agg(distinct v.plate_number, ', ') into v_n, v_txt
    from public._hapus_nota_batches(p_id) h
    join public.stock_movements m on m.batch_id = h.batch_id and m.qty < 0 and m.cancelled_at is null
    join public.work_orders w on w.id = m.work_order_id
    join public.vehicles v on v.id = w.vehicle_id;
  if v_n > 0 then
    v_tetap := v_tetap || jsonb_build_object('label', 'Nopol yang sudah memakai barangnya (modal dan omzet tidak berubah)', 'n', v_n, 'detail', v_txt);
  end if;

  return jsonb_build_object('nama', v_p.number, 'ikut', v_ikut, 'tetap', v_tetap);
end $$;
revoke execute on function public.cek_hapus_nota(uuid) from public, anon;
grant execute on function public.cek_hapus_nota(uuid) to authenticated;

-- p_konfirmasi harus sama dengan nomor pembelian. Mengembalikan daftar foto nota untuk dihapus dari penyimpanan.
create or replace function public.hapus_nota(p_id uuid, p_konfirmasi text) returns text[]
language plpgsql security definer set search_path = public as $$
declare v_p public.purchases; v_keep uuid[]; v_drop uuid[];
begin
  if not public.is_developer() then raise exception 'Hapus nota hanya untuk akun Developer'; end if;
  select * into v_p from public.purchases where id = p_id for update;
  if not found then raise exception 'Nota tidak ditemukan (mungkin sudah dihapus)'; end if;
  if upper(regexp_replace(coalesce(p_konfirmasi, ''), '\s', '', 'g')) <> upper(regexp_replace(v_p.number, '\s', '', 'g')) then
    raise exception 'Konfirmasi tidak cocok. Ketik persis: %', v_p.number;
  end if;

  -- Kunci batchnya dulu supaya tidak ada barang keluar di tengah penghapusan
  perform 1 from public.stock_batches b join public.purchase_items pi on pi.id = b.purchase_item_id
    where pi.purchase_id = p_id for update of b;
  select coalesce(array_agg(batch_id) filter (where tetap), '{}'), coalesce(array_agg(batch_id) filter (where not tetap), '{}')
    into v_keep, v_drop from public._hapus_nota_batches(p_id);

  -- Barang yang dipertahankan: jadi barang masuk tanpa nota. Batch dari nota yang sudah
  -- dibatalkan stoknya sudah dikosongkan, jadi tidak ditawarkan lagi untuk ditarik ke nota.
  update public.stock_batches b
     set purchase_item_id = null,
         source = case when v_p.is_cancelled then 'penyesuaian' else 'pembelian' end,
         notes = case when pi.from_stock_in then b.notes else 'Dari nota ' || v_p.number || ' yang dihapus' end
    from public.purchase_items pi
   where b.id = any (v_keep) and pi.id = b.purchase_item_id;
  update public.stock_movements set ref_table = null, ref_id = null
   where batch_id = any (v_keep) and ref_table = 'purchases' and ref_id = p_id;

  delete from public.stock_movements where batch_id = any (v_drop);
  delete from public.stock_batches where id = any (v_drop);
  delete from public.purchase_payments where purchase_id = p_id;
  delete from public.purchases where id = p_id;  -- barisnya ikut terhapus
  return coalesce(v_p.photo_paths, '{}');
end $$;
revoke execute on function public.hapus_nota(uuid, text) from public, anon;
grant execute on function public.hapus_nota(uuid, text) to authenticated;

notify pgrst, 'reload schema';
