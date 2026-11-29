-- =====================================================================
-- 016 — Masukan Pemilik: kendaraan selesai, satuan barang, dan ubah data
--
--  1. Kendaraan yang sudah Selesai (menunggu diambil) tidak bisa dibuatkan
--     estimasi baru dan estimasinya tidak bisa dimasukkan ke work order.
--     Setelah kendaraan Diambil, estimasi baru bisa dibuat lagi (kunjungan baru).
--  2. Satuan barang gudang (pcs, set, liter, ...) bisa diisi saat barang masuk
--     dan pembelian: Pemilik, Kepala Bengkel, Finance, Gudang.
--  3. Data yang sudah tersimpan bisa diubah:
--     - barang masuk (stok awal / retur / penyesuaian) dan barang keluar
--       (Pemilik, Kepala Bengkel, Gudang)
--     - pembelian: supplier, tanggal, nota, jatuh tempo, diskon, pajak,
--       jumlah & harga barang, tambah / hapus baris (Pemilik, Finance, Gudang)
--     - pembayaran hutang supplier & pembayaran invoice (Pemilik, Finance)
--
-- Developer selalu punya semua akses Pemilik (lihat 012).
-- Jalankan SEKALI di Supabase SQL Editor setelah 015.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Kendaraan selesai: tidak bisa estimasi baru
-- ---------------------------------------------------------------------
-- Selesai = ada work order berstatus Selesai dan tidak ada work order yang masih dikerjakan.
create or replace function public.vehicle_is_finished(p_vehicle uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.work_orders where vehicle_id = p_vehicle and status = 'selesai')
     and not exists (select 1 from public.work_orders
                      where vehicle_id = p_vehicle and status in ('antri','dikerjakan','menunggu_sparepart'))
$$;

create or replace function public.tg_estimate_vehicle_finished() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_plate text;
begin
  -- Estimasi baru (bukan revisi), atau kendaraannya diganti
  if (tg_op = 'INSERT' and new.previous_id is null)
     or (tg_op = 'UPDATE' and new.vehicle_id is distinct from old.vehicle_id) then
    if new.vehicle_id is not null and public.vehicle_is_finished(new.vehicle_id) then
      select plate_number into v_plate from public.vehicles where id = new.vehicle_id;
      raise exception 'Kendaraan % sudah selesai dikerjakan (menunggu diambil), jadi tidak bisa dibuat estimasi baru. Jika masih ada pekerjaan, ubah status work order-nya kembali ke Dikerjakan.', v_plate;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists estimates_vehicle_finished on public.estimates;
create trigger estimates_vehicle_finished before insert or update of vehicle_id on public.estimates
  for each row execute function public.tg_estimate_vehicle_finished();

