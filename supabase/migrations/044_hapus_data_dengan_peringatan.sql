-- =====================================================================
-- 044 — Hapus data master dengan peringatan
--
--  Pelanggan, kendaraan, sparepart (katalog), jasa, supplier, dan barang
--  gudang sekarang bisa dihapus dari aplikasi. Sebelum menghapus, aplikasi
--  memanggil cek_hapus() untuk menampilkan peringatan: apa saja yang ikut
--  terhapus, dan data apa yang masih memakai data ini.
--
--  Aturan supaya riwayat & keuangan tetap aman:
--   - Data yang sudah dipakai di transaksi (work order, estimasi, invoice,
--     pembelian, riwayat stok) TIDAK bisa dihapus. Aplikasi menampilkan
--     daftarnya. Untuk sparepart, jasa, supplier, dan barang gudang ada
--     pilihan "Nonaktifkan" supaya tidak muncul lagi tanpa menghapus riwayat.
--   - Pelanggan: kendaraan miliknya yang belum punya riwayat ikut terhapus.
--     Kendaraan lain yang memakai pelanggan ini sebagai asuransi dilepas
--     (asuransinya dikosongkan).
--   - Jasa: biaya jasa (omzet) yang memakai jasa ini tetap ada, hanya
--     tautannya ke daftar jasa dilepas.
--   - Hanya Pemilik (dan Developer) yang boleh menghapus.
--
--  Pengecekan memakai foreign key yang ada di database, jadi tabel baru
--  yang memakai data ini otomatis ikut dicek.
--
-- Aman dijalankan ulang.
-- =====================================================================

-- Label yang mudah dibaca untuk tabel yang memakai data master
create or replace function public._hapus_label(p_table text, p_column text) returns text
language sql immutable as $$
  select case p_table
    when 'work_orders'      then 'Work order'
    when 'estimates'        then 'Estimasi'
    when 'estimate_items'   then 'Baris estimasi'
    when 'invoices'         then 'Invoice'
    when 'invoice_items'    then 'Baris invoice'
    when 'work_order_items' then 'Barang / jasa di work order'
    when 'wo_jasa'          then 'Biaya jasa (omzet)'
    when 'stock_batches'    then 'Batch stok'
    when 'stock_movements'  then 'Riwayat barang masuk / keluar'
    when 'purchases'        then 'Pembelian'
    when 'purchase_items'   then 'Barang di pembelian'
    when 'vehicles'         then case p_column when 'insurer_id' then 'Kendaraan yang diasuransikan di sini' else 'Kendaraan' end
    else initcap(replace(p_table, '_', ' '))
  end
$$;

-- Hitung baris di tabel lain yang memakai satu data (lewat foreign key)
create or replace function public._hapus_ref_counts(p_table text, p_id uuid)
returns table(ref_table text, ref_column text, del_action text, n bigint)
language plpgsql stable security definer set search_path = public as $$
declare r record; v_n bigint;
begin
  for r in
    select c.conrelid::regclass as tbl, cl.relname::text as tname, a.attname::text as col, c.confdeltype::text as act
      from pg_constraint c
      join pg_class cl on cl.oid = c.conrelid
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
     where c.contype = 'f'
       and c.confrelid = ('public.' || p_table)::regclass
       and array_length(c.conkey, 1) = 1
  loop
    execute format('select count(*) from %s where %I = $1', r.tbl, r.col) into v_n using p_id;
    if v_n > 0 then
      ref_table := r.tname; ref_column := r.col; del_action := r.act; n := v_n;
      return next;
    end if;
  end loop;
end $$;
revoke execute on function public._hapus_ref_counts(text, uuid) from public, anon, authenticated;

