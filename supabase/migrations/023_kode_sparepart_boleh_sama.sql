-- =====================================================================
-- 023 — Kode sparepart boleh sama
--
--  Nomor part di katalog mengikuti estimasi apa adanya. Di estimasi,
--  bahan tanpa nomor part ditulis dengan satuan / keterangan (NPN, METER,
--  PCS, LEMBAR, ...), sehingga satu kode bisa dipakai banyak sparepart.
--  Kode tidak lagi wajib unik; sparepart dibedakan dari kode + nama.
--
-- Jalankan SEKALI di Supabase SQL Editor setelah 022 (aman diulang).
-- =====================================================================

alter table public.parts drop constraint if exists parts_code_key;
create index if not exists parts_code_idx on public.parts (upper(code));
