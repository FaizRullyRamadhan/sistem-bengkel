-- =====================================================================
-- 046 — Hapus paksa barang gudang, sparepart, jasa, dan supplier
--       (khusus Developer, untuk membersihkan data uji coba / dummy)
--
--  Melengkapi 045 (hapus paksa kendaraan & pelanggan).
--
--  Barang gudang — ikut terhapus:
--   - semua batch stok & riwayat barang masuk / keluar barang itu,
--   - baris barang itu di nota pembelian (total nota dihitung ulang; nota
--     yang jadi kosong ikut terhapus bersama pembayarannya).
--   Baris di work order / estimasi / invoice yang memakai barang itu TETAP
--   ADA (nama, jumlah, harga tidak berubah), hanya tautannya ke stok dilepas.
--   Akibat di laporan: modal sparepart/material barang itu di laporan laba
--   hilang (laba terlihat lebih besar), dan nota pembelian berkurang.
--
--  Supplier — ikut terhapus: semua nota pembelian dari supplier itu beserta
--   pembayarannya, dan batch stok dari nota tersebut (stok berkurang) beserta
--   riwayat masuk / keluarnya. Baris WO / estimasi / invoice tetap ada.
--   Akibat di laporan: hutang & pembelian ke supplier hilang, modal barang
--   dari batch itu di laporan laba hilang.
--
--  Sparepart (katalog) & jasa — baris estimasi / WO / invoice yang memakainya
--   TETAP ADA (nama & harga tidak berubah), hanya tautannya ke katalog
--   dilepas. Laporan tidak berubah.
--
-- Aman dijalankan ulang.
-- =====================================================================

-- Kumpulkan data yang ikut terhapus
create or replace function public._hapus_paksa_master_scope(p_table text, p_id uuid,
  out b_ids uuid[], out mv_ids uuid[], out pi_ids uuid[], out pu_ids uuid[])
language plpgsql stable security definer set search_path = public as $$
begin
  b_ids := '{}'; mv_ids := '{}'; pi_ids := '{}'; pu_ids := '{}';
  if p_table = 'stock_items' then
    select coalesce(array_agg(id), '{}') into pi_ids from public.purchase_items where item_id = p_id;
    select coalesce(array_agg(distinct purchase_id), '{}') into pu_ids from public.purchase_items where item_id = p_id;
    select coalesce(array_agg(id), '{}') into b_ids from public.stock_batches where item_id = p_id or purchase_item_id = any(pi_ids);
    select coalesce(array_agg(id), '{}') into mv_ids from public.stock_movements where item_id = p_id or batch_id = any(b_ids);
  elsif p_table = 'suppliers' then
    select coalesce(array_agg(id), '{}') into pu_ids from public.purchases where supplier_id = p_id;
    select coalesce(array_agg(id), '{}') into pi_ids from public.purchase_items where purchase_id = any(pu_ids);
    select coalesce(array_agg(id), '{}') into b_ids from public.stock_batches where purchase_item_id = any(pi_ids);
    select coalesce(array_agg(id), '{}') into mv_ids from public.stock_movements where batch_id = any(b_ids);
  end if;
  -- baris pembatalan yang menunjuk ke riwayat di atas
  select coalesce(array_agg(distinct id), '{}') into mv_ids from public.stock_movements
   where id = any(mv_ids) or reversal_of = any(mv_ids);
end $$;
revoke execute on function public._hapus_paksa_master_scope(text, uuid) from public, anon, authenticated;

