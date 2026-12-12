-- =====================================================================
-- 030 — Tahapan pengerjaan di dalam status "Dikerjakan"
--
--  Status "Dikerjakan" sekarang punya tahapan (khusus kerja body repair):
--    1. Bongkar            (bongkar)
--    2. Ketok dan Las      (ketok_las)
--    3. Pendempulan        (dempul)
--    4. Pengecatan         (cat)
--    5. Poles & Pasang     (poles_pasang)
--    6. Finishing          (finishing)
--    7. Selesai/Siap Diambil = status "Selesai" yang sudah ada
--
--  - Kolom work_orders.work_stage menyimpan tahap saat ini,
--    work_orders.work_stage_at menyimpan kapan tahap itu dimulai.
--  - Begitu status jadi "Dikerjakan" dan tahap masih kosong, tahap
--    otomatis diisi "Bongkar". Kembali ke "Antri" mengosongkan tahap.
--    Saat "Menunggu Sparepart" tahap disimpan, supaya terlihat
--    pengerjaan berhenti di tahap mana.
--  - Aturan lama tetap: Dikerjakan wajib sudah ada No. SPK.
--
-- Jalankan SEKALI di Supabase SQL Editor setelah 029 (aman diulang).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Kolom baru
-- ---------------------------------------------------------------------
alter table public.work_orders add column if not exists work_stage text;
alter table public.work_orders add column if not exists work_stage_at timestamptz;

alter table public.work_orders drop constraint if exists work_orders_work_stage_check;
alter table public.work_orders add constraint work_orders_work_stage_check
  check (work_stage is null or work_stage in ('bongkar','ketok_las','dempul','cat','poles_pasang','finishing'));

-- ---------------------------------------------------------------------
-- 2. Trigger status: isi / kosongkan tahap otomatis
--    (isi lama dari 001 tetap sama, hanya ditambah bagian tahap)
-- ---------------------------------------------------------------------
create or replace function public.tg_work_order_status() returns trigger
language plpgsql as $$
declare v_has_spk boolean := coalesce(btrim(new.spk_number), '') <> '';
begin
  if new.status in ('dikerjakan','menunggu_sparepart','selesai','diambil') and not v_has_spk then
    raise exception 'Kendaraan belum SPK. Isi No. SPK dulu sebelum mulai dikerjakan.';
  end if;
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    if new.status = 'dikerjakan' and new.started_at is null then new.started_at := now(); end if;
    if new.status = 'selesai'    then new.finished_at  := coalesce(new.finished_at, now()); end if;
    if new.status = 'diambil'    then
      new.finished_at  := coalesce(new.finished_at, now());
      new.picked_up_at := coalesce(new.picked_up_at, now());
    end if;
  end if;

  -- Tahapan pengerjaan
  if new.status = 'antri' then
    new.work_stage := null;
  elsif new.status = 'dikerjakan' and new.work_stage is null then
    new.work_stage := 'bongkar';
  end if;
  if new.work_stage is null then
    new.work_stage_at := null;
  elsif tg_op = 'INSERT' or new.work_stage is distinct from old.work_stage then
    new.work_stage_at := now();
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------
-- 3. Kendaraan yang sedang Dikerjakan / Menunggu Sparepart diisi tahap
--    "Bongkar". Trigger kunci (status, invoice) dimatikan sebentar
--    hanya untuk pengisian ini, lalu langsung dinyalakan lagi. Semua
--    dalam satu blok, jadi kalau gagal tidak ada trigger yang tertinggal mati.
-- ---------------------------------------------------------------------
do $$
begin
  alter table public.work_orders disable trigger work_orders_status;
  alter table public.work_orders disable trigger work_orders_invoice_lock;

  update public.work_orders
     set work_stage = 'bongkar',
         work_stage_at = coalesce(started_at, now())
   where status in ('dikerjakan','menunggu_sparepart')
     and work_stage is null;

  alter table public.work_orders enable trigger work_orders_status;
  alter table public.work_orders enable trigger work_orders_invoice_lock;
end $$;
