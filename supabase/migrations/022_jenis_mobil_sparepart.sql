-- =====================================================================
-- 022 — Jenis mobil di katalog sparepart
--
--  - Setiap sparepart bisa diberi jenis mobil (mis. HINO 500, ISUZU ELF,
--    MITSUBISHI FUSO). Kosong = berlaku umum / semua jenis mobil.
--  - Disimpan huruf besar supaya "Hino" dan "HINO" tidak jadi dua jenis.
--  - Katalog & pemilih sparepart di estimasi bisa difilter per jenis mobil.
--
-- Jalankan SEKALI di Supabase SQL Editor setelah 021 (aman diulang).
-- =====================================================================

alter table public.parts add column if not exists vehicle_make text;

update public.parts set vehicle_make = nullif(upper(btrim(vehicle_make)), '')
 where vehicle_make is distinct from nullif(upper(btrim(vehicle_make)), '');

create index if not exists parts_vehicle_make_idx on public.parts (vehicle_make);