-- Pemeriksaan sebelum menghapus. Hasil:
-- { boleh, nama, blokir:[{label,n}], ikut:[{label,n,detail}], lepas:[{label,n}], bisa_nonaktif, aktif }
create or replace function public.cek_hapus(p_table text, p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_nama text; v_aktif boolean; v_has_active boolean;
  v_blokir jsonb := '[]'; v_ikut jsonb := '[]'; v_lepas jsonb := '[]';
  r record; v record; v_veh_ok text[] := '{}'; v_veh_bad text[] := '{}';
begin
  if p_table not in ('customers','vehicles','parts','services','suppliers','stock_items') then
    raise exception 'Data jenis ini tidak bisa dihapus dari aplikasi';
  end if;
  if not public.has_role('pemilik') then
    raise exception 'Hanya Pemilik yang bisa menghapus data';
  end if;

  execute format('select %s from public.%I where id = $1',
    case p_table when 'vehicles' then 'plate_number' when 'stock_items' then 'code || '' · '' || name'
                 when 'parts' then 'code || '' · '' || name' else 'name' end, p_table)
    into v_nama using p_id;
  if v_nama is null then raise exception 'Data tidak ditemukan (mungkin sudah dihapus)'; end if;

  v_has_active := exists (select 1 from information_schema.columns
                           where table_schema = 'public' and table_name = p_table and column_name = 'is_active');
  if v_has_active then
    execute format('select is_active from public.%I where id = $1', p_table) into v_aktif using p_id;
  end if;

  for r in
    select public._hapus_label(c.ref_table, c.ref_column) as label, c.ref_table, c.ref_column, c.del_action, sum(c.n) as n
      from public._hapus_ref_counts(p_table, p_id) c
     group by 1, 2, 3, 4
  loop
    if p_table = 'customers' and r.ref_table = 'vehicles' and r.ref_column = 'customer_id' then
      -- Kendaraan milik pelanggan: ikut terhapus bila belum punya riwayat
      for v in select id, plate_number from public.vehicles where customer_id = p_id order by plate_number loop
        if exists (select 1 from public._hapus_ref_counts('vehicles', v.id) x where x.del_action not in ('c','n')
                     and not (x.ref_table = 'vehicles')) then
          v_veh_bad := v_veh_bad || v.plate_number;
        else
          v_veh_ok := v_veh_ok || v.plate_number;
        end if;
      end loop;
      if cardinality(v_veh_ok) > 0 then
        v_ikut := v_ikut || jsonb_build_object('label', 'Kendaraan (belum punya riwayat)', 'n', cardinality(v_veh_ok),
                                               'detail', array_to_string(v_veh_ok, ', '));
      end if;
      if cardinality(v_veh_bad) > 0 then
        v_blokir := v_blokir || jsonb_build_object('label', 'Kendaraan yang sudah punya riwayat servis / estimasi', 'n', cardinality(v_veh_bad),
                                                   'detail', array_to_string(v_veh_bad, ', '));
      end if;
    elsif p_table = 'customers' and r.ref_table = 'vehicles' and r.ref_column = 'insurer_id' then
      v_lepas := v_lepas || jsonb_build_object('label', 'Kendaraan yang diasuransikan di sini (asuransinya dikosongkan)', 'n', r.n);
    elsif r.del_action = 'c' then
      v_ikut := v_ikut || jsonb_build_object('label', r.label, 'n', r.n);
    elsif r.del_action = 'n' then
      v_lepas := v_lepas || jsonb_build_object('label', r.label || ' (tetap ada, tautannya dilepas)', 'n', r.n);
    else
      v_blokir := v_blokir || jsonb_build_object('label', r.label, 'n', r.n);
    end if;
  end loop;

  return jsonb_build_object(
    'boleh', jsonb_array_length(v_blokir) = 0,
    'nama', v_nama,
    'blokir', v_blokir,
    'ikut', v_ikut,
    'lepas', v_lepas,
    'bisa_nonaktif', v_has_active,
    'aktif', coalesce(v_aktif, true)
  );
end $$;
grant execute on function public.cek_hapus(text, uuid) to authenticated;

-- Hapus permanen. Dicek ulang di sini, jadi tidak bisa menghapus data yang masih dipakai.
create or replace function public.hapus_data(p_table text, p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_cek jsonb; v_list text;
begin
  v_cek := public.cek_hapus(p_table, p_id);
  if not (v_cek->>'boleh')::boolean then
    select string_agg((b->>'label') || ' (' || (b->>'n') || ')', ', ') into v_list
      from jsonb_array_elements(v_cek->'blokir') b;
    raise exception 'Tidak bisa dihapus karena masih dipakai di: %', v_list;
  end if;

  if p_table = 'customers' then
    update public.vehicles set insurer_id = null, insured_name = null where insurer_id = p_id;
    delete from public.vehicles where customer_id = p_id;
  end if;

  execute format('delete from public.%I where id = $1', p_table) using p_id;
end $$;
grant execute on function public.hapus_data(text, uuid) to authenticated;
