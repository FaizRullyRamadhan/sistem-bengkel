-- =====================================================================
-- 026 — Omzet dihitung dari harga di estimasi, modal dari harga beli gudang
--
--  - Omzet per kendaraan = sparepart + jasa dari estimasi yang sudah masuk
--    work order (harga jual di estimasi, setelah diskon per baris) dikurangi
--    diskon total estimasi.
--  - Sparepart di estimasi yang TIDAK JADI DIGANTI tidak dihitung ke omzet.
--    Tandai barisnya "Tidak diganti" di halaman work order (Pemilik, Kepala
--    Bengkel, Finance). Tanda ini hanya untuk laporan omzet; tagihan
--    (invoice) tetap dari estimasi. Tanda ini boleh diubah walaupun work
--    order sudah masuk invoice terbit.
--  - Modal = harga beli batch semua sparepart & material yang dikeluarkan
--    Gudang ke nopol itu (sama seperti sebelumnya).
--  - Laba kotor = omzet − modal.
--  - Jasa dari menu Input Jasa tidak lagi dihitung ke omzet.
--
-- Jalankan SEKALI di Supabase SQL Editor setelah 025.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Penanda sparepart estimasi yang tidak jadi diganti
-- ---------------------------------------------------------------------
alter table public.work_order_items
  add column if not exists not_replaced boolean not null default false;

-- Kunci invoice: perubahan yang HANYA mengubah penanda "tidak diganti" tetap boleh
create or replace function public.tg_wo_item_invoice_lock() returns trigger
language plpgsql as $$
begin
  -- line_total (kolom generated) belum terisi di NEW pada trigger BEFORE, jadi tidak ikut dibandingkan
  if tg_op = 'UPDATE' and (to_jsonb(new) - 'not_replaced' - 'line_total') = (to_jsonb(old) - 'not_replaced' - 'line_total') then
    return new;
  end if;
  if public.wo_is_invoiced(coalesce(new.work_order_id, old.work_order_id)) then
    raise exception 'Work order ini sudah masuk invoice terbit. Batalkan invoice dulu untuk mengubah pekerjaan.';
  end if;
  return coalesce(new, old);
end $$;

