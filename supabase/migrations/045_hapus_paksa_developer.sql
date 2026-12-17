-- =====================================================================
-- 045 — Hapus paksa kendaraan / pelanggan beserta semua transaksinya
--       (khusus Developer, untuk membersihkan data uji coba / dummy)
--
--  Hapus biasa (044) menolak data yang sudah punya transaksi supaya laporan
--  keuangan aman. Untuk data dummy, Developer bisa memakai "Hapus paksa":
--  kendaraan / pelanggan dihapus BERSAMA semua work order, estimasi,
--  invoice, pembayaran invoice, biaya jasa, dan barang keluar yang terkait.
--  Stok barang yang pernah dikeluarkan ke work order tersebut dikembalikan
--  ke batch asalnya.
--
--  cek_hapus_paksa() hanya membaca dan menampilkan apa saja yang akan
--  terhapus. hapus_paksa() menghapus, dan wajib diberi konfirmasi berupa
--  nopol / nama yang diketik persis.
--
--  Pelanggan yang dipakai sebagai asuransi / pihak tertagih di transaksi
--  pelanggan lain tidak bisa dihapus paksa (supaya data asli tidak ikut
--  berubah). Kendaraan lain yang diasuransikan di pelanggan ini dilepas
--  asuransinya.
--
-- Aman dijalankan ulang.
-- =====================================================================

-- Kumpulkan id semua data yang akan ikut terhapus
create or replace function public._hapus_paksa_scope(p_table text, p_id uuid,
  out v_ids uuid[], out wo_ids uuid[], out est_ids uuid[], out inv_ids uuid[], out mv_ids uuid[])
language plpgsql stable security definer set search_path = public as $$
declare v_cust uuid; n int;
begin
  if p_table = 'vehicles' then
    v_ids := array[p_id];
  else
    v_cust := p_id;
    select coalesce(array_agg(id), '{}') into v_ids from public.vehicles where customer_id = p_id;
  end if;

  select coalesce(array_agg(id), '{}') into wo_ids from public.work_orders
   where vehicle_id = any(v_ids) or customer_id = v_cust;
  -- work order tambahan yang menginduk ke work order di atas
  loop
    n := cardinality(wo_ids);
    select coalesce(array_agg(distinct id), '{}') into wo_ids from public.work_orders
     where id = any(wo_ids) or parent_work_order_id = any(wo_ids);
    exit when cardinality(wo_ids) = n;
  end loop;

  select coalesce(array_agg(id), '{}') into est_ids from public.estimates
   where vehicle_id = any(v_ids) or customer_id = v_cust
      or work_order_id = any(wo_ids) or parent_work_order_id = any(wo_ids);
  loop
    n := cardinality(est_ids);
    select coalesce(array_agg(distinct id), '{}') into est_ids from public.estimates
     where id = any(est_ids) or previous_id = any(est_ids);
    exit when cardinality(est_ids) = n;
  end loop;

  select coalesce(array_agg(id), '{}') into inv_ids from public.invoices i
   where i.vehicle_id = any(v_ids) or i.customer_id = v_cust or i.work_order_id = any(wo_ids)
      or exists (select 1 from public.invoice_work_orders x where x.invoice_id = i.id and x.work_order_id = any(wo_ids))
      or exists (select 1 from public.invoice_items x where x.invoice_id = i.id and x.work_order_id = any(wo_ids));
  loop
    n := cardinality(inv_ids);
    select coalesce(array_agg(distinct id), '{}') into inv_ids from public.invoices
     where id = any(inv_ids) or related_invoice_id = any(inv_ids);
    exit when cardinality(inv_ids) = n;
  end loop;

  select coalesce(array_agg(id), '{}') into mv_ids from public.stock_movements
   where work_order_id = any(wo_ids)
      or reversal_of in (select id from public.stock_movements where work_order_id = any(wo_ids));
end $$;
revoke execute on function public._hapus_paksa_scope(text, uuid) from public, anon, authenticated;

