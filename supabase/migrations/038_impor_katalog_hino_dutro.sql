-- =====================================================================
-- 038 — Impor katalog sparepart HINO DUTRO (truk kecil) dari 6 estimasi
--       (B 9126 TFU, B 9109 TXU, B 9901 TXS, B 9901 TXS-1, B 9901 TXS-tambahan, B 9390 FXS)
--
--  Aturan (sama seperti impor HINO 500 di 024):
--   - Nomor part dipakai persis seperti di estimasi (spasi di sekitar
--     tanda "-" dibuang), termasuk satuan / keterangan (NPN, BATANG, LEMBAR,
--     SIKA 225, 120x240x3mm, dll.).
--   - Item sama jika kategori + nomor part + nama sama -> digabung.
--     GRILL dan GRILLE (nomor part sama) dijadikan GRILLE.
--   - Harga = harga satuan tertinggi sebelum diskon.
--   - Sparepart kabin diberi jenis mobil HINO DUTRO.
--
--  Sparepart boks dibedakan per ukuran truk, bukan per merek:
--   - Semua sparepart boks yang SUDAH ADA di katalog -> TRUK BESAR.
--   - Sparepart boks dari estimasi HINO DUTRO ini -> TRUK KECIL.
--
--  Item yang sudah ada (jenis mobil + nomor part + nama sama) dilewati,
--  harga lama tidak diubah. Nomor part yang juga dipakai HINO 500
--  (mis. 85222-EW010, 68610-0W010) dibuat sebagai item HINO DUTRO
--  tersendiri; item HINO 500 tidak diubah.
--
--  Jalankan di Supabase SQL Editor setelah 037. Aman dijalankan ulang.
-- =====================================================================

-- Baris part di estimasi: 236 -> 147 item unik (kabin 129, boks 18).

-- Item yang harganya berbeda antar estimasi (dipakai harga tertinggi):
--   55030-3V270    KABIN UNIT: 23,000,000, 32,600,000
--   56121-0W010    KARET KACA FR: 367,000, 431,959
--   55078-37100    PANEL KEDOK ATAS: 864,000, 924,480
--   81150-LAA70    HEADLAMP LH: 689,000, 737,230
--   87901-LAA80    SPION LH: 102,000, 109,140, 156,000
--   55301-0W020-B0 DASHBOARD UTAMA: 970,000, 1,037,900
--   68102-0W020    KACA PINTU LH: 480,000, 705,612
--   67862-0W040    KARET PINTU FR LH: 272,000, 291,040
--   68162-0W010    PELIPIT PINTU FR LH LUAR: 194,000, 234,740
--   68172-0W010    PELIPIT PINTU FR LH DALAM: 177,000, 214,170
--   69320-0W010    DOOR LOCK PINTU FR LH: 215,000, 278,361
--   68610-0W010    DOOR CHECK PINTU FR LH: 182,000, 235,635
--   68151-0W010    RUN CHANNEL PINTU FR LH: 620,000, 663,400
--   69802-37041    REGULATOR KACA PINTU FR LH: 1,721,000, 2,228,179
--   67620-0W010-B0 DOORTRIM PINTU FR LH: 474,000, 613,688
--   69260-0B010    PUTARAN REGULATOR LH: 72,000, 77,040
--   69206-37010    HANDLE PINTU FR LH DALAM: 134,000, 143,380
--   62313-0W030    KARET BODY KABIN PINTU LH: 136,000, 145,520, 300,000
--   67914-0W030    COVER OPENING LH: 141,000, 150,870, 234,000
--   62212-0W010    COVER TIANG KACA LH: 250,000, 267,500
--   81110-LAA70    HEADLAMP RH: 689,000, 737,230
--   53111-LAA40    GRILLE: 294,000, 346,038, 543,000
--   69320-0W010    DOOR LOCK PINTU FR RH: 215,000, 278,361
--   68610-0W010    DOOR CHECK PINTU FR RH: 182,000, 235,635
--   68151-0W010    RUN CHANNEL PINTU FR RH: 620,000, 663,400
--   67620-0W010-B0 DOORTRIM PINTU FR RH: 474,000, 613,688
--   69260-0B010    PUTARAN REGULATOR RH: 72,000, 77,040

alter table public.parts add column if not exists vehicle_make text;

-- 1. Sparepart boks yang sudah ada -> TRUK BESAR
update public.parts set vehicle_make = 'TRUK BESAR'
 where section = 'boks'
   and vehicle_make is distinct from 'TRUK BESAR'
   and vehicle_make is distinct from 'TRUK KECIL';

