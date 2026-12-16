-- =====================================================================
-- 039 — Impor daftar jasa HINO DUTRO sebagai TRUK KECIL dari 6 estimasi
--       (B 9126 TFU, B 9109 TXU, B 9901 TXS, B 9901 TXS-1, B 9901 TXS-tambahan, B 9390 FXS)
--
--  Aturan (sama seperti 025, ditambah jenis mobil dari 037):
--   - Semua jasa di file ini diberi jenis mobil TRUK KECIL.
--   - Nama sama dalam kategori yang sama digabung; harga = tertinggi.
--   - "PRES CHASSIS" (estimasi Prambanan) disamakan dengan "PRESS CHASIS",
--     dan PRESS CHASIS RH di estimasi tambahan B 9901 TXS (tertulis di
--     jasa boks) dimasukkan ke kabin.
--   - Jasa TRUK KECIL yang sudah ada dilewati, harga lama tidak diubah.
--     Jasa TRUK BESAR dengan nama yang sama tidak diubah; versi TRUK
--     KECIL ditambahkan tersendiri.
--
--  Jalankan di Supabase SQL Editor setelah 038. Aman dijalankan ulang.
-- =====================================================================

-- Baris jasa di estimasi: 103 -> 56 jasa unik (kabin 39, boks 17).

-- Jasa yang harganya berbeda antar estimasi (dipakai harga tertinggi):
--   [kabin] G/C KABIN: 3,000,000, 3,500,000
--   [kabin] B/P DASHBOARD: 200,000, 750,000
--   [kabin] PRESS CHASIS RH: 2,500,000, 3,500,000, 5,000,000
--   [kabin] PRESS CHASIS LH: 2,500,000, 3,500,000, 5,000,000
--   [kabin] B/P RADIATOR: 150,000, 300,000

alter table public.services add column if not exists vehicle_class text;

with data (name, standard_price, section) as (
  values
    ('B/P DASHBOARD', 750000, 'kabin'),
    ('B/P ELEKTRIKAL', 450000, 'kabin'),
    ('B/P GRILLE', 75000, 'kabin'),
    ('B/P KACA FR', 400000, 'kabin'),
    ('B/P KAKI2', 2500000, 'kabin'),
    ('B/P PINTU FR LH', 150000, 'kabin'),
    ('B/P PINTU FR RH', 150000, 'kabin'),
    ('B/P PLAFON', 300000, 'kabin'),
    ('B/P RADIATOR', 300000, 'kabin'),
    ('B/P TANGKI SOLAR', 350000, 'kabin'),
    ('CAT FULL BODY', 9000000, 'kabin'),
    ('CEK ELEKTRIKAL', 750000, 'kabin'),
    ('G/C BRAKET BUMPER FR LH', 300000, 'kabin'),
    ('G/C BRAKET BUMPER FR RH', 300000, 'kabin'),
    ('G/C KABIN', 3500000, 'kabin'),
    ('G/C PANEL KEDOK ATAS', 850000, 'kabin'),
    ('G/C PANEL KEDOK BAWAH', 850000, 'kabin'),
    ('G/C PANEL PIPI LH', 300000, 'kabin'),
    ('G/C PANEL PIPI RH', 300000, 'kabin'),
    ('G/C PINTU FR LH', 400000, 'kabin'),
    ('G/C PINTU FR RH', 700000, 'kabin'),
    ('K/C BRAKET BUMPER RH-LH', 500000, 'kabin'),
    ('K/C COVER OPENING RH', 900000, 'kabin'),
    ('K/C CROSSMEMBER FR', 750000, 'kabin'),
    ('K/C LANTAI 1 SET', 2500000, 'kabin'),
    ('K/C PANEL KEDOK ATAS', 850000, 'kabin'),
    ('K/C PANEL KEDOK BAWAH', 700000, 'kabin'),
    ('K/C PANEL PILAR TIANG PINTU LH', 500000, 'kabin'),
    ('K/C PANEL PILAR TIANG PINTU RH', 500000, 'kabin'),
    ('K/C PANEL PIPI LH', 400000, 'kabin'),
    ('K/C PIPA DASHBOARD', 600000, 'kabin'),
    ('NAIK TURUN KABIN', 1500000, 'kabin'),
    ('NAIK TURUN MESIN', 450000, 'kabin'),
    ('PRESS CHASIS LH', 5000000, 'kabin'),
    ('PRESS CHASIS RH', 5000000, 'kabin'),
    ('REPAIR JOK KANAN/SUPIR', 350000, 'kabin'),
    ('REPAIR JOK KIRI/PENUMPANG', 700000, 'kabin'),
    ('SERVICE RADIATOR', 700000, 'kabin'),
    ('SETTING KABIN', 2500000, 'kabin'),
    ('B/P + BENDING DINDING DEPAN BOKS', 1500000, 'boks'),
    ('B/P + BENDING DINDING KANAN BOKS', 1500000, 'boks'),
    ('B/P + BENDING DINDING KIRI BOKS', 1500000, 'boks'),
    ('B/P BANTALAN BOKS CHASIS', 600000, 'boks'),
    ('B/P LANTAI BOKS', 1750000, 'boks'),
    ('B/P ROOF BOKS', 1750000, 'boks'),
    ('CAT FULL BOKS LUAR - DALAM', 25000000, 'boks'),
    ('G/C DINDING BOKS DEPAN', 1975000, 'boks'),
    ('G/C DINDING BOKS LH', 2750000, 'boks'),
    ('G/C LANTAI BOKS', 1985000, 'boks'),
    ('G/C PERISAI RH', 1200000, 'boks'),
    ('G/C TANGGA TANGKI', 900000, 'boks'),
    ('G/C TIANG BOKS LH', 750000, 'boks'),
    ('K/C PERISAI RH-LH', 500000, 'boks'),
    ('REPOSISI SETTING BOKS', 5750000, 'boks'),
    ('REPOSISI TANGKI', 2500000, 'boks'),
    ('SEALANT FULL BOKS LUAR KANAN-KIRI', 550000, 'boks')
)
insert into public.services (name, standard_price, section, vehicle_class)
select d.name, d.standard_price::numeric, d.section, 'TRUK KECIL'
  from data d
 where not exists (
         select 1 from public.services s
          where s.section = d.section
            and s.vehicle_class = 'TRUK KECIL'
            and upper(regexp_replace(regexp_replace(btrim(s.name), '\s+', ' ', 'g'), '\s*([/-])\s*', '\1', 'g')) = upper(regexp_replace(regexp_replace(btrim(d.name), '\s+', ' ', 'g'), '\s*([/-])\s*', '\1', 'g'))
       );