-- Ringkasan apa saja yang akan terhapus (hanya membaca)
create or replace function public.cek_hapus_paksa(p_table text, p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s record; v_nama text; v_blokir jsonb := '[]'; v_ikut jsonb := '[]'; v_lepas jsonb := '[]'; v_n bigint; v_txt text;
begin
  if not public.is_developer() then raise exception 'Hapus paksa hanya untuk akun Developer'; end if;
  if p_table not in ('vehicles','customers') then raise exception 'Hapus paksa hanya untuk kendaraan dan pelanggan'; end if;
  if p_table = 'vehicles' then select plate_number into v_nama from public.vehicles where id = p_id;
  else select name into v_nama from public.customers where id = p_id; end if;
  if v_nama is null then raise exception 'Data tidak ditemukan (mungkin sudah dihapus)'; end if;

  s := public._hapus_paksa_scope(p_table, p_id);

  if p_table = 'customers' then
    select count(*) into v_n from (
      select id from public.work_orders where insurer_id = p_id and not (id = any(s.wo_ids))
      union all select id from public.estimates where insurer_id = p_id and not (id = any(s.est_ids))
      union all select id from public.invoices where bill_to_id = p_id and not (id = any(s.inv_ids))) x;
    if v_n > 0 then
      v_blokir := v_blokir || jsonb_build_object('label', 'Dipakai sebagai asuransi / pihak tertagih di transaksi pelanggan lain', 'n', v_n);
    end if;
    select count(*) into v_n from public.vehicles where insurer_id = p_id and not (id = any(s.v_ids));
    if v_n > 0 then v_lepas := v_lepas || jsonb_build_object('label', 'Kendaraan lain yang diasuransikan di sini (asuransinya dikosongkan)', 'n', v_n); end if;
    if cardinality(s.v_ids) > 0 then
      select string_agg(plate_number, ', ' order by plate_number) into v_txt from public.vehicles where id = any(s.v_ids);
      v_ikut := v_ikut || jsonb_build_object('label', 'Kendaraan', 'n', cardinality(s.v_ids), 'detail', v_txt);
    end if;
  end if;

  if cardinality(s.wo_ids) > 0 then
    select string_agg(coalesce(number, '-'), ', ' order by number) into v_txt from public.work_orders where id = any(s.wo_ids);
    v_ikut := v_ikut || jsonb_build_object('label', 'Work order', 'n', cardinality(s.wo_ids), 'detail', v_txt);
  end if;
  if cardinality(s.est_ids) > 0 then
    v_ikut := v_ikut || jsonb_build_object('label', 'Estimasi (termasuk revisi)', 'n', cardinality(s.est_ids));
  end if;
  if cardinality(s.inv_ids) > 0 then
    select string_agg(coalesce(number, 'draf'), ', ' order by number) into v_txt from public.invoices where id = any(s.inv_ids);
    v_ikut := v_ikut || jsonb_build_object('label', 'Invoice', 'n', cardinality(s.inv_ids), 'detail', v_txt);
    select count(*) into v_n from public.invoice_payments where invoice_id = any(s.inv_ids);
    if v_n > 0 then v_ikut := v_ikut || jsonb_build_object('label', 'Pembayaran invoice', 'n', v_n); end if;
  end if;
  select count(*) into v_n from public.wo_jasa where work_order_id = any(s.wo_ids);
  if v_n > 0 then v_ikut := v_ikut || jsonb_build_object('label', 'Biaya jasa (omzet)', 'n', v_n); end if;
  if cardinality(s.mv_ids) > 0 then
    v_ikut := v_ikut || jsonb_build_object('label', 'Riwayat barang keluar (stoknya dikembalikan ke gudang)', 'n', cardinality(s.mv_ids));
  end if;

  return jsonb_build_object('boleh', jsonb_array_length(v_blokir) = 0, 'nama', v_nama,
                            'blokir', v_blokir, 'ikut', v_ikut, 'lepas', v_lepas);
end $$;
grant execute on function public.cek_hapus_paksa(text, uuid) to authenticated;

-- Hapus paksa. p_konfirmasi harus sama dengan nopol / nama (huruf besar-kecil & spasi diabaikan).
create or replace function public.hapus_paksa(p_table text, p_id uuid, p_konfirmasi text) returns void
language plpgsql security definer set search_path = public as $$
declare v_cek jsonb; s record;
begin
  v_cek := public.cek_hapus_paksa(p_table, p_id);
  if upper(regexp_replace(coalesce(p_konfirmasi, ''), '\s', '', 'g')) <> upper(regexp_replace(v_cek->>'nama', '\s', '', 'g')) then
    raise exception 'Konfirmasi tidak cocok. Ketik persis: %', v_cek->>'nama';
  end if;
  if not (v_cek->>'boleh')::boolean then
    raise exception 'Tidak bisa dihapus paksa: %', (select string_agg(b->>'label', ', ') from jsonb_array_elements(v_cek->'blokir') b);
  end if;

  s := public._hapus_paksa_scope(p_table, p_id);

  -- 1. Invoice & pembayarannya (baris invoice ikut terhapus otomatis)
  update public.invoices set related_invoice_id = null where related_invoice_id = any(s.inv_ids) and not (id = any(s.inv_ids));
  delete from public.invoice_payments where invoice_id = any(s.inv_ids);
  delete from public.invoices where id = any(s.inv_ids);

  -- 2. Estimasi (baris estimasi ikut terhapus otomatis)
  delete from public.estimates where id = any(s.est_ids);

  -- 3. Barang keluar: kembalikan stok ke batch asalnya, lalu hapus riwayatnya
  update public.stock_batches b set qty_remaining = b.qty_remaining - x.qty
    from (select batch_id, sum(qty) as qty from public.stock_movements
           where id = any(s.mv_ids) and batch_id is not null group by batch_id) x
   where b.id = x.batch_id;
  delete from public.work_order_items where work_order_id = any(s.wo_ids);
  update public.work_order_items set stock_movement_id = null where stock_movement_id = any(s.mv_ids);
  delete from public.stock_movements where id = any(s.mv_ids);

  -- 4. Work order (mekanik & biaya jasa ikut terhapus otomatis)
  delete from public.work_orders where id = any(s.wo_ids);

  -- 5. Kendaraan & pelanggan
  if p_table = 'customers' then
    update public.vehicles set insurer_id = null, insured_name = null where insurer_id = p_id and not (id = any(s.v_ids));
  end if;
  delete from public.vehicles where id = any(s.v_ids);
  if p_table = 'customers' then
    delete from public.customers where id = p_id;
  end if;
end $$;
grant execute on function public.hapus_paksa(text, uuid, text) to authenticated;
