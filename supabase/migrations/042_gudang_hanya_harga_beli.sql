-- =====================================================================
-- 042 — Akun Gudang hanya mengisi harga beli, tanpa harga jual
--
--  1. Gudang boleh mengisi / mengubah harga beli (modal) batch lewat
--     "Ubah harga" di kartu stok (sebelumnya hanya Pemilik, Kepala Bengkel,
--     Finance).
--  2. Harga jual batch hanya bisa diubah Pemilik (Gudang tidak lagi).
--  3. Barang masuk (stok awal / retur / penyesuaian) yang dicatat Gudang
--     tidak membawa harga jual. Harga jual batch baru otomatis mengikuti
--     batch terakhir barang yang sama di cabang itu (0 bila belum pernah ada),
--     dan Pemilik bisa mengubahnya di kartu stok.
--
-- Aman dijalankan ulang.
-- =====================================================================

-- 1. Harga beli: Pemilik, Kepala Bengkel, Finance, Gudang
create or replace function public.set_batch_buy_price(p_batch uuid, p_buy numeric) returns void
language plpgsql security definer set search_path = public as $$
declare v_branch uuid;
begin
  if not public.has_role('pemilik','kepala_bengkel','finance','gudang') then
    raise exception 'Hanya Pemilik, Kepala Bengkel, Finance, atau Gudang yang bisa mengubah harga beli';
  end if;
  if coalesce(p_buy, -1) < 0 then raise exception 'Harga beli tidak boleh kosong atau minus'; end if;
  select branch_id into v_branch from public.stock_batches where id = p_batch for update;
  if v_branch is null or not public.can_access_branch(v_branch) then raise exception 'Batch stok tidak ditemukan'; end if;
  update public.stock_batches set buy_price = p_buy where id = p_batch;
  update public.stock_movements set unit_buy_price = p_buy where batch_id = p_batch;
end $$;

-- 2. Harga jual batch: hanya Pemilik
create or replace function public.set_batch_sell_price(p_batch uuid, p_sell numeric) returns void
language plpgsql security definer set search_path = public as $$
declare v_branch uuid;
begin
  if not public.has_role('pemilik') then raise exception 'Hanya Pemilik yang bisa mengubah harga jual batch'; end if;
  if coalesce(p_sell, -1) < 0 then raise exception 'Harga jual tidak boleh kosong atau minus'; end if;
  select branch_id into v_branch from public.stock_batches where id = p_batch;
  if v_branch is null or not public.can_access_branch(v_branch) then raise exception 'Batch stok tidak ditemukan'; end if;
  update public.stock_batches set sell_price = p_sell where id = p_batch;
end $$;

-- 3. Barang masuk: harga jual kosong = ikut batch terakhir barang ini
create or replace function public.stock_in_internal(
  p_branch uuid, p_item uuid, p_qty numeric, p_buy numeric, p_sell numeric,
  p_type public.stock_move_type, p_notes text, p_ref_table text default null, p_ref_id uuid default null,
  p_purchase_item uuid default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_batch uuid; v_sell numeric := p_sell;
begin
  if coalesce(p_qty, 0) <= 0 then raise exception 'Jumlah masuk harus lebih dari 0'; end if;
  if coalesce(p_buy, 0) < 0 or coalesce(p_sell, 0) < 0 then raise exception 'Harga tidak boleh minus'; end if;
  if not exists (select 1 from public.stock_items where id = p_item) then raise exception 'Barang gudang tidak ditemukan'; end if;

  if v_sell is null then
    select sell_price into v_sell from public.stock_batches
     where item_id = p_item and branch_id = p_branch
     order by received_at desc, created_at desc limit 1;
  end if;

  -- Harga beli kosong disimpan kosong (belum diisi), bukan 0
  insert into public.stock_batches (branch_id, item_id, batch_code, qty_in, qty_remaining, buy_price, sell_price,
                                    source, purchase_item_id, notes)
  values (p_branch, p_item, public.next_batch_code(p_branch, p_item), p_qty, p_qty, p_buy, coalesce(v_sell, 0),
          case p_type when 'masuk_pembelian' then 'pembelian' when 'masuk_retur' then 'retur'
                      when 'saldo_awal' then 'saldo_awal' else 'penyesuaian' end,
          p_purchase_item, nullif(btrim(p_notes), ''))
  returning id into v_batch;

  insert into public.stock_movements (branch_id, item_id, batch_id, movement_type, qty, ref_table, ref_id, notes,
                                      unit_buy_price, unit_sell_price)
  values (p_branch, p_item, v_batch, p_type, p_qty, p_ref_table, p_ref_id, nullif(btrim(p_notes), ''),
          p_buy, coalesce(v_sell, 0));
  return v_batch;
end $$;
revoke execute on function public.stock_in_internal(uuid, uuid, numeric, numeric, numeric, public.stock_move_type, text, text, uuid, uuid)
  from public, anon, authenticated;

-- Barang masuk selain pembelian. Harga jual dari Gudang diabaikan.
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
  return public.stock_in_internal(v_branch, p_item, p_qty, p_buy,
    case when public.has_role('gudang') then null else p_sell end, p_type, p_notes);
end $$;
