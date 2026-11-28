-- =====================================================================
--  PEMBARUAN 006 — Stok per batch (Minggu 2, hari 8)
--  - Barang masuk (stok awal, retur pelanggan, penyesuaian) selalu membuat
--    BATCH BARU dengan harga beli & harga jualnya sendiri. Batch lama tidak berubah.
--  - Barang keluar (retur ke supplier, rusak/hilang, penyesuaian) mengurangi
--    batch yang dipilih. Stok tidak boleh minus.
--  - Semua perubahan stok lewat fungsi di bawah supaya batch dan riwayat
--    (kartu stok) selalu cocok. Tabel stok tidak bisa diubah langsung lagi.
--  Jalankan SEKALI di Supabase: SQL Editor > New query > tempel > Run.
-- =====================================================================

-- 1. Kode batch otomatis, mis. B261128-01 (tanggal masuk + urutan hari itu per sparepart)
create or replace function public.next_batch_code(p_branch uuid, p_part uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v_day text := to_char(now() at time zone 'Asia/Jakarta', 'YYMMDD'); v_n int;
begin
  select count(*) + 1 into v_n from public.stock_batches
   where branch_id = p_branch and part_id = p_part and batch_code like 'B' || v_day || '-%';
  return 'B' || v_day || '-' || lpad(v_n::text, 2, '0');
end $$;
revoke execute on function public.next_batch_code(uuid, uuid) from public, anon, authenticated;

-- 2. Barang masuk -> batch baru + riwayat. Dipakai juga oleh pembelian (pembaruan 007).
create or replace function public.stock_in_internal(
  p_branch uuid, p_part uuid, p_qty numeric, p_buy numeric, p_sell numeric,
  p_type public.stock_move_type, p_notes text, p_ref_table text default null, p_ref_id uuid default null,
  p_purchase_item uuid default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_batch uuid;
begin
  if coalesce(p_qty, 0) <= 0 then raise exception 'Jumlah masuk harus lebih dari 0'; end if;
  if coalesce(p_buy, 0) < 0 or coalesce(p_sell, 0) < 0 then raise exception 'Harga tidak boleh minus'; end if;
  if not exists (select 1 from public.parts where id = p_part) then raise exception 'Sparepart tidak ditemukan'; end if;

  insert into public.stock_batches (branch_id, part_id, batch_code, qty_in, qty_remaining, buy_price, sell_price,
                                    source, purchase_item_id, notes)
  values (p_branch, p_part, public.next_batch_code(p_branch, p_part), p_qty, p_qty, coalesce(p_buy, 0), coalesce(p_sell, 0),
          case p_type when 'masuk_pembelian' then 'pembelian' when 'masuk_retur' then 'retur'
                      when 'saldo_awal' then 'saldo_awal' else 'penyesuaian' end,
          p_purchase_item, nullif(btrim(p_notes), ''))
  returning id into v_batch;

  insert into public.stock_movements (branch_id, part_id, batch_id, movement_type, qty, ref_table, ref_id, notes)
  values (p_branch, p_part, v_batch, p_type, p_qty, p_ref_table, p_ref_id, nullif(btrim(p_notes), ''));
  return v_batch;
end $$;
revoke execute on function public.stock_in_internal(uuid, uuid, numeric, numeric, numeric, public.stock_move_type, text, text, uuid, uuid)
  from public, anon, authenticated;

-- 3. Barang keluar dari satu batch. Dipakai juga oleh work order (pembaruan 008).
create or replace function public.stock_out_internal(
  p_batch uuid, p_qty numeric, p_type public.stock_move_type, p_notes text,
  p_ref_table text default null, p_ref_id uuid default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_b public.stock_batches; v_mv uuid; v_name text;
begin
  if coalesce(p_qty, 0) <= 0 then raise exception 'Jumlah keluar harus lebih dari 0'; end if;
  select * into v_b from public.stock_batches where id = p_batch for update;
  if not found then raise exception 'Batch stok tidak ditemukan'; end if;
  if v_b.qty_remaining < p_qty then
    select name into v_name from public.parts where id = v_b.part_id;
    raise exception 'Stok % batch % tidak cukup: sisa %, diminta %',
      v_name, coalesce(v_b.batch_code, '-'), trim_scale(v_b.qty_remaining), trim_scale(p_qty);
  end if;
  update public.stock_batches set qty_remaining = qty_remaining - p_qty where id = p_batch;
  insert into public.stock_movements (branch_id, part_id, batch_id, movement_type, qty, ref_table, ref_id, notes)
  values (v_b.branch_id, v_b.part_id, p_batch, p_type, -p_qty, p_ref_table, p_ref_id, nullif(btrim(p_notes), ''))
  returning id into v_mv;
  return v_mv;
end $$;
revoke execute on function public.stock_out_internal(uuid, numeric, public.stock_move_type, text, text, uuid)
  from public, anon, authenticated;

-- 4. Fungsi untuk aplikasi (Gudang & Pemilik)
create or replace function public.stock_in(
  p_part uuid, p_qty numeric, p_buy numeric, p_sell numeric,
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
  return public.stock_in_internal(v_branch, p_part, p_qty, p_buy, p_sell, p_type, p_notes);
end $$;

create or replace function public.stock_out(
  p_batch uuid, p_qty numeric, p_type public.stock_move_type, p_notes text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_branch uuid;
begin
  if not public.has_role('pemilik','gudang') then
    raise exception 'Hanya Gudang atau Pemilik yang bisa input barang keluar';
  end if;
  select branch_id into v_branch from public.stock_batches where id = p_batch;
  if v_branch is null or not public.can_access_branch(v_branch) then raise exception 'Batch stok tidak ditemukan'; end if;
  if p_type not in ('keluar_retur_supplier','keluar_rusak','keluar_penyesuaian') then
    raise exception 'Jenis barang keluar tidak dikenal. Sparepart untuk work order keluar otomatis saat work order selesai.';
  end if;
  if coalesce(btrim(p_notes), '') = '' then raise exception 'Isi keterangan barang keluar'; end if;
  return public.stock_out_internal(p_batch, p_qty, p_type, p_notes);
end $$;

-- Ubah harga jual sebuah batch (mis. salah input). Harga beli tidak bisa diubah setelah masuk.
create or replace function public.set_batch_sell_price(p_batch uuid, p_sell numeric) returns void
language plpgsql security definer set search_path = public as $$
declare v_branch uuid;
begin
  if not public.has_role('pemilik','gudang') then raise exception 'Hanya Gudang atau Pemilik yang bisa mengubah harga jual batch'; end if;
  if coalesce(p_sell, -1) < 0 then raise exception 'Harga jual tidak boleh kosong atau minus'; end if;
  select branch_id into v_branch from public.stock_batches where id = p_batch;
  if v_branch is null or not public.can_access_branch(v_branch) then raise exception 'Batch stok tidak ditemukan'; end if;
  update public.stock_batches set sell_price = p_sell where id = p_batch;
end $$;

-- 5. Tabel stok hanya bisa diubah lewat fungsi di atas (lihat tetap seperti sebelumnya).
drop policy if exists stock_batches_write on public.stock_batches;
drop policy if exists stock_movements_insert on public.stock_movements;

-- 6. Index untuk kartu stok per batch
create index if not exists stock_movements_batch_idx on public.stock_movements (batch_id);
