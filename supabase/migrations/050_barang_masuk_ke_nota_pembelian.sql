-- =====================================================================
-- 050 — Barang masuk Gudang ditarik ke nota pembelian (tanpa stok dobel)
--
--  Alur baru:
--   1. Gudang mencatat barang dari supplier di "Barang masuk" dengan jenis
--      "Dari supplier (nota menyusul)". Cukup barang & jumlah; harga beli
--      boleh diisi atau dikosongkan. Stok langsung bertambah.
--   2. Finance membuat Pembelian (supplier, no. nota, tunai / tempo) lalu
--      menarik barang masuk tadi ke nota. Harga beli dari Gudang (bila ada)
--      sudah terisi, Finance bisa mengisi / menimpanya sesuai nota.
--   3. Menarik barang masuk ke nota TIDAK menambah stok lagi: batch yang
--      sama ditautkan ke baris pembelian, harga belinya diperbarui (modal
--      barang yang sudah keluar ikut terisi), hutang / pembayaran dihitung
--      dari nota seperti biasa.
--   4. Baris tarikan yang dihapus dari nota, atau nota yang dibatalkan,
--      hanya melepas tautannya. Barangnya tetap ada di gudang dan bisa
--      ditarik lagi ke nota lain.
--
--  Barang yang tidak dicatat Gudang tetap bisa ditambahkan langsung di
--  Pembelian (batch baru seperti sebelumnya).
--
-- Aman dijalankan ulang. Jalankan di Supabase SQL Editor setelah 049.
-- =====================================================================

-- Penanda baris pembelian yang berasal dari barang masuk Gudang
alter table public.purchase_items add column if not exists from_stock_in boolean not null default false;

-- ---------------------------------------------------------------------
-- 1. Barang masuk: Gudang boleh mencatat barang dari supplier (nota menyusul)
-- ---------------------------------------------------------------------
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
  if p_type not in ('masuk_pembelian','saldo_awal','masuk_retur','masuk_penyesuaian') then
    raise exception 'Jenis barang masuk tidak dikenal';
  end if;
  -- masuk_pembelian tanpa ref = barang dari supplier yang notanya menyusul (ditarik Finance ke Pembelian)
  return public.stock_in_internal(v_branch, p_item, p_qty, p_buy,
    case when public.has_role('gudang') then null else p_sell end, p_type, p_notes);
end $$;