-- Masukkan estimasi ke work order: tolak bila kendaraannya sudah selesai, dan
-- estimasi baru tidak lagi ditempelkan ke work order yang sudah Selesai.
create or replace function public.apply_estimate_to_work_order(p_estimate_id uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_est public.estimates; v_wo uuid; v_parent uuid; v_plate text;
begin
  if not public.has_role('pemilik','kepala_bengkel') then
    raise exception 'Anda tidak punya akses untuk memasukkan estimasi ke work order';
  end if;
  select * into v_est from public.estimates where id = p_estimate_id;
  if not found or not public.can_access_branch(v_est.branch_id) then raise exception 'Estimasi tidak ditemukan'; end if;
  if v_est.status = 'ditolak' then raise exception 'Estimasi ini berstatus Ditolak'; end if;
  if not v_est.is_latest then raise exception 'Gunakan versi estimasi terbaru'; end if;

  v_wo := v_est.work_order_id;

  if v_wo is null and public.vehicle_is_finished(v_est.vehicle_id) then
    select plate_number into v_plate from public.vehicles where id = v_est.vehicle_id;
    raise exception 'Kendaraan % sudah selesai dikerjakan (menunggu diambil), jadi estimasi ini tidak bisa dimasukkan ke work order. Jika masih ada pekerjaan, ubah status work order-nya kembali ke Dikerjakan.', v_plate;
  end if;

  if v_wo is null and not v_est.is_additional then
    select w.id into v_wo from public.work_orders w
     where w.vehicle_id = v_est.vehicle_id and w.branch_id = v_est.branch_id
       and w.status in ('antri','dikerjakan','menunggu_sparepart')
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
-- 2. Satuan barang gudang (dipakai di barang masuk & pembelian)
-- ---------------------------------------------------------------------
create or replace function public.set_stock_item_unit(p_item uuid, p_unit text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('pemilik','kepala_bengkel','finance','gudang') then
    raise exception 'Anda tidak punya akses untuk mengubah satuan barang';
  end if;
  if coalesce(btrim(p_unit), '') = '' then raise exception 'Isi satuan barang, mis. pcs atau set'; end if;
  if length(btrim(p_unit)) > 20 then raise exception 'Satuan terlalu panjang (maksimal 20 huruf)'; end if;
  update public.stock_items set unit = btrim(p_unit), updated_at = now() where id = p_item;
  if not found then raise exception 'Barang gudang tidak ditemukan'; end if;
end $$;

-- ---------------------------------------------------------------------
-- 3a. Ubah barang masuk (stok awal / retur / penyesuaian). Barang dari
--     supplier diubah lewat pembelian (3c). Jumlah tidak boleh kurang dari
--     yang sudah keluar dari batch itu.
-- ---------------------------------------------------------------------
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
     or v_m.movement_type not in ('saldo_awal','masuk_retur','masuk_penyesuaian') then
    raise exception 'Hanya barang masuk (stok awal, retur, penyesuaian) yang bisa diubah di sini. Barang dari supplier diubah lewat menu Pembelian.';
  end if;
  if exists (select 1 from public.stock_movements
              where batch_id = v_m.batch_id and qty > 0 and id <> v_m.id and reversal_of is null) then
    raise exception 'Batch ini punya catatan masuk lain, jadi jumlahnya tidak bisa diubah di sini';
  end if;
  if coalesce(p_qty, 0) <= 0 then raise exception 'Jumlah masuk harus lebih dari 0'; end if;

  select * into v_b from public.stock_batches where id = v_m.batch_id for update;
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
-- 3b. Ubah barang keluar: jumlah, nopol tujuan, harga jual, keterangan.
--     Selisih jumlah diambil dari / dikembalikan ke batch yang sama.
--     p_sell kosong = harga jual tidak berubah.
-- ---------------------------------------------------------------------
create or replace function public.update_stock_out(
  p_movement uuid, p_qty numeric, p_wo uuid default null, p_sell numeric default null, p_notes text default null
) returns void
language plpgsql security definer set search_path = public as $$
declare v_m public.stock_movements; v_b public.stock_batches; v_wo public.work_orders; v_plate text; v_delta numeric; v_name text;
begin
  if not public.has_role('pemilik','kepala_bengkel','gudang') then
    raise exception 'Hanya Gudang, Kepala Bengkel, atau Pemilik yang bisa mengubah barang keluar';
  end if;
  select * into v_m from public.stock_movements where id = p_movement for update;
  if not found or not public.can_access_branch(v_m.branch_id) then raise exception 'Data barang keluar tidak ditemukan'; end if;
  if v_m.qty >= 0 or v_m.batch_id is null or v_m.reversal_of is not null
     or v_m.movement_type not in ('keluar_work_order','keluar_retur_supplier','keluar_rusak','keluar_penyesuaian')
     or coalesce(v_m.ref_table, '') = 'purchases' then
    raise exception 'Hanya barang keluar yang bisa diubah di sini';
  end if;
  if v_m.cancelled_at is not null then raise exception 'Barang keluar ini sudah dibatalkan'; end if;
  if coalesce(p_qty, 0) <= 0 then raise exception 'Jumlah keluar harus lebih dari 0'; end if;

  select * into v_b from public.stock_batches where id = v_m.batch_id for update;
  v_delta := p_qty + v_m.qty;  -- lebih dari 0 = tambahan barang keluar, kurang dari 0 = kembali ke batch
  if v_delta > v_b.qty_remaining then
    select name into v_name from public.stock_items where id = v_b.item_id;
    raise exception 'Stok % batch % tidak cukup: sisa %, tambahan %',
      v_name, coalesce(v_b.batch_code, '-'), trim_scale(v_b.qty_remaining), trim_scale(v_delta);
  end if;

  if v_m.movement_type = 'keluar_work_order' then
    select * into v_wo from public.work_orders where id = coalesce(p_wo, v_m.work_order_id);
    if not found or v_wo.branch_id <> v_m.branch_id then raise exception 'Work order tujuan tidak ditemukan'; end if;
    if v_wo.status = 'batal' then raise exception 'Work order % sudah dibatalkan', v_wo.number; end if;
    if p_sell is not null and p_sell < 0 then raise exception 'Harga jual tidak boleh minus'; end if;
    select plate_number into v_plate from public.vehicles where id = v_wo.vehicle_id;
    update public.stock_movements
       set qty = -p_qty, work_order_id = v_wo.id, ref_table = 'work_orders', ref_id = v_wo.id,
           unit_sell_price = coalesce(p_sell, unit_sell_price),
           notes = concat_ws(' · ', 'Ke ' || v_plate || ' (' || v_wo.number || ')', nullif(btrim(p_notes), ''))
     where id = p_movement;
  else
    if coalesce(btrim(p_notes), '') = '' then raise exception 'Isi keterangan barang keluar'; end if;
    update public.stock_movements set qty = -p_qty, notes = btrim(p_notes) where id = p_movement;
  end if;
  update public.stock_batches set qty_remaining = qty_remaining - v_delta where id = v_b.id;
end $$;

-- ---------------------------------------------------------------------
-- 3c. Ubah pembelian.
--     p_header: {supplier_id, purchase_date, supplier_invoice_no, due_date, discount, tax, notes,
--                pay_method?, bank_account_id?}   (cara bayar tunai/tempo tidak bisa diubah)
--     p_items : [{id?, item_id, qty, buy_price, sell_price}, ...]
--               id = baris lama (diubah), tanpa id = baris baru, baris lama yang tidak dikirim = dihapus.
--     - Jumlah tidak boleh kurang dari yang sudah keluar dari batchnya.
--     - Baris hanya bisa dihapus bila barangnya belum pernah keluar.
--     - Harga beli yang diubah ikut memperbarui modal barang yang sudah keluar (laporan laba).
--     - Harga jual yang diubah berlaku untuk barang keluar berikutnya.
--     - Tunai: pembayaran otomatis mengikuti total baru. Tempo: total tidak boleh di bawah yang sudah dibayar.
-- ---------------------------------------------------------------------
create or replace function public.update_purchase(p_id uuid, p_header jsonb, p_items jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_p public.purchases; v_pi public.purchase_items; v_b public.stock_batches; x jsonb;
  v_keep uuid[] := '{}'; v_new uuid; v_name text;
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

  -- 2. Baris lama yang dihapus: hanya bila barangnya belum pernah keluar
  for v_pi in select * from public.purchase_items where purchase_id = p_id and not (id = any (v_keep)) loop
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
    delete from public.purchase_items where id = v_pi.id;
  end loop;

  -- 3. Baris baru: batch stok baru
  for x in select * from jsonb_array_elements(p_items) where nullif(value->>'id', '') is null loop
    v_qty  := (x->>'qty')::numeric;
    v_buy  := coalesce(nullif(x->>'buy_price', '')::numeric, 0);
    v_sell := coalesce(nullif(x->>'sell_price', '')::numeric, 0);
    if nullif(x->>'item_id', '') is null then raise exception 'Pilih barang di setiap baris'; end if;
    insert into public.purchase_items (purchase_id, item_id, qty, qty_received, buy_price, sell_price)
    values (p_id, (x->>'item_id')::uuid, v_qty, v_qty, v_buy, v_sell)
    returning id into v_new;
    perform public.stock_in_internal(v_p.branch_id, (x->>'item_id')::uuid, v_qty, v_buy, v_sell,
              'masuk_pembelian', 'Pembelian ' || v_p.number, 'purchases', p_id, v_new);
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
-- 3d. Ubah pembayaran hutang supplier (Pemilik / Finance)
-- ---------------------------------------------------------------------
create or replace function public.update_purchase_payment(
  p_payment uuid, p_amount numeric, p_method public.payment_method,
  p_bank uuid default null, p_date date default null, p_notes text default null
) returns void
language plpgsql security definer set search_path = public as $$
declare v_pay public.purchase_payments; v_p public.purchases; v_other numeric;
begin
  if not public.has_role('pemilik','finance') then raise exception 'Hanya Finance atau Pemilik yang bisa mengubah pembayaran hutang'; end if;
  select * into v_pay from public.purchase_payments where id = p_payment for update;
  if not found then raise exception 'Pembayaran tidak ditemukan'; end if;
  select * into v_p from public.purchases where id = v_pay.purchase_id for update;
  if not public.can_access_branch(v_p.branch_id) then raise exception 'Pembayaran tidak ditemukan'; end if;
  if v_pay.is_cancelled then raise exception 'Pembayaran ini sudah dibatalkan'; end if;
  if v_p.is_cancelled then raise exception 'Pembelian ini sudah dibatalkan'; end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'Jumlah bayar harus lebih dari 0'; end if;
  select coalesce(sum(amount), 0) into v_other from public.purchase_payments
   where purchase_id = v_p.id and not is_cancelled and id <> p_payment;
  if p_amount > v_p.total - v_other then
    raise exception 'Jumlah bayar melebihi sisa hutang (paling banyak Rp %)', replace(to_char(v_p.total - v_other, 'FM999,999,999,999'), ',', '.');
  end if;
  if p_method = 'transfer' and p_bank is null then raise exception 'Pilih rekening untuk pembayaran transfer'; end if;
  update public.purchase_payments
     set amount = p_amount, method = p_method, bank_account_id = case when p_method = 'transfer' then p_bank end,
         paid_at = coalesce(p_date, paid_at), notes = nullif(btrim(p_notes), '')
   where id = p_payment;
  perform public.refresh_purchase_paid(v_p.id);
end $$;

-- ---------------------------------------------------------------------
-- 3e. Ubah pembayaran invoice (Pemilik / Finance)
-- ---------------------------------------------------------------------
create or replace function public.update_invoice_payment(
  p_payment uuid, p_amount numeric, p_method public.payment_method,
  p_bank uuid default null, p_date date default null, p_reference text default null, p_notes text default null
) returns void
language plpgsql security definer set search_path = public as $$
declare v_pay public.invoice_payments; v public.invoices; v_other numeric;
begin
  if not public.has_role('pemilik','finance') then raise exception 'Hanya Finance atau Pemilik yang bisa mengubah pembayaran'; end if;
  select * into v_pay from public.invoice_payments where id = p_payment for update;
  if not found then raise exception 'Pembayaran tidak ditemukan'; end if;
  select * into v from public.invoices where id = v_pay.invoice_id for update;
  if not public.can_access_branch(v.branch_id) then raise exception 'Pembayaran tidak ditemukan'; end if;
  if v_pay.is_cancelled then raise exception 'Pembayaran ini sudah dibatalkan'; end if;
  if v.status <> 'terbit' then raise exception 'Pembayaran hanya untuk invoice yang sudah terbit'; end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'Jumlah bayar harus lebih dari 0'; end if;
  select coalesce(sum(amount), 0) into v_other from public.invoice_payments
   where invoice_id = v.id and not is_cancelled and id <> p_payment;
  if p_amount > v.total - v_other then
    raise exception 'Jumlah bayar melebihi sisa tagihan (paling banyak Rp %)', replace(to_char(v.total - v_other, 'FM999,999,999,999'), ',', '.');
  end if;
  if p_method = 'transfer' and p_bank is null then raise exception 'Pilih rekening tujuan transfer'; end if;
  update public.invoice_payments
     set amount = p_amount, method = p_method, bank_account_id = case when p_method = 'transfer' then p_bank end,
         paid_at = coalesce(p_date, paid_at), reference = nullif(btrim(p_reference), ''), notes = nullif(btrim(p_notes), '')
   where id = p_payment;
  perform public.refresh_invoice_paid(v.id);
end $$;