create or replace function public.set_wo_item_replaced(p_item uuid, p_replaced boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v public.work_order_items;
begin
  select * into v from public.work_order_items where id = p_item;
  if not found then raise exception 'Baris pekerjaan tidak ditemukan'; end if;
  perform public.wo_check_access(v.work_order_id, 'pemilik', 'kepala_bengkel', 'finance');
  if v.item_type <> 'sparepart' then raise exception 'Hanya sparepart yang bisa ditandai tidak diganti'; end if;
  update public.work_order_items set not_replaced = not coalesce(p_replaced, true) where id = p_item;
end $$;
revoke execute on function public.set_wo_item_replaced(uuid, boolean) from public, anon;
grant execute on function public.set_wo_item_replaced(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------
-- 2. Laporan omzet & laba per work order (nopol)
--  - work order Selesai/Diambil dengan tanggal selesai di periode, dan
--  - work order yang belum selesai tetapi sudah ada estimasi / barang gudang (done_date kosong).
-- ---------------------------------------------------------------------
drop function if exists public.report_omzet(date, date, uuid);
create function public.report_omzet(p_from date, p_to date, p_branch uuid default null)
returns table (work_order_id uuid, wo_number text, spk_number text, plate_number text, customer_name text,
               insurer_name text, status public.wo_status, done_date date, jasa numeric, sparepart numeric,
               diskon numeric, modal_sparepart numeric, modal_material numeric, not_replaced numeric)
language plpgsql stable security definer set search_path = public as $$
declare v_branch uuid := coalesce(p_branch, public.my_branch());
begin
  if not public.can_access_branch(v_branch) or not public.has_role('pemilik','kepala_bengkel','finance') then return; end if;
  return query
  with wo as (
    select w.* from public.work_orders w
     where w.branch_id = v_branch
       and ((w.status in ('selesai','diambil')
             and (w.finished_at at time zone 'Asia/Jakarta')::date between p_from and p_to)
            or (w.status in ('antri','dikerjakan','menunggu_sparepart')
             and (exists (select 1 from public.stock_movements m where m.work_order_id = w.id)
                  or exists (select 1 from public.work_order_items i where i.work_order_id = w.id))))
  ), est as (
    select i.work_order_id,
           sum(i.line_total) filter (where i.item_type = 'jasa') as js,
           sum(i.line_total) filter (where i.item_type = 'sparepart' and not i.not_replaced) as sp,
           sum(i.line_total) filter (where i.item_type = 'sparepart' and i.not_replaced) as nr
      from public.work_order_items i
     where i.work_order_id in (select wo.id from wo)
     group by i.work_order_id
  ), mv as (
    select m.work_order_id,
           sum(-m.qty * coalesce(m.unit_buy_price, 0)) filter (where si.category = 'sparepart') as msp,
           sum(-m.qty * coalesce(m.unit_buy_price, 0)) filter (where si.category = 'material')  as mmt
      from public.stock_movements m join public.stock_items si on si.id = m.item_id
     where m.work_order_id in (select wo.id from wo)
     group by m.work_order_id
  )
  select wo.id, wo.number, wo.spk_number, v.plate_number, c.name, ins.name, wo.status,
         case when wo.status in ('selesai','diambil') then (wo.finished_at at time zone 'Asia/Jakarta')::date end,
         round(coalesce(est.js, 0)), round(coalesce(est.sp, 0)),
         -- diskon total estimasi, tidak lebih besar dari nilai yang dihitung
         round(least(coalesce(wo.discount_total, 0), coalesce(est.js, 0) + coalesce(est.sp, 0))),
         round(coalesce(mv.msp, 0)), round(coalesce(mv.mmt, 0)), round(coalesce(est.nr, 0))
    from wo
    join public.vehicles v on v.id = wo.vehicle_id
    left join public.customers c on c.id = wo.customer_id
    left join public.customers ins on ins.id = wo.insurer_id
    left join est on est.work_order_id = wo.id
    left join mv on mv.work_order_id = wo.id
   order by wo.finished_at nulls last, wo.number;
end $$;

-- ---------------------------------------------------------------------
-- 3. Rincian per nopol
--    source = 'estimasi': sparepart & jasa yang dijual (harga estimasi, setelah diskon baris);
--             amount 0 bila sparepart ditandai tidak diganti (not_replaced = true)
--    source = 'gudang'  : sparepart & material yang keluar dari gudang; amount 0, modal = harga beli batch
--                         (modal kosong bila harga beli belum diisi)
-- ---------------------------------------------------------------------
drop function if exists public.report_omzet_detail(date, date, uuid);
create function public.report_omzet_detail(p_from date, p_to date, p_branch uuid default null)
returns table (work_order_id uuid, wo_number text, plate_number text, done_date date, source text, kind text,
               item_name text, qty numeric, unit text, unit_price numeric, amount numeric, modal numeric,
               not_replaced boolean, line_date timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare v_branch uuid := coalesce(p_branch, public.my_branch());
begin
  if not public.can_access_branch(v_branch) or not public.has_role('pemilik','kepala_bengkel','finance') then return; end if;
  return query
  with wo as (
    select w.* from public.work_orders w
     where w.branch_id = v_branch
       and ((w.status in ('selesai','diambil')
             and (w.finished_at at time zone 'Asia/Jakarta')::date between p_from and p_to)
            or (w.status in ('antri','dikerjakan','menunggu_sparepart')
             and (exists (select 1 from public.stock_movements m where m.work_order_id = w.id)
                  or exists (select 1 from public.work_order_items i where i.work_order_id = w.id))))
  ), lines as (
    select i.work_order_id, 'estimasi'::text as source, i.item_type::text as kind, i.description as item_name,
           i.qty, i.unit, round(i.unit_price * (1 - i.discount_percent / 100), 2) as unit_price,
           case when i.not_replaced then 0::numeric else i.line_total end as amount,
           null::numeric as modal, i.not_replaced, null::timestamptz as line_date, i.sort_order
      from public.work_order_items i
     where i.work_order_id in (select wo.id from wo)
    union all
    select m.work_order_id, 'gudang', si.category::text, si.name, -m.qty, si.unit, m.unit_buy_price,
           0::numeric, case when m.unit_buy_price is not null then round(-m.qty * m.unit_buy_price) end,
           false, m.created_at, 0
      from public.stock_movements m join public.stock_items si on si.id = m.item_id
     where m.work_order_id in (select wo.id from wo) and m.qty < 0 and m.cancelled_at is null
  )
  select wo.id, wo.number, v.plate_number,
         case when wo.status in ('selesai','diambil') then (wo.finished_at at time zone 'Asia/Jakarta')::date end,
         l.source, l.kind, l.item_name, l.qty, l.unit, l.unit_price, l.amount, l.modal, l.not_replaced, l.line_date
    from lines l
    join wo on wo.id = l.work_order_id
    join public.vehicles v on v.id = wo.vehicle_id
   order by v.plate_number, wo.finished_at nulls last, l.source,
            case l.kind when 'sparepart' then 0 when 'jasa' then 1 else 2 end, l.sort_order, l.line_date;
end $$;

revoke execute on function public.report_omzet(date, date, uuid) from public, anon;
revoke execute on function public.report_omzet_detail(date, date, uuid) from public, anon;
grant execute on function public.report_omzet(date, date, uuid) to authenticated;
grant execute on function public.report_omzet_detail(date, date, uuid) to authenticated;
