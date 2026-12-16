-- =====================================================================
-- 037 — Jenis mobil di daftar jasa
--
--  - Setiap jasa diberi jenis mobil, mis. TRUK BESAR atau MOBIL KECIL.
--    Kosong = berlaku untuk semua jenis mobil.
--  - Semua jasa yang sudah ada (termasuk 219 jasa HINO 500 dari 025)
--    dijadikan TRUK BESAR.
--  - Jenis baru (mis. MOBIL KECIL) cukup diketik saat menambah / mengubah
--    jasa; disimpan huruf besar supaya tidak dobel.
--  - Daftar jasa & pemilih jasa di estimasi bisa difilter per jenis mobil.
--
-- Jalankan SEKALI di Supabase SQL Editor setelah 036 (aman diulang).
-- =====================================================================

alter table public.services add column if not exists vehicle_class text;

-- Jasa lama yang belum punya jenis mobil -> TRUK BESAR
update public.services set vehicle_class = 'TRUK BESAR'
 where vehicle_class is null or btrim(vehicle_class) = '';

-- Rapikan: huruf besar, tanpa spasi berlebih
update public.services set vehicle_class = nullif(upper(regexp_replace(btrim(vehicle_class), '\s+', ' ', 'g')), '')
 where vehicle_class is distinct from nullif(upper(regexp_replace(btrim(vehicle_class), '\s+', ' ', 'g')), '');

create index if not exists services_vehicle_class_idx on public.services (vehicle_class);
