-- =====================================================================
--  PEMBARUAN 007 — Supplier, pembelian, hutang supplier (Minggu 2, hari 9)
--  - Pembelian = mencatat nota dari supplier. Setiap baris otomatis menjadi
--    batch stok baru dengan harga beli & harga jualnya sendiri.
--  - Tunai (langsung lunas) atau tempo (jatuh tempo + cicilan).
--  - Daftar rekening bank (dipakai juga untuk invoice).
--  - Pembelian yang salah input bisa dibatalkan selama stoknya belum
--    terpakai dan belum ada pembayaran.
--  Jalankan SEKALI di Supabase (setelah 006): SQL Editor > New query > tempel > Run.
-- =====================================================================

-- 1. Rekening bank: tambah cabang bank, rekening utama, urutan
alter table public.bank_accounts
  add column if not exists bank_branch text,
  add column if not exists is_default  boolean not null default false,
  add column if not exists sort_order  int not null default 0;

-- 2. Pembelian: status aktif/batal, nomor PB/... (nota pembelian, bukan PO formal)
alter table public.purchases
  add column if not exists is_cancelled  boolean not null default false,
  add column if not exists cancel_reason text,
  add column if not exists cancelled_at  timestamptz,
  add column if not exists cancelled_by  uuid references auth.users(id);

drop trigger if exists purchases_number on public.purchases;
create trigger purchases_number before insert on public.purchases
  for each row execute function public.tg_assign_number('PB');

alter table public.purchase_payments
  add column if not exists is_cancelled boolean not null default false;

