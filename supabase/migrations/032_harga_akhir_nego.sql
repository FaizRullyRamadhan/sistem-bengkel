-- =====================================================================
-- 032 — Harga akhir hasil nego per baris estimasi
--
--  Saat revisi estimasi (nego sebelum SPK terbit), kolom Jumlah tiap
--  baris bisa diisi langsung dengan harga akhir hasil nego. Aplikasi
--  lalu menghitung Disc % yang pas supaya Jumlah persis sama dengan
--  angka yang diketik (mis. Rp 5.437.300 nego jadi Rp 5.000.000).
--
--  Disc % sebelumnya hanya 2 angka di belakang koma (numeric(5,2)),
--  jadi Jumlah hasil nego sering meleset puluhan sampai ratusan rupiah.
--  Sekarang Disc % disimpan sampai 6 angka di belakang koma. Tampilan
--  dan cetak tetap menampilkan 2 angka di belakang koma.
--
--  Berlaku untuk baris estimasi, baris work order, dan baris invoice
--  (diskon disalin dari estimasi ke work order lalu ke invoice).
--  Data lama tidak berubah: nilai 2 desimal tetap sama persis.
--
-- Jalankan SEKALI di Supabase SQL Editor setelah 031 (aman diulang).
-- =====================================================================

do $$
declare t text;
begin
  foreach t in array array['estimate_items', 'work_order_items', 'invoice_items'] loop
    -- Sudah dijalankan sebelumnya: lewati
    if exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = t
                  and column_name = 'discount_percent' and numeric_scale = 6) then
      continue;
    end if;

    -- line_total dihitung dari discount_percent, jadi dilepas dulu,
    -- tipe diskon diperlebar, lalu line_total dipasang lagi dengan rumus yang sama.
    execute format('alter table public.%I drop column line_total', t);
    execute format('alter table public.%I alter column discount_percent type numeric(9,6)', t);
    execute format('alter table public.%I add column line_total numeric(14,2) generated always as (round(qty * unit_price * (1 - discount_percent / 100), 0)) stored', t);
  end loop;
end $$;

notify pgrst, 'reload schema';