-- Ringkasan apa saja yang akan terhapus (hanya membaca)
create or replace function public.cek_hapus_paksa_master(p_table text, p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s record; v_nama text; v_ikut jsonb := '[]'; v_lepas jsonb := '[]'; v_n bigint; v_txt text; v_col text;
begin
  if not public.is_developer() then raise exception 'Hapus paksa hanya untuk akun Developer'; end if;
  if p_table not in ('stock_items','parts','services','suppliers') then raise exception 'Hapus paksa tidak tersedia untuk data ini'; end if;
  execute format('select %s from public.%I where id = $1',
    case when p_table in ('stock_items','parts') then 'code || '' · '' || name' else 'name' end, p_table) into v_nama using p_id;
  if v_nama is null then raise exception 'Data tidak ditemukan (mungkin sudah dihapus)'; end if;

  s := public._hapus_paksa_master_scope(p_table, p_id);

  if cardinality(s.pu_ids) > 0 then
    if p_table = 'suppliers' then
      select string_agg(number, ', ' order by number) into v_txt from public.purchases where id = any(s.pu_ids);
      v_ikut := v_ikut || jsonb_build_object('label', 'Nota pembelian', 'n', cardinality(s.pu_ids), 'detail', v_txt);
      select count(*) into v_n from public.purchase_payments where purchase_id = any(s.pu_ids);
      if v_n > 0 then v_ikut := v_ikut || jsonb_build_object('label', 'Pembayaran pembelian (hutang)', 'n', v_n); end if;
    else
      select string_agg(number, ', ' order by number) into v_txt from public.purchases where id = any(s.pu_ids);
      v_ikut := v_ikut || jsonb_build_object('label', 'Baris di nota pembelian (total nota dihitung ulang; nota yang jadi kosong ikut terhapus bersama pembayarannya)',
                                             'n', cardinality(s.pi_ids), 'detail', v_txt);
    end if;
  end if;
  if cardinality(s.b_ids) > 0 then
    select coalesce(sum(qty_remaining), 0) into v_n from public.stock_batches where id = any(s.b_ids);
    v_ikut := v_ikut || jsonb_build_object('label', 'Batch stok', 'n', cardinality(s.b_ids), 'detail', 'sisa stok ' || v_n || ' ikut hilang');
  end if;
  if cardinality(s.mv_ids) > 0 then
    select count(*) filter (where qty < 0 and work_order_id is not null) into v_n from public.stock_movements where id = any(s.mv_ids);
    v_ikut := v_ikut || jsonb_build_object('label', 'Riwayat barang masuk / keluar', 'n', cardinality(s.mv_ids),
      'detail', case when v_n > 0 then v_n || ' di antaranya barang keluar ke work order: modalnya hilang dari laporan laba' end);
  end if;

  -- Baris estimasi / WO / invoice yang tetap ada, tautannya dilepas
  v_col := case p_table when 'parts' then 'part_id' when 'services' then 'service_id' end;
  if v_col is not null then
    execute format('select (select count(*) from public.estimate_items where %1$I = $1) + (select count(*) from public.work_order_items where %1$I = $1)
                         + (select count(*) from public.invoice_items where %1$I = $1)', v_col) into v_n using p_id;
    if p_table = 'services' then
      v_n := v_n + (select count(*) from public.wo_jasa where service_id = p_id);
    end if;
  else
    select (select count(*) from public.estimate_items where batch_id = any(s.b_ids))
         + (select count(*) from public.work_order_items where batch_id = any(s.b_ids) or stock_movement_id = any(s.mv_ids))
         + (select count(*) from public.invoice_items where batch_id = any(s.b_ids)) into v_n;
  end if;
  if v_n > 0 then
    v_lepas := v_lepas || jsonb_build_object('label', 'Baris di estimasi / work order / invoice (tetap ada, nama & harga tidak berubah, tautannya dilepas)', 'n', v_n);
  end if;

  return jsonb_build_object('boleh', true, 'nama', v_nama, 'blokir', '[]'::jsonb, 'ikut', v_ikut, 'lepas', v_lepas);
end $$;
grant execute on function public.cek_hapus_paksa_master(text, uuid) to authenticated;

-- Hapus paksa. p_konfirmasi harus sama dengan kode/nama yang ditampilkan (huruf besar-kecil & spasi diabaikan).
create or replace function public.hapus_paksa_master(p_table text, p_id uuid, p_konfirmasi text) returns void
language plpgsql security definer set search_path = public as $$
declare v_cek jsonb; s record;
begin
  v_cek := public.cek_hapus_paksa_master(p_table, p_id);
  if upper(regexp_replace(coalesce(p_konfirmasi, ''), '\s', '', 'g')) <> upper(regexp_replace(v_cek->>'nama', '\s', '', 'g')) then
    raise exception 'Konfirmasi tidak cocok. Ketik persis: %', v_cek->>'nama';
  end if;
  s := public._hapus_paksa_master_scope(p_table, p_id);

  -- 1. Lepas tautan di baris estimasi / WO / invoice. Kunci "estimasi bukan draf" dan
  --    "WO sudah diinvoice" dimatikan sebentar (hanya di dalam transaksi ini).
  alter table public.estimate_items disable trigger estimate_items_lock;
  alter table public.work_order_items disable trigger work_order_items_invoice_lock;
  if p_table = 'parts' then
    update public.estimate_items   set part_id = null where part_id = p_id;
    update public.work_order_items set part_id = null where part_id = p_id;
    update public.invoice_items    set part_id = null where part_id = p_id;
  elsif p_table = 'services' then
    update public.estimate_items   set service_id = null where service_id = p_id;
    update public.work_order_items set service_id = null where service_id = p_id;
    update public.invoice_items    set service_id = null where service_id = p_id;
  else
    update public.estimate_items   set batch_id = null where batch_id = any(s.b_ids);
    update public.invoice_items    set batch_id = null where batch_id = any(s.b_ids);
    update public.work_order_items set batch_id = case when batch_id = any(s.b_ids) then null else batch_id end,
                                       stock_movement_id = case when stock_movement_id = any(s.mv_ids) then null else stock_movement_id end
     where batch_id = any(s.b_ids) or stock_movement_id = any(s.mv_ids);
  end if;
  alter table public.estimate_items enable trigger estimate_items_lock;
  alter table public.work_order_items enable trigger work_order_items_invoice_lock;

  -- 2. Riwayat stok & batch
  delete from public.stock_movements where id = any(s.mv_ids);
  delete from public.stock_batches where id = any(s.b_ids);

  -- 3. Pembelian
  if p_table = 'suppliers' then
    delete from public.purchase_payments where purchase_id = any(s.pu_ids);
    delete from public.purchases where id = any(s.pu_ids);
  elsif p_table = 'stock_items' then
    delete from public.purchase_items where id = any(s.pi_ids);
    -- nota yang jadi kosong ikut dihapus
    delete from public.purchase_payments where purchase_id = any(s.pu_ids)
       and not exists (select 1 from public.purchase_items x where x.purchase_id = purchase_payments.purchase_id);
    delete from public.purchases p where p.id = any(s.pu_ids)
       and not exists (select 1 from public.purchase_items x where x.purchase_id = p.id);
    -- nota yang masih punya barang lain: hitung ulang total & status bayar
    update public.purchases p set subtotal = x.sub, total = greatest(x.sub - p.discount, 0) + p.tax
      from (select purchase_id, coalesce(sum(line_total), 0) as sub from public.purchase_items
             where purchase_id = any(s.pu_ids) group by purchase_id) x
     where p.id = x.purchase_id;
    update public.purchases set pay_status = case when paid_amount >= total then 'lunas'
                                                  when paid_amount > 0 then 'sebagian' else 'belum_bayar' end::public.pay_status
     where id = any(s.pu_ids);
  end if;

  -- 4. Data itu sendiri
  execute format('delete from public.%I where id = $1', p_table) using p_id;
end $$;
grant execute on function public.hapus_paksa_master(text, uuid, text) to authenticated;