-- 3. Status bayar dihitung ulang dari pembayaran
create or replace function public.refresh_purchase_paid(p_purchase uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_paid numeric; v_total numeric;
begin
  select coalesce(sum(amount), 0) into v_paid from public.purchase_payments
   where purchase_id = p_purchase and not is_cancelled;
  select total into v_total from public.purchases where id = p_purchase;
  update public.purchases
     set paid_amount = v_paid,
         pay_status  = case when v_paid <= 0 then 'belum_bayar'::public.pay_status
                            when v_paid >= v_total then 'lunas'::public.pay_status
                            else 'sebagian'::public.pay_status end
   where id = p_purchase;
end $$;
revoke execute on function public.refresh_purchase_paid(uuid) from public, anon, authenticated;

-- 4. Simpan pembelian (header + baris) dalam satu transaksi.
--    p_header: {supplier_id, purchase_date, supplier_invoice_no, payment_term, due_date,
--               discount, tax, notes, pay_method, bank_account_id}
--    p_items : [{part_id, qty, buy_price, sell_price}, ...]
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
  if jsonb_array_length(coalesce(p_items, '[]'::jsonb)) = 0 then raise exception 'Isi minimal satu sparepart'; end if;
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
    insert into public.purchase_items (purchase_id, part_id, qty, qty_received, buy_price, sell_price)
    values (v_id, (x->>'part_id')::uuid, (x->>'qty')::numeric, (x->>'qty')::numeric,
            coalesce(nullif(x->>'buy_price', '')::numeric, 0), coalesce(nullif(x->>'sell_price', '')::numeric, 0))
    returning id into v_item;
    perform public.stock_in_internal(v_branch, (x->>'part_id')::uuid, (x->>'qty')::numeric,
              coalesce(nullif(x->>'buy_price', '')::numeric, 0), coalesce(nullif(x->>'sell_price', '')::numeric, 0),
              'masuk_pembelian', 'Pembelian ' || v_no, 'purchases', v_id, v_item);
  end loop;

  select coalesce(sum(line_total), 0) into v_sub from public.purchase_items where purchase_id = v_id;
  v_total := greatest(v_sub - v_disc, 0) + v_tax;
  update public.purchases set subtotal = v_sub, total = v_total where id = v_id;

  -- Tunai: langsung dicatat lunas
  if v_term = 'tunai' and v_total > 0 then
    insert into public.purchase_payments (purchase_id, paid_at, amount, method, bank_account_id, notes)
    values (v_id, v_date, v_total, coalesce(nullif(p_header->>'pay_method', ''), 'tunai')::public.payment_method,
            nullif(p_header->>'bank_account_id', '')::uuid, 'Dibayar saat pembelian');
  end if;
  perform public.refresh_purchase_paid(v_id);
  return v_id;
end $$;

-- 5. Bayar hutang (boleh dicicil). Hanya Finance & Pemilik.
create or replace function public.pay_purchase(
  p_purchase uuid, p_amount numeric, p_method public.payment_method,
  p_bank uuid default null, p_date date default null, p_notes text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_p public.purchases; v_id uuid;
begin
  if not public.has_role('pemilik','finance') then raise exception 'Hanya Finance atau Pemilik yang bisa mencatat pembayaran hutang'; end if;
  select * into v_p from public.purchases where id = p_purchase for update;
  if not found or not public.can_access_branch(v_p.branch_id) then raise exception 'Pembelian tidak ditemukan'; end if;
  if v_p.is_cancelled then raise exception 'Pembelian ini sudah dibatalkan'; end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'Jumlah bayar harus lebih dari 0'; end if;
  if p_amount > v_p.total - v_p.paid_amount then
    raise exception 'Jumlah bayar melebihi sisa hutang (sisa Rp %)', replace(to_char(v_p.total - v_p.paid_amount, 'FM999,999,999,999'), ',', '.');
  end if;
  if p_method = 'transfer' and p_bank is null then raise exception 'Pilih rekening untuk pembayaran transfer'; end if;
  insert into public.purchase_payments (purchase_id, paid_at, amount, method, bank_account_id, notes)
  values (p_purchase, coalesce(p_date, (now() at time zone 'Asia/Jakarta')::date), p_amount, p_method, p_bank, nullif(btrim(p_notes), ''))
  returning id into v_id;
  perform public.refresh_purchase_paid(p_purchase);
  return v_id;
end $$;

-- Batalkan satu pembayaran hutang yang salah input (jejak tetap tersimpan).
create or replace function public.cancel_purchase_payment(p_payment uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_purchase uuid; v_branch uuid;
begin
  if not public.has_role('pemilik','finance') then raise exception 'Hanya Finance atau Pemilik yang bisa membatalkan pembayaran'; end if;
  select pp.purchase_id, p.branch_id into v_purchase, v_branch
    from public.purchase_payments pp join public.purchases p on p.id = pp.purchase_id where pp.id = p_payment;
  if v_purchase is null or not public.can_access_branch(v_branch) then raise exception 'Pembayaran tidak ditemukan'; end if;
  update public.purchase_payments set is_cancelled = true where id = p_payment;
  perform public.refresh_purchase_paid(v_purchase);
end $$;

-- 6. Batalkan pembelian: hanya jika stok dari pembelian ini belum terpakai dan belum ada pembayaran
--    (pembayaran tunai otomatis ikut dibatalkan).
create or replace function public.cancel_purchase(p_purchase uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare v_p public.purchases; b record;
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
              where pi.purchase_id = p_purchase and sb.qty_remaining < sb.qty_in) then
    raise exception 'Sebagian barang dari pembelian ini sudah terpakai, jadi tidak bisa dibatalkan. Catat retur ke supplier di menu Stok.';
  end if;
  for b in select sb.id, sb.qty_remaining from public.stock_batches sb join public.purchase_items pi on pi.id = sb.purchase_item_id
            where pi.purchase_id = p_purchase and sb.qty_remaining > 0 loop
    perform public.stock_out_internal(b.id, b.qty_remaining, 'keluar_penyesuaian', 'Pembatalan pembelian ' || v_p.number, 'purchases', p_purchase);
  end loop;
  update public.purchase_payments set is_cancelled = true where purchase_id = p_purchase;
  update public.purchases set is_cancelled = true, cancel_reason = btrim(p_reason), cancelled_at = now(), cancelled_by = auth.uid(),
         paid_amount = 0, pay_status = 'belum_bayar' where id = p_purchase;
end $$;

-- 7. Pembelian & pembayaran hanya lewat fungsi di atas (lihat tetap seperti sebelumnya).
drop policy if exists purchases_write on public.purchases;
drop policy if exists purchase_items_write on public.purchase_items;
drop policy if exists purchase_payments_insert on public.purchase_payments;

-- Finance boleh mengatur daftar rekening bank (bersama Pemilik).
drop policy if exists bank_accounts_write on public.bank_accounts;
create policy bank_accounts_write on public.bank_accounts for all to authenticated
  using (public.has_role('pemilik','finance') and public.can_access_branch(branch_id))
  with check (public.has_role('pemilik','finance') and public.can_access_branch(branch_id));

create index if not exists purchases_supplier_idx on public.purchases (supplier_id);
create index if not exists purchases_due_idx on public.purchases (branch_id, pay_status, due_date);