-- 2. Data HINO DUTRO
drop table if exists _impor_dutro;
create temp table _impor_dutro (code text, name text, unit text, brand text, ref_sell_price numeric, section text, vehicle_make text);
insert into _impor_dutro (code, name, unit, brand, ref_sell_price, section) values
  ('85211-EW010', 'ARM WIFER RH', 'pcs', null, 260000, 'kabin'),
  ('43111-37070', 'AS BALOK', 'pcs', null, 14000000, 'kabin'),
  ('54915-37100', 'AS BRAKET KABIN FR', 'pcs', null, 1550000, 'kabin'),
  ('48147-37B60', 'BAUT TUREN PER', 'pcs', null, 50000, 'kabin'),
  ('85222-EW010', 'BLADE WIFER LH', 'pcs', null, 115346, 'kabin'),
  ('85222-EW010', 'BLADE WIFER RH', 'pcs', null, 98000, 'kabin'),
  ('S04450-1430', 'BOHLAM HEADLAMP LH', 'pcs', null, 154000, 'kabin'),
  ('S04450-1431', 'BOHLAM HEADLAMP RH', 'pcs', null, 154000, 'kabin'),
  ('NPN', 'BOHLAM SEN LH', 'pcs', null, 25000, 'kabin'),
  ('90384-28009', 'BOSHING PER RH-LH', 'pcs', null, 100000, 'kabin'),
  ('NPN', 'BRACKET AKI', 'pcs', null, 300000, 'kabin'),
  ('23310-1660', 'BRACKET FILTER SOLAR', 'pcs', null, 600000, 'kabin'),
  ('55330-0W040', 'BRACKET PIPA DASHBOARD', 'pcs', null, 720000, 'kabin'),
  ('52142-0W020', 'BRAKET BUMPER FR LH', 'pcs', null, 204000, 'kabin'),
  ('52142-0W021', 'BRAKET BUMPER FR RH', 'pcs', null, 204000, 'kabin'),
  ('51702-0W', 'BRAKET KABIN FR LH', 'pcs', null, 2150000, 'kabin'),
  ('51701-0W', 'BRAKET KABIN FR RH', 'pcs', null, 2150000, 'kabin'),
  ('52111-0W010', 'BUMPER FR', 'pcs', null, 354000, 'kabin'),
  ('55840-0W010', 'CEROBONG UDARA DASHBOARD', 'pcs', null, 130000, 'kabin'),
  ('67914-0W030', 'COVER OPENING LH', 'pcs', null, 234000, 'kabin'),
  ('67913-0W020', 'COVER OPENING RH', 'pcs', null, 234000, 'kabin'),
  ('62212-0W010', 'COVER SEGITIGA PINTU LH', 'pcs', null, 267500, 'kabin'),
  ('62212-0W010', 'COVER SEGITIGA PINTU RH', 'pcs', null, 250000, 'kabin'),
  ('62212-37012', 'COVER SEGITIGA PINTU RH', 'pcs', null, 267500, 'kabin'),
  ('83800-F1020', 'COVER SPEEDOMETER', 'pcs', null, 425000, 'kabin'),
  ('55411-0W020-B0', 'COVER SPEEDOMETER ATAS', 'pcs', null, 120000, 'kabin'),
  ('62212-0W010', 'COVER TIANG KACA LH', 'pcs', null, 267500, 'kabin'),
  ('62211-0W010', 'COVER TIANG KACA RH', 'pcs', null, 250000, 'kabin'),
  ('55301-0W020-B0', 'DASHBOARD UTAMA', 'pcs', null, 1037900, 'kabin'),
  ('NPN', 'DEREK', 'pcs', null, 1500000, 'kabin'),
  ('85070-0W030', 'DINAMO MOTOR WIFER', 'pcs', null, 740000, 'kabin'),
  ('68610-0W010', 'DOOR CHECK PINTU FR LH', 'pcs', null, 235635, 'kabin'),
  ('68610-0W010', 'DOOR CHECK PINTU FR RH', 'pcs', null, 235635, 'kabin'),
  ('69320-0W010', 'DOOR LOCK PINTU FR LH', 'pcs', null, 278361, 'kabin'),
  ('69320-0W010', 'DOOR LOCK PINTU FR RH', 'pcs', null, 278361, 'kabin'),
  ('67620-0W010-B0', 'DOORTRIM PINTU FR LH', 'pcs', null, 613688, 'kabin'),
  ('67620-0W010-B0', 'DOORTRIM PINTU FR RH', 'pcs', null, 613688, 'kabin'),
  ('75311-0W020', 'EMBLEM GRILL "H"', 'pcs', null, 155364, 'kabin'),
  ('81220-39095', 'FOGLAMP LH', 'pcs', null, 1140000, 'kabin'),
  ('81210-39155', 'FOGLAMP RH', 'pcs', null, 1140000, 'kabin'),
  ('51773-0W020', 'FOOTSTEP RH', 'pcs', null, 185000, 'kabin'),
  ('44110-37221', 'GEARBOKS STEER', 'pcs', null, 8950000, 'kabin'),
  ('53111-LAA40', 'GRILLE', 'pcs', null, 543000, 'kabin'),
  ('69206-37010', 'HANDLE PINTU FR LH DALAM', 'pcs', null, 143380, 'kabin'),
  ('69210-0W011', 'HANDLE PINTU FR LH LUAR', 'pcs', null, 225000, 'kabin'),
  ('69206-37010', 'HANDLE PINTU FR RH DALAM', 'pcs', null, 134000, 'kabin'),
  ('81150-LAA70', 'HEADLAMP LH', 'pcs', null, 737230, 'kabin'),
  ('81110-LAA70', 'HEADLAMP RH', 'pcs', null, 737230, 'kabin'),
  ('82131-F1020', 'KABEL BODY', 'pcs', null, 2300000, 'kabin'),
  ('78180-0W010', 'KABEL CHOKE', 'pcs', null, 200000, 'kabin'),
  ('31340-16030', 'KABEL KOPLING', 'pcs', null, 250000, 'kabin'),
  ('78150-0W060', 'KABEL TALI GAS', 'pcs', null, 250000, 'kabin'),
  ('55030-3V270', 'KABIN UNIT', 'pcs', null, 32600000, 'kabin'),
  ('STD', 'KACA FILM KACA FR', 'pcs', null, 300000, 'kabin'),
  ('NPN', 'KACA FILM KACA PINTU LH', 'pcs', null, 300000, 'kabin'),
  ('56111-0W701', 'KACA FR', 'pcs', null, 1360612, 'kabin'),
  ('56111-0W700', 'KACA FR', 'pcs', null, 1156000, 'kabin'),
  ('68102-0W020', 'KACA PINTU LH', 'pcs', null, 705612, 'kabin'),
  ('68101-37130', 'KACA PINTU RH', 'pcs', null, 705612, 'kabin'),
  ('62313-0W030', 'KARET BODY KABIN PINTU LH', 'pcs', null, 300000, 'kabin'),
  ('52203-OWO10', 'KARET BODY KABIN PINTU RH', 'pcs', null, 300000, 'kabin'),
  ('56121-0W010', 'KARET KACA FR', 'pcs', null, 431959, 'kabin'),
  ('67862-0W040', 'KARET PINTU FR LH', 'pcs', null, 291040, 'kabin'),
  ('67862-0W040', 'KARET PINTU FR RH', 'pcs', null, 272000, 'kabin'),
  ('67861-0W020', 'KARET PINTU FR RH', 'pcs', null, 291040, 'kabin'),
  ('04431-36090', 'KING PEN RH-LH', 'pcs', null, 250000, 'kabin'),
  ('16361-JIA30', 'KIPAS RADIATOR', 'pcs', null, 329670, 'kabin'),
  ('55501-0W010', 'LACI DASHBOARD', 'pcs', null, 122000, 'kabin'),
  ('85150-0W040', 'LINK WIFER SET', 'pcs', null, 440000, 'kabin'),
  ('54980-37011', 'LOCK KABIN BELAKANG', 'pcs', null, 980000, 'kabin'),
  ('45440-39315', 'LONG TIE ROD', 'pcs', null, 420000, 'kabin'),
  ('51705-E0310', 'MEMBER BELAKANG KABIN', 'pcs', null, 7700000, 'kabin'),
  ('53707-37080', 'MUDGUARD RH', 'pcs', null, 850000, 'kabin'),
  ('85381-37030', 'NOZEL RH-LH', 'pcs', null, 285000, 'kabin'),
  ('85381-37030', 'NOZLE WIFER FR LH', 'pcs', null, 371932, 'kabin'),
  ('85381-37030', 'NOZLE WIFER FR LH-RH', 'pcs', null, 371932, 'kabin'),
  ('12101-78140', 'OLI CARTER', 'pcs', null, 1100000, 'kabin'),
  ('55412-0W021', 'PANEL DASHBOARD COVER TAPE TENGAH', 'pcs', null, 194000, 'kabin'),
  ('55078-37100', 'PANEL KEDOK ATAS', 'pcs', null, 924480, 'kabin'),
  ('55078-37100', 'PANEL KEDOK BAWAH', 'pcs', null, 3533354, 'kabin'),
  ('53081-OW010', 'PANEL PIPI LH', 'pcs', null, 526119, 'kabin'),
  ('53802-0W010', 'PANEL PIPI LH', 'pcs', null, 359000, 'kabin'),
  ('53801-37140', 'PANEL PIPI RH', 'pcs', null, 526119, 'kabin'),
  ('68172-0W010', 'PELIPIT PINTU FR LH DALAM', 'pcs', null, 214170, 'kabin'),
  ('68162-0W010', 'PELIPIT PINTU FR LH LUAR', 'pcs', null, 234740, 'kabin'),
  ('68172-0W010', 'PELIPIT PINTU FR RH DALAM', 'pcs', null, 177000, 'kabin'),
  ('68162-0W010', 'PELIPIT PINTU FR RH LUAR', 'pcs', null, 194000, 'kabin'),
  ('48111-0W270', 'PER DAUN NO.1', 'pcs', null, 800000, 'kabin'),
  ('48112-E0110', 'PER DAUN NO.2', 'pcs', null, 690000, 'kabin'),
  ('48110-0W010', 'PER DAUN NO.4', 'pcs', null, 300000, 'kabin'),
  ('48115-LAA12', 'PER DAUN NO.5', 'pcs', null, 285000, 'kabin'),
  ('67002-F1010', 'PINTU FR LH', 'pcs', null, 5747173, 'kabin'),
  ('67002-F1010', 'PINTU FR RH', 'pcs', null, 5747173, 'kabin'),
  ('63311-0W040-B0', 'PLAFON', 'pcs', null, 298000, 'kabin'),
  ('69260-0B010', 'PUTARAN REGULATOR LH', 'pcs', null, 77040, 'kabin'),
  ('69260-0B010', 'PUTARAN REGULATOR RH', 'pcs', null, 77040, 'kabin'),
  ('16400-0W140', 'RADIATOR', 'pcs', null, 2897100, 'kabin'),
  ('NPN', 'RADIATOR COOLANT', 'pcs', null, 150000, 'kabin'),
  ('69802-37041', 'REGULATOR KACA PINTU FR LH', 'pcs', null, 2228179, 'kabin'),
  ('69802-37041', 'REGULATOR KACA PINTU FR RH', 'pcs', null, 2228179, 'kabin'),
  ('69802-37041', 'REGULATOR KACA RH', 'pcs', null, 2228179, 'kabin'),
  ('NPN', 'RELAY 4 PCS', 'pcs', null, 60000, 'kabin'),
  ('68151-0W010', 'RUN CHANNEL PINTU FR LH', 'pcs', null, 663400, 'kabin'),
  ('68151-0W010', 'RUN CHANNEL PINTU FR RH', 'pcs', null, 663400, 'kabin'),
  ('77252-0W120', 'SELANG PIPA SOLAR', 'pcs', null, 445000, 'kabin'),
  ('27690-E0250', 'SELENOID TOP ENGINE', 'pcs', null, 495000, 'kabin'),
  ('48511-09180', 'SHOCKBREAKER', 'pcs', null, 600000, 'kabin'),
  ('16711-0W011', 'SHROUD FAN RADIATOR', 'pcs', null, 219780, 'kabin'),
  ('NPN', 'SOLAR', 'liter', null, 6800, 'kabin'),
  ('83110-1740', 'SPEEDOMETER', 'pcs', null, 3987000, 'kabin'),
  ('87810-0W350-B0', 'SPION DALAM KABIN', 'pcs', null, 198000, 'kabin'),
  ('87901-LAA80', 'SPION LH', 'pcs', null, 156000, 'kabin'),
  ('87901-LAA80', 'SPION RH', 'pcs', null, 156000, 'kabin'),
  ('54902-EW010', 'STAY LOCK KABIN BELAKANG', 'pcs', null, 574000, 'kabin'),
  ('75321-0W260', 'STIKER KEDOK "130 MDL DUTRO"', 'pcs', null, 99000, 'kabin'),
  ('75311-F1010', 'STIKER KEDOK "HINO 300"', 'pcs', null, 97000, 'kabin'),
  ('75321-0W260', 'STIKER PINTU LH "TURBO INTERCOOLER"', 'pcs', null, 99000, 'kabin'),
  ('48304-36080', 'STOP PER', 'pcs', null, 70000, 'kabin'),
  ('16470-0W010', 'TABUNG AIR RADIATOR', 'pcs', null, 310500, 'kabin'),
  ('85315-25040', 'TABUNG AIR WIFER', 'pcs', null, 130000, 'kabin'),
  ('44704-0W010', 'TABUNG ANGIN REM', 'pcs', null, 1800000, 'kabin'),
  ('17403-0W020', 'TABUNG KNALPOT', 'pcs', null, 1150000, 'kabin'),
  ('44360-37180', 'TABUNG POWER STEERING', 'pcs', null, 850000, 'kabin'),
  ('NPN', 'TALANG AIR SET', 'pcs', null, 320000, 'kabin'),
  ('87094-0W110', 'TANGKAI SPION LH', 'pcs', null, 514000, 'kabin'),
  ('87094-0W110', 'TANGKAI SPION RH', 'pcs', null, 514000, 'kabin'),
  ('77001-0W032', 'TANGKI SOLAR', 'pcs', null, 5500000, 'kabin'),
  ('90080-LBF33', 'U BOLT PER DAUN', 'pcs', null, 50000, 'kabin'),
  ('45100-0W220-BO', 'WHEEL STIR', 'pcs', null, 1425000, 'kabin'),
  ('40x40x5mm', 'BESI CNP 40 U/FRAME BAWAH LANTAI BOKS', 'batang', null, 1663850, 'boks'),
  ('50x50x5mm', 'BESI CNP 50 U/TULANG DEPAN KIRI BOKS', 'batang', null, 1877850, 'boks'),
  ('50x50x5mm', 'BESI CNP 50 U/TULANG LANTAI DEPAN ATAS', 'batang', null, 1877850, 'boks'),
  ('50x50x5mm', 'BESI CNP 50 U/TULANG LANTAI DEPAN BAWAH', 'batang', null, 1877850, 'boks'),
  ('50x50x5mm', 'BESI CNP 50 U/TULANG LANTAI KIRI ATAS BOKS', 'batang', null, 1877850, 'boks'),
  ('50x50x5mm', 'BESI CNP 50 U/TULANG LANTAI KIRI BAWAH', 'batang', null, 1877850, 'boks'),
  ('BATANG', 'BESI CNP U/PERISAI RH', 'batang', null, 450000, 'boks'),
  ('BATANG', 'BESI PIPA U/ TANGGA TANGKI', 'batang', null, 350000, 'boks'),
  ('BATANG', 'KAYU U/BANTALAN BOKS CHASIS RH - LH', 'batang', null, 670000, 'boks'),
  ('LEMBAR', 'PLAT ESSER U/ TANGGA TANGKI', 'lembar', null, 530000, 'boks'),
  ('120x240x3mm', 'PLAT ESSER U/DINDING DEPAN BOKS', 'lembar', null, 2327250, 'boks'),
  ('120x240x3mm', 'PLAT ESSER U/DINDING KANAN BOKS', 'lembar', null, 2327250, 'boks'),
  ('120x240x3mm', 'PLAT ESSER U/DINDING KIRI BOKS', 'lembar', null, 2327250, 'boks'),
  ('120x240x3mm', 'PLAT ESSER U/LANTAI DEPAN BOKS', 'lembar', null, 2327250, 'boks'),
  ('120x240x3mm', 'PLAT ESSER U/ROOF BOKS', 'lembar', null, 2327250, 'boks'),
  ('SIKA 225', 'SEALANT PUTIH U/BOKS', 'pcs', 'Sika', 133750, 'boks'),
  ('LEMBAR', 'TRIPLEK U/DINDING BOKS DALAM', 'lembar', null, 150000, 'boks'),
  ('NPN', 'U BOLT ANGKUR CHASSIS', 'pcs', null, 230050, 'boks');

update _impor_dutro set vehicle_make = case when section = 'boks' then 'TRUK KECIL' else 'HINO DUTRO' end;

-- 3. Tambahkan yang belum ada (kategori + jenis mobil + nomor part + nama)
insert into public.parts (code, name, unit, brand, ref_sell_price, section, vehicle_make)
select d.code, d.name, d.unit, d.brand, d.ref_sell_price, d.section, d.vehicle_make
  from _impor_dutro d
 where not exists (
         select 1 from public.parts p
          where p.section = d.section
            and p.vehicle_make is not distinct from d.vehicle_make
            and upper(regexp_replace(p.code, '[\s-]', '', 'g')) = upper(regexp_replace(d.code, '[\s-]', '', 'g'))
            and upper(regexp_replace(regexp_replace(btrim(p.name), '\s+', ' ', 'g'), '\s*([/-])\s*', '\1', 'g')) = upper(regexp_replace(regexp_replace(btrim(d.name), '\s+', ' ', 'g'), '\s*([/-])\s*', '\1', 'g'))
       );

drop table _impor_dutro;