-- Ubah jumlah barang masuk: barang dari supplier yang belum masuk nota juga boleh
create or replace function public.update_stock_in(p_movement uuid, p_qty numeric, p_notes text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_m public.stock_movements; v_b public.stock_batches; v_used numeric;
begin
  if not public.has_role('pemilik','kepala_bengkel','gudang') then
    raise exception 'Hanya Gudang, Kepala Bengkel, atau Pemilik yang bisa mengubah barang masuk';
  end if;
  select * into v_m from public.stock_movements where id = p_movement for update;
  if not found or not public.can_access_branch(v_m.branch_id) then raise exception 'Data barang masuk tidak ditemukan'; end if;
  if v_m.qty <= 0 or v_m.batch_id is null or v_m.reversal_of is not null or v_m.ref_table is not null
     or v_m.movement_type not in ('masuk_pembelian','saldo_awal','masuk_retur','masuk_penyesuaian') then
    raise exception 'Barang ini sudah masuk nota pembelian, jadi jumlahnya diubah lewat menu Pembelian.';
  end if;
  if exists (select 1 from public.stock_movements
              where batch_id = v_m.batch_id and qty > 0 and id <> v_m.id and reversal_of is null) then
    raise exception 'Batch ini punya catatan masuk lain, jadi jumlahnya tidak bisa diubah di sini';
  end if;
  if coalesce(p_qty, 0) <= 0 then raise exception 'Jumlah masuk harus lebih dari 0'; end if;

  select * into v_b from public.stock_batches where id = v_m.batch_id for update;
  if v_b.purchase_item_id is not null then
    raise exception 'Barang ini sudah masuk nota pembelian, jadi jumlahnya diubah lewat menu Pembelian.';
  end if;
  v_used := v_b.qty_in - v_b.qty_remaining;
  if p_qty < v_used then
    raise exception 'Sudah keluar % dari batch % ini, jadi jumlah masuk tidak boleh kurang dari itu',
      trim_scale(v_used), coalesce(v_b.batch_code, '');
  end if;

  update public.stock_batches
     set qty_in = p_qty, qty_remaining = qty_remaining + (p_qty - qty_in), notes = nullif(btrim(p_notes), '')
   where id = v_b.id;
  update public.stock_movements set qty = p_qty, notes = nullif(btrim(p_notes), '') where id = p_movement;
end $$;

-- ---------------------------------------------------------------------
-- 2. Daftar barang masuk dari supplier yang belum masuk nota
-- ---------------------------------------------------------------------
create or replace function public.stock_in_unlinked(p_branch uuid default null)
returns table (batch_id uuid, item_id uuid, item_code text, item_name text, category text, unit text,
               batch_code text, received_at timestamptz, qty_in numeric, qty_remaining numeric,
               buy_price numeric, sell_price numeric, notes text, created_by_name text)
language plpgsql stable security definer set search_path = public as $$
declare v_branch uuid := coalesce(p_branch, public.my_branch());
begin
  if not public.can_access_branch(v_branch) or not public.has_role('pemilik','kepala_bengkel','finance','gudang') then return; end if;
  return query
  select b.id, si.id, si.code, si.name, si.category::text, si.unit, b.batch_code, b.received_at, b.qty_in, b.qty_remaining,
         b.buy_price,
         case when public.has_role('gudang') then null else b.sell_price end,  -- Gudang tidak melihat harga jual
         coalesce(b.notes, m.notes), pr.full_name
    from public.stock_batches b
    join public.stock_items si on si.id = b.item_id
    join public.stock_movements m on m.batch_id = b.id and m.movement_type = 'masuk_pembelian' and m.qty > 0 and m.reversal_of is null
    left join public.profiles pr on pr.id = m.created_by
   where b.branch_id = v_branch and b.purchase_item_id is null and b.source = 'pembelian' and m.ref_table is null
   order by b.received_at desc, si.name;
end $$;

-- ---------------------------------------------------------------------
-- 3. Tautkan / lepas batch barang masuk dan baris pembelian (tanpa mengubah stok)
-- ---------------------------------------------------------------------
create or replace function public._link_stock_in(
  p_batch uuid, p_branch uuid, p_item uuid, p_purchase uuid, p_pi uuid, p_qty numeric, p_buy numeric, p_sell numeric
) returns void
language plpgsql security definer set search_path = public as $$
declare v_b public.stock_batches; v_used numeric; v_name text;
begin
  select * into v_b from public.stock_batches where id = p_batch for update;
  if not found or v_b.branch_id <> p_branch then raise exception 'Barang masuk Gudang tidak ditemukan. Muat ulang halaman lalu coba lagi.'; end if;
  select name into v_name from public.stock_items where id = v_b.item_id;
  if v_b.purchase_item_id is not null then raise exception '% sudah masuk ke nota pembelian lain. Muat ulang halaman lalu coba lagi.', v_name; end if;
  if v_b.source <> 'pembelian' or not exists (
       select 1 from public.stock_movements where batch_id = p_batch and movement_type = 'masuk_pembelian'
          and qty > 0 and reversal_of is null and ref_table is null) then
    raise exception '% bukan barang masuk dari supplier, jadi tidak bisa ditarik ke nota', v_name;
  end if;
  if p_item is not null and p_item <> v_b.item_id then raise exception 'Barang di baris tidak cocok dengan barang masuk Gudang'; end if;
  v_used := v_b.qty_in - v_b.qty_remaining;
  if p_qty < v_used then
    raise exception '% sudah keluar % dari gudang, jadi jumlahnya tidak boleh kurang dari itu', v_name, trim_scale(v_used);
  end if;

  update public.stock_batches
     set purchase_item_id = p_pi, qty_in = p_qty, qty_remaining = qty_remaining + (p_qty - qty_in),
         buy_price = p_buy, sell_price = coalesce(p_sell, sell_price)
   where id = p_batch;
  update public.stock_movements
     set qty = p_qty, ref_table = 'purchases', ref_id = p_purchase, unit_sell_price = coalesce(p_sell, unit_sell_price)
   where batch_id = p_batch and movement_type = 'masuk_pembelian' and qty > 0 and reversal_of is null and ref_table is null;
  update public.stock_movements set unit_buy_price = p_buy where batch_id = p_batch;  -- modal barang yang sudah keluar
end $$;
revoke execute on function public._link_stock_in(uuid, uuid, uuid, uuid, uuid, numeric, numeric, numeric) from public, anon, authenticated;

-- Lepas tautan: barang tetap di gudang (harga beli dari nota tetap dipakai)
create or replace function public._unlink_stock_in(p_pi uuid, p_purchase uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_batch uuid;
begin
  select id into v_batch from public.stock_batches where purchase_item_id = p_pi for update;
  if v_batch is null then return; end if;
  update public.stock_batches set purchase_item_id = null where id = v_batch;
  update public.stock_movements set ref_table = null, ref_id = null
   where batch_id = v_batch and movement_type = 'masuk_pembelian' and qty > 0 and ref_table = 'purchases' and ref_id = p_purchase;
end $$;
revoke execute on function public._unlink_stock_in(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. Pembelian baru
--    p_items : [{item_id, qty, buy_price, sell_price, batch_id?}, ...]
--    batch_id terisi = barang masuk Gudang yang ditarik (stok tidak bertambah)
-- ---------------------------------------------------------------------
create or replace function public.create_purchase(p_header jsonb, p_items jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_branch uuid := public.my_branch();
  v_id uuid; v_item uuid; v_no text; x jsonb; v_batch uuid; v_item_id uuid;
  v_term public.payment_term := coalesce(nullif(p_header->>'payment_term', ''), 'tunai')::public.payment_term;
  v_date date := coalesce(nullif(p_header->>'purchase_date', '')::date, (now() at time zone 'Asia/Jakarta')::date);
  v_due date := nullif(p_header->>'due_date', '')::date;
  v_sub numeric; v_disc numeric := coalesce(nullif(p_header->>'discount', '')::numeric, 0);
  v_tax numeric := coalesce(nullif(p_header->>'tax', '')::numeric, 0);
  v_total numeric; v_days int; v_qty numeric; v_buy numeric; v_sell numeric;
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
    v_qty  := coalesce(nullif(x->>'qty', '')::numeric, 0);
    v_buy  := coalesce(nullif(x->>'buy_price', '')::numeric, 0);
    v_sell := nullif(x->>'sell_price', '')::numeric;
    v_batch := nullif(x->>'batch_id', '')::uuid;
    if v_qty <= 0 then raise exception 'Jumlah setiap baris harus lebih dari 0'; end if;
    if v_buy < 0 or coalesce(v_sell, 0) < 0 then raise exception 'Harga tidak boleh minus'; end if;
    v_item_id := nullif(x->>'item_id', '')::uuid;
    if v_batch is not null then
      select item_id into v_item_id from public.stock_batches where id = v_batch;
    end if;
    if v_item_id is null then raise exception 'Pilih barang di setiap baris'; end if;

    insert into public.purchase_items (purchase_id, item_id, qty, qty_received, buy_price, sell_price, from_stock_in)
    values (v_id, v_item_id, v_qty, v_qty, v_buy, coalesce(v_sell, 0), v_batch is not null)
    returning id into v_item;
    if v_batch is not null then
      perform public._link_stock_in(v_batch, v_branch, v_item_id, v_id, v_item, v_qty, v_buy, v_sell);
      update public.purchase_items pi set sell_price = b.sell_price from public.stock_batches b
       where pi.id = v_item and b.id = v_batch;
    else
      perform public.stock_in_internal(v_branch, v_item_id, v_qty, v_buy, coalesce(v_sell, 0),
                'masuk_pembelian', 'Pembelian ' || v_no, 'purchases', v_id, v_item);
    end if;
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
-- 5. Ubah pembelian (sama seperti 016, ditambah barang masuk Gudang):
--    - baris tarikan yang dihapus hanya dilepas dari nota, stoknya tetap
--    - baris baru dengan batch_id = tarik barang masuk Gudang ke nota
-- ---------------------------------------------------------------------
create or replace function public.update_purchase(p_id uuid, p_header jsonb, p_items jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_p public.purchases; v_pi public.purchase_items; v_b public.stock_batches; x jsonb;
  v_keep uuid[] := '{}'; v_new uuid; v_name text; v_batch uuid; v_item_id uuid;
  v_qty numeric; v_buy numeric; v_sell numeric; v_used numeric;
  v_date date; v_due date; v_days int; v_disc numeric; v_tax numeric; v_sub numeric; v_total numeric;
  v_paid numeric; v_pays int; v_pay uuid;
begin
  if not public.has_role('pemilik','finance','gudang') then
    raise exception 'Hanya Pemilik, Finance, atau Gudang yang bisa mengubah pembelian';
  end if;
  select * into v_p from public.purchases where id = p_id for update;
  if not found or not public.can_access_branch(v_p.branch_id) then raise exception 'Pembelian tidak ditemukan'; end if;
  if v_p.is_cancelled then raise exception 'Pembelian ini sudah dibatalkan'; end if;
  if jsonb_array_length(coalesce(p_items, '[]'::jsonb)) = 0 then raise exception 'Isi minimal satu barang'; end if;

  v_date := coalesce(nullif(p_header->>'purchase_date', '')::date, v_p.purchase_date);
  v_disc := coalesce(nullif(p_header->>'discount', '')::numeric, 0);
  v_tax  := coalesce(nullif(p_header->>'tax', '')::numeric, 0);
  if v_disc < 0 or v_tax < 0 then raise exception 'Diskon dan pajak tidak boleh minus'; end if;
  select payment_term_days into v_days from public.suppliers where id = nullif(p_header->>'supplier_id', '')::uuid;
  if not found then raise exception 'Pilih supplier'; end if;
  if v_p.payment_term = 'tempo' then
    v_due := coalesce(nullif(p_header->>'due_date', '')::date, v_date + coalesce(v_days, 0));
    if v_due < v_date then raise exception 'Jatuh tempo tidak boleh sebelum tanggal pembelian'; end if;
  else
    v_due := null;
  end if;

  -- Periksa semua baris dulu
  for x in select * from jsonb_array_elements(p_items) loop
    if coalesce(nullif(x->>'qty', '')::numeric, 0) <= 0 then raise exception 'Jumlah setiap baris harus lebih dari 0'; end if;
    if coalesce(nullif(x->>'buy_price', '')::numeric, 0) < 0 or coalesce(nullif(x->>'sell_price', '')::numeric, 0) < 0 then
      raise exception 'Harga tidak boleh minus';
    end if;
  end loop;

  -- 1. Baris lama: ubah jumlah / harga
  for x in select * from jsonb_array_elements(p_items) where nullif(value->>'id', '') is not null loop
    v_qty  := (x->>'qty')::numeric;
    v_buy  := coalesce(nullif(x->>'buy_price', '')::numeric, 0);
    v_sell := coalesce(nullif(x->>'sell_price', '')::numeric, 0);
    select * into v_pi from public.purchase_items where id = (x->>'id')::uuid and purchase_id = p_id for update;
    if not found then raise exception 'Baris pembelian tidak ditemukan. Muat ulang halaman lalu coba lagi.'; end if;
    if nullif(x->>'item_id', '') is not null and (x->>'item_id')::uuid <> v_pi.item_id then
      raise exception 'Barang di baris lama tidak bisa diganti. Hapus barisnya lalu tambahkan barang yang benar.';
    end if;
    v_keep := v_keep || v_pi.id;

    select * into v_b from public.stock_batches where purchase_item_id = v_pi.id for update;
    if found then
      v_used := v_b.qty_in - v_b.qty_remaining;
      if v_qty < v_used then
        select name into v_name from public.stock_items where id = v_pi.item_id;
        raise exception '% sudah keluar % dari gudang, jadi jumlah pembeliannya tidak boleh kurang dari itu', v_name, trim_scale(v_used);
      end if;
      update public.stock_batches
         set qty_in = v_qty, qty_remaining = qty_remaining + (v_qty - qty_in),
             buy_price  = case when v_buy  <> v_pi.buy_price  then v_buy  else buy_price  end,
             sell_price = case when v_sell <> v_pi.sell_price then v_sell else sell_price end
       where id = v_b.id;
      update public.stock_movements
         set qty = v_qty,
             unit_buy_price  = case when v_buy  <> v_pi.buy_price  then v_buy  else unit_buy_price  end,
             unit_sell_price = case when v_sell <> v_pi.sell_price then v_sell else unit_sell_price end
       where batch_id = v_b.id and movement_type = 'masuk_pembelian' and ref_table = 'purchases' and ref_id = p_id;
      if v_buy <> v_pi.buy_price then
        update public.stock_movements set unit_buy_price = v_buy where batch_id = v_b.id;  -- modal barang yang sudah keluar
      end if;
    end if;
    update public.purchase_items set qty = v_qty, qty_received = v_qty, buy_price = v_buy, sell_price = v_sell where id = v_pi.id;
  end loop;

  -- 2. Baris lama yang dihapus
  for v_pi in select * from public.purchase_items where purchase_id = p_id and not (id = any (v_keep)) loop
    if v_pi.from_stock_in then
      -- dari barang masuk Gudang: lepas dari nota, stoknya tetap
      perform public._unlink_stock_in(v_pi.id, p_id);
    else
      select * into v_b from public.stock_batches where purchase_item_id = v_pi.id for update;
      if found then
        if exists (select 1 from public.stock_movements where batch_id = v_b.id and movement_type <> 'masuk_pembelian')
           or exists (select 1 from public.work_order_items where batch_id = v_b.id)
           or exists (select 1 from public.estimate_items where batch_id = v_b.id)
           or exists (select 1 from public.invoice_items where batch_id = v_b.id) then
          select name into v_name from public.stock_items where id = v_pi.item_id;
          raise exception '% dari pembelian ini sudah pernah keluar dari gudang, jadi barisnya tidak bisa dihapus. Ubah jumlahnya saja.', v_name;
        end if;
        delete from public.stock_movements where batch_id = v_b.id;
        delete from public.stock_batches where id = v_b.id;
      end if;
    end if;
    delete from public.purchase_items where id = v_pi.id;
  end loop;

  -- 3. Baris baru: tarik barang masuk Gudang, atau batch stok baru
  for x in select * from jsonb_array_elements(p_items) where nullif(value->>'id', '') is null loop
    v_qty  := (x->>'qty')::numeric;
    v_buy  := coalesce(nullif(x->>'buy_price', '')::numeric, 0);
    v_sell := nullif(x->>'sell_price', '')::numeric;
    v_batch := nullif(x->>'batch_id', '')::uuid;
    v_item_id := nullif(x->>'item_id', '')::uuid;
    if v_batch is not null then
      select item_id into v_item_id from public.stock_batches where id = v_batch;
    end if;
    if v_item_id is null then raise exception 'Pilih barang di setiap baris'; end if;
    insert into public.purchase_items (purchase_id, item_id, qty, qty_received, buy_price, sell_price, from_stock_in)
    values (p_id, v_item_id, v_qty, v_qty, v_buy, coalesce(v_sell, 0), v_batch is not null)
    returning id into v_new;
    if v_batch is not null then
      perform public._link_stock_in(v_batch, v_p.branch_id, v_item_id, p_id, v_new, v_qty, v_buy, v_sell);
      update public.purchase_items pi set sell_price = b.sell_price from public.stock_batches b
       where pi.id = v_new and b.id = v_batch;
    else
      perform public.stock_in_internal(v_p.branch_id, v_item_id, v_qty, v_buy, coalesce(v_sell, 0),
                'masuk_pembelian', 'Pembelian ' || v_p.number, 'purchases', p_id, v_new);
    end if;
  end loop;

  -- 4. Kepala nota & total
  select coalesce(sum(line_total), 0) into v_sub from public.purchase_items where purchase_id = p_id;
  v_total := greatest(v_sub - v_disc, 0) + v_tax;
  update public.purchases
     set supplier_id = (p_header->>'supplier_id')::uuid, purchase_date = v_date,
         supplier_invoice_no = nullif(btrim(p_header->>'supplier_invoice_no'), ''),
         due_date = v_due, discount = v_disc, tax = v_tax, notes = nullif(btrim(p_header->>'notes'), ''),
         subtotal = v_sub, total = v_total
   where id = p_id;

  -- 5. Pembayaran
  select count(*), coalesce(sum(amount), 0) into v_pays, v_paid
    from public.purchase_payments where purchase_id = p_id and not is_cancelled;
  if v_p.payment_term = 'tunai' and v_pays = 1 and v_paid = v_p.total then
    -- Pembayaran tunai saat pembelian (lunas) mengikuti total & tanggal yang baru
    select id into v_pay from public.purchase_payments where purchase_id = p_id and not is_cancelled for update;
    if v_total > 0 then
      update public.purchase_payments
         set amount = v_total, paid_at = v_date,
             method = case when p_header ? 'pay_method' then coalesce(nullif(p_header->>'pay_method', ''), 'tunai')::public.payment_method else method end,
             bank_account_id = case when not (p_header ? 'pay_method') then bank_account_id
                                    when p_header->>'pay_method' = 'transfer' then nullif(p_header->>'bank_account_id', '')::uuid
                                    else null end
       where id = v_pay;
    else
      update public.purchase_payments set is_cancelled = true where id = v_pay;
    end if;
  elsif v_paid > v_total then
    raise exception 'Total baru (Rp %) lebih kecil dari yang sudah dibayar (Rp %). Ubah atau batalkan pembayarannya dulu.',
      replace(to_char(v_total, 'FM999,999,999,999'), ',', '.'), replace(to_char(v_paid, 'FM999,999,999,999'), ',', '.');
  end if;
  perform public.refresh_purchase_paid(p_id);
end $$;

-- ---------------------------------------------------------------------
-- 6. Batalkan pembelian: barang tarikan dari Gudang dilepas (stok tetap),
--    barang yang dibeli langsung di Pembelian dikeluarkan seperti sebelumnya.
-- ---------------------------------------------------------------------
create or replace function public.cancel_purchase(p_purchase uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare v_p public.purchases; b record; r record;
begin
  if not public.has_role('pemilik','finance','gudang') then raise exception 'Anda tidak punya akses untuk membatalkan pembelian'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'Isi alasan pembatalan'; end if;
  select * into v_p from public.purchases where id = p_purchase for update;
  if not found or not public.can_access_branch(v_p.branch_id) then raise exception 'Pembelian tidak ditemukan'; end if;
  if v_p.is_cancelled then raise exception 'Pembelian ini sudah dibatalkan'; end if;
  if v_p.payment_term = 'tempo' and exists (select 1 from public.purchase_payments where purchase_id = p_purchase and not is_cancelled) then
    raise exception 'Sudah ada pembayaran hutang. Batalkan pembayarannya dulu.';
  end if;
  if exists (select 1 from public.stock_batches sb join public.purchase_items pi on pi.id = sb.purchase_item_id
              where pi.purchase_id = p_purchase and not pi.from_stock_in and sb.qty_remaining < sb.qty_in) then
    raise exception 'Sebagian barang dari pembelian ini sudah terpakai, jadi tidak bisa dibatalkan. Catat retur ke supplier di menu Stok.';
  end if;
  for r in select id from public.purchase_items where purchase_id = p_purchase and from_stock_in loop
    perform public._unlink_stock_in(r.id, p_purchase);
  end loop;
  for b in select sb.id, sb.qty_remaining from public.stock_batches sb join public.purchase_items pi on pi.id = sb.purchase_item_id
            where pi.purchase_id = p_purchase and not pi.from_stock_in and sb.qty_remaining > 0 loop
    perform public.stock_out_internal(b.id, b.qty_remaining, 'keluar_penyesuaian', 'Pembatalan pembelian ' || v_p.number, 'purchases', p_purchase);
  end loop;
  update public.purchase_payments set is_cancelled = true where purchase_id = p_purchase;
  update public.purchases set is_cancelled = true, cancel_reason = btrim(p_reason), cancelled_at = now(), cancelled_by = auth.uid(),
         paid_amount = 0, pay_status = 'belum_bayar' where id = p_purchase;
end $$;

notify pgrst, 'reload schema';
