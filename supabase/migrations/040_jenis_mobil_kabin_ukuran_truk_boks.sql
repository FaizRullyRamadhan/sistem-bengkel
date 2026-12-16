-- =====================================================================
-- 040 — Jenis mobil sparepart: kabin per merek, boks per ukuran truk
--
--  - Sparepart KABIN memakai jenis mobil / merek (HINO 500, HINO DUTRO,
--    ...). Tidak boleh TRUK BESAR / TRUK KECIL. Kosong = semua jenis.
--  - Sparepart BOKS hanya memakai TRUK BESAR atau TRUK KECIL (wajib).
--  - Data yang belum sesuai dirapikan:
--      boks tanpa ukuran truk (kosong / HINO 500 / dll.) -> TRUK BESAR
--      kabin bertanda TRUK BESAR / TRUK KECIL           -> kosong
--  - Aturan dikunci dengan constraint, jadi data salah tidak bisa masuk.
--
-- Jalankan di Supabase SQL Editor setelah 038 & 039. Aman diulang.
-- =====================================================================

update public.parts set vehicle_make = nullif(upper(regexp_replace(btrim(vehicle_make), '\s+', ' ', 'g')), '')
 where vehicle_make is distinct from nullif(upper(regexp_replace(btrim(vehicle_make), '\s+', ' ', 'g')), '');

update public.parts set vehicle_make = 'TRUK BESAR'
 where section = 'boks'
   and (vehicle_make is null or vehicle_make not in ('TRUK BESAR', 'TRUK KECIL'));

update public.parts set vehicle_make = null
 where section = 'kabin'
   and vehicle_make in ('TRUK BESAR', 'TRUK KECIL');

alter table public.parts drop constraint if exists parts_vehicle_make_section_chk;
alter table public.parts add constraint parts_vehicle_make_section_chk check (
  case when section = 'boks'
       then coalesce(vehicle_make in ('TRUK BESAR', 'TRUK KECIL'), false)
       else coalesce(vehicle_make not in ('TRUK BESAR', 'TRUK KECIL'), true)
  end
);
