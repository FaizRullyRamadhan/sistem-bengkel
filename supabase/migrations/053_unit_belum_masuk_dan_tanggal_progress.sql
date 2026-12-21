-- =====================================================================
-- 053 — Unit belum masuk (SPK duluan) & tanggal terakhir ubah progress
--
--  1. Work order bisa dicatat sebelum unitnya datang ke bengkel
--     (mis. SPK asuransi sudah terbit, mobil dijadwalkan masuk).
--     - Kolom work_orders.awaiting_unit: true = unit belum masuk.
--     - Selama unit belum masuk, status hanya boleh "Antri" atau "Batal"
--       (dijaga di database).
--     - Saat unit datang (awaiting_unit jadi false), tanggal & jam masuk
--       (entered_at) diisi jam kedatangan. Aplikasi mengirim jam yang
--       dipilih; kalau tidak dikirim, dipakai waktu sekarang.
--     - Work order lama dianggap unitnya sudah masuk.
--
--  2. Kolom work_orders.progress_at: kapan progress terakhir diubah
--     (status, tahap pengerjaan, atau unit datang). Diisi otomatis.
--     Work order lama diisi dari tanggal terakhir yang tercatat.
--
-- Aman dijalankan ulang. Jalankan di Supabase SQL Editor setelah 052.
-- =====================================================================

alter table public.work_orders add column if not exists awaiting_unit boolean not null default false;
alter table public.work_orders add column if not exists progress_at timestamptz;

-- Isi progress_at work order lama (trigger dimatikan sebentar dalam satu blok)
do $$
begin
  alter table public.work_orders disable trigger work_orders_status;
  alter table public.work_orders disable trigger work_orders_invoice_lock;
  alter table public.work_orders disable trigger work_orders_updated;

  update public.work_orders
     set progress_at = greatest(entered_at, started_at, work_stage_at, finished_at, picked_up_at)
   where progress_at is null;

  alter table public.work_orders enable trigger work_orders_status;
  alter table public.work_orders enable trigger work_orders_invoice_lock;
  alter table public.work_orders enable trigger work_orders_updated;
end $$;

alter table public.work_orders alter column progress_at set default now();

-- Trigger status (isi dari 041), ditambah: unit belum masuk & progress_at
create or replace function public.tg_work_order_status() returns trigger
language plpgsql as $$
declare v_has_spk boolean := coalesce(btrim(new.spk_number), '') <> '';
begin
  if new.awaiting_unit and new.status not in ('antri','batal') then
    raise exception 'Unit belum masuk bengkel. Tandai "Unit sudah datang" dulu sebelum mulai dikerjakan.';
  end if;
  if new.status in ('dikerjakan','menunggu_sparepart','selesai','diambil') and not v_has_spk then
    raise exception 'Kendaraan belum SPK. Isi No. SPK dulu sebelum mulai dikerjakan.';
  end if;
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    if new.status = 'dikerjakan' and new.started_at is null then new.started_at := now(); end if;
    if new.status = 'selesai' then
      new.finished_at  := coalesce(new.finished_at, now());
      new.picked_up_at := null;
    end if;
    if new.status = 'diambil' then
      new.finished_at  := coalesce(new.finished_at, now());
      new.picked_up_at := coalesce(new.picked_up_at, now());
    end if;
    -- Dibuka ulang: belum selesai lagi
    if tg_op = 'UPDATE' and new.status in ('antri','dikerjakan','menunggu_sparepart')
       and old.status in ('selesai','diambil') then
      new.finished_at  := null;
      new.picked_up_at := null;
    end if;
  end if;

  -- Unit datang: jam masuk = jam kedatangan (kalau aplikasi tidak mengirim jam lain)
  if tg_op = 'UPDATE' and old.awaiting_unit and not new.awaiting_unit
     and new.entered_at is not distinct from old.entered_at then
    new.entered_at := now();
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

  -- Tanggal terakhir ubah progress
  if tg_op = 'INSERT' then
    new.progress_at := now();
  elsif new.status is distinct from old.status
     or new.work_stage is distinct from old.work_stage
     or new.awaiting_unit is distinct from old.awaiting_unit then
    new.progress_at := now();
  else
    new.progress_at := old.progress_at;
  end if;
  return new;
end $$;

notify pgrst, 'reload schema';
