-- =====================================================================
-- 056 — Akun Gudang hanya input (tidak bisa menghapus), Finance bisa input
--       barang masuk & keluar
--
--  1. Akun Gudang tetap bisa input dan mengubah, tetapi tidak bisa menghapus
--     atau membatalkan apa pun:
--      - membatalkan / menghapus barang keluar,
--      - membatalkan pembelian, atau menghapus baris barang yang sudah
--        tersimpan di pembelian,
--      - menghapus foto nota yang sudah tersimpan,
--      - menghapus atau menonaktifkan barang gudang dan supplier.
--     Dijaga lewat trigger, jadi berlaku dari fungsi mana pun datangnya.
--     Yang membatalkan barang keluar: Kepala Bengkel atau Pemilik.
--     Yang membatalkan pembelian: Finance atau Pemilik.
--  2. Finance bisa input barang masuk & keluar di Gudang, dan mengubahnya
--     bila salah input. Membatalkan barang keluar tetap bukan akses Finance.
--  3. Kepala Bengkel bisa input barang masuk lagi. Akses ini ada sejak 015
--     tetapi hilang tidak sengaja di 042, padahal tombolnya tetap tampil.
--
-- Aman dijalankan ulang. Jalankan di Supabase SQL Editor setelah 054
-- (tidak bergantung pada 055).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Gudang tidak bisa menghapus / membatalkan
-- ---------------------------------------------------------------------
create or replace function public.tg_gudang_tidak_hapus() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('gudang') then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op = 'DELETE' then
    if tg_table_name in ('purchase_items','stock_batches','stock_movements') then
      raise exception 'Akun Gudang tidak bisa menghapus barang dari pembelian. Minta Finance atau Pemilik.';
    end if;
    raise exception 'Akun Gudang tidak bisa menghapus data. Minta Pemilik.';
  end if;

  if tg_table_name = 'stock_movements' then
    if new.cancelled_at is not null and old.cancelled_at is null then
      raise exception 'Akun Gudang tidak bisa membatalkan barang keluar. Minta Kepala Bengkel atau Pemilik.';
    end if;
  elsif tg_table_name = 'purchases' then
    if new.is_cancelled and not old.is_cancelled then
      raise exception 'Akun Gudang tidak bisa membatalkan pembelian. Minta Finance atau Pemilik.';
    end if;
    if not (coalesce(new.photo_paths, '{}') @> coalesce(old.photo_paths, '{}')) then
      raise exception 'Akun Gudang tidak bisa menghapus foto nota yang sudah tersimpan. Minta Finance atau Pemilik.';
    end if;
  elsif tg_table_name in ('stock_items','suppliers') then
    if old.is_active and not new.is_active then
      raise exception 'Akun Gudang tidak bisa menonaktifkan data. Minta Pemilik.';
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.tg_gudang_tidak_hapus() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['stock_items','stock_batches','stock_movements','purchases','purchase_items','suppliers'] loop
    execute format('drop trigger if exists gudang_tidak_hapus on public.%I', t);
    execute format('create trigger gudang_tidak_hapus before delete on public.%I
                      for each row execute function public.tg_gudang_tidak_hapus()', t);
  end loop;
  foreach t in array array['stock_items','stock_movements','purchases','suppliers'] loop
    execute format('drop trigger if exists gudang_tidak_batal on public.%I', t);
    execute format('create trigger gudang_tidak_batal before update on public.%I
                      for each row execute function public.tg_gudang_tidak_hapus()', t);
  end loop;
end $$;

-- File foto nota: Gudang hanya boleh membuang foto yang baru diunggah dan belum tersimpan di nota mana pun
create or replace function public._nota_tersimpan(p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.purchases where p_name = any (photo_paths));
$$;

drop policy if exists nota_delete on storage.objects;
create policy nota_delete on storage.objects for delete to authenticated
  using (bucket_id = 'nota' and public._nota_folder_ok(name)
         and (public.has_role('pemilik','finance')
              or (public.has_role('gudang') and not public._nota_tersimpan(name))));

-- ---------------------------------------------------------------------
-- 2 & 3. Barang masuk & keluar: Finance (dan Kepala Bengkel untuk stock_in).
--    Hanya pemeriksaan perannya yang diganti, isi fungsi lainnya tetap.
-- ---------------------------------------------------------------------
do $$
declare
  r record;
  f record;
  d text;
  n int;
  v_new constant text := $a$has_role('pemilik','kepala_bengkel','finance','gudang')$a$;
begin
  for r in select * from (values
      ('stock_in',         $a$has_role('pemilik','gudang')$a$),
      ('stock_out',        $a$has_role('pemilik','kepala_bengkel','gudang')$a$),
      ('update_stock_in',  $a$has_role('pemilik','kepala_bengkel','gudang')$a$),
      ('update_stock_out', $a$has_role('pemilik','kepala_bengkel','gudang')$a$)
    ) as t(fn, old_txt)
  loop
    n := 0;
    for f in select p.oid from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = r.fn loop
      d := pg_get_functiondef(f.oid);
      if strpos(d, r.old_txt) > 0 then
        d := replace(d, r.old_txt, v_new);
        d := replace(d, 'Hanya Gudang atau Pemilik yang bisa', 'Hanya Gudang, Finance, Kepala Bengkel, atau Pemilik yang bisa');
        d := replace(d, 'Hanya Gudang, Kepala Bengkel, atau Pemilik yang bisa', 'Hanya Gudang, Finance, Kepala Bengkel, atau Pemilik yang bisa');
        execute d;
        n := n + 1;
      elsif strpos(d, v_new) > 0 then
        n := n + 1;  -- sudah diperbarui sebelumnya
      end if;
    end loop;
    if n = 0 then
      raise exception 'Pembaruan 056 berhenti: fungsi % tidak sesuai yang diharapkan. Pastikan 001–054 sudah dijalankan.', r.fn;
    end if;
  end loop;
end $$;

-- Batalkan barang keluar: hanya Kepala Bengkel / Pemilik
do $$
declare d text := pg_get_functiondef('public.cancel_stock_out(uuid,text)'::regprocedure);
begin
  if strpos(d, $a$has_role('pemilik','kepala_bengkel','gudang')$a$) > 0 then
    d := replace(d, $a$has_role('pemilik','kepala_bengkel','gudang')$a$, $a$has_role('pemilik','kepala_bengkel')$a$);
    d := replace(d, 'Hanya Gudang, Kepala Bengkel, atau Pemilik yang bisa', 'Hanya Kepala Bengkel atau Pemilik yang bisa');
    execute d;
  end if;
end $$;

-- Pesan saat membatalkan work order: barang keluar sekarang dibatalkan Kepala Bengkel / Pemilik
create or replace function public.tg_wo_cancel_stock_check() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'batal' and old.status is distinct from 'batal'
     and exists (select 1 from public.stock_movements
                  where work_order_id = new.id and qty < 0 and cancelled_at is null and reversal_of is null) then
    raise exception 'Masih ada barang gudang yang dikeluarkan ke work order ini. Minta Kepala Bengkel atau Pemilik membatalkan barang keluarnya dulu.';
  end if;
  return new;
end $$;

notify pgrst, 'reload schema';
