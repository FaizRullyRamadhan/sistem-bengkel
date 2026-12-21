-- =====================================================================
-- 054 — Harga jual barang keluar ke nopol ikut harga jual batch
--
--  Masalah: barang dari supplier (nota menyusul) bisa sudah dikeluarkan
--  ke nopol sebelum harganya diisi. Saat Finance mengisi harga di nota
--  pembelian, modal (harga beli) barang yang sudah keluar ikut berubah,
--  tapi harga jualnya tetap Rp 0 di detail nopol.
--
--  Perbaikan:
--   1. Setiap harga jual batch berubah (dari nota pembelian atau dari
--      Ubah harga di kartu stok), harga jual barang keluar ke nopol dari
--      batch itu ikut berubah. Ini hanya berlaku untuk baris yang harga
--      jualnya masih sama dengan harga jual batch lama (atau kosong).
--      Harga jual yang sudah diubah sendiri di barang keluar tidak ditimpa.
--   2. Data lama: barang keluar ke nopol yang harga jualnya Rp 0 / kosong
--      diisi dari harga jual batchnya (bila batch sudah punya harga jual).
--
--  Omzet di laporan tetap dihitung dari estimasi; ini hanya angka harga
--  jual di daftar barang keluar.
-- =====================================================================

create or replace function public._sync_out_sell_price() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.sell_price is distinct from old.sell_price then
    update public.stock_movements
       set unit_sell_price = new.sell_price
     where batch_id = new.id
       and movement_type = 'keluar_work_order'
       and (unit_sell_price is null or unit_sell_price = coalesce(old.sell_price, 0));
  end if;
  return new;
end $$;
revoke execute on function public._sync_out_sell_price() from public, anon, authenticated;

drop trigger if exists trg_sync_out_sell_price on public.stock_batches;
create trigger trg_sync_out_sell_price
  after update of sell_price on public.stock_batches
  for each row execute function public._sync_out_sell_price();

-- Data lama
update public.stock_movements m
   set unit_sell_price = b.sell_price
  from public.stock_batches b
 where b.id = m.batch_id
   and m.movement_type = 'keluar_work_order'
   and coalesce(m.unit_sell_price, 0) = 0
   and coalesce(b.sell_price, 0) > 0;
