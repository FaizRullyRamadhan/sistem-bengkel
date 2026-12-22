-- =====================================================================
-- 055 — Nomor nota pembelian di rincian nopol
--
--  Setiap barang gudang yang keluar ke nopol sekarang membawa nota
--  pembelian asalnya (dari batch barang itu), supaya di halaman rincian
--  nopol dan work order nomor notanya bisa diklik ke detail nota.
--
--  nota_no     = nomor nota supplier; kalau kosong, nomor pembelian sistem.
--  purchase_id = kosong bila barangnya belum masuk nota pembelian.
--
--  Hanya menambah dua kolom di dua fungsi baca. Data, omzet, dan modal
--  tidak berubah.
--
-- Aman dijalankan ulang. Jalankan di Supabase SQL Editor setelah 054.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Rincian omzet per nopol (sama dengan 034, ditambah nota)
-- ---------------------------------------------------------------------
drop function if exists public.report_omzet_detail(date, date, uuid);
create function public.report_omzet_detail(p_from date, p_to date, p_branch uuid default null)
returns table (work_order_id uuid, wo_number text, plate_number text, done_date date, source text, kind text,
               item_name text, qty numeric, unit text, unit_price numeric, amount numeric, modal numeric,
               line_date timestamptz, purchase_id uuid, nota_no text)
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
                  or exists (select 1 from public.work_order_items i where i.work_order_id = w.id)
                  or exists (select 1 from public.wo_jasa j where j.work_order_id = w.id))))
  ), lines as (
    select i.work_order_id, 'estimasi'::text as source, i.item_type::text as kind, i.description as item_name,
           i.qty, i.unit, round(i.unit_price * (1 - i.discount_percent / 100), 2) as unit_price,
           i.line_total as amount,
           null::numeric as modal, null::timestamptz as line_date, 1 as grp, i.sort_order,
           null::uuid as batch_id
      from public.work_order_items i
     where i.work_order_id in (select wo.id from wo)
    union all
    select j.work_order_id, 'input_jasa', 'jasa', j.description, j.qty, null::text, j.unit_price, 0::numeric,
           j.amount, j.created_at, 2, 0, null::uuid
      from public.wo_jasa j
     where j.work_order_id in (select wo.id from wo)
    union all
    select m.work_order_id, 'gudang', si.category::text, si.name, -m.qty, si.unit, m.unit_buy_price,
           0::numeric, case when m.unit_buy_price is not null then round(-m.qty * m.unit_buy_price) end,
           m.created_at, 3, 0, m.batch_id
      from public.stock_movements m join public.stock_items si on si.id = m.item_id
     where m.work_order_id in (select wo.id from wo) and m.qty < 0 and m.cancelled_at is null
  )
  select wo.id, wo.number, v.plate_number,
         case when wo.status in ('selesai','diambil') then (wo.finished_at at time zone 'Asia/Jakarta')::date end,
         l.source, l.kind, l.item_name, l.qty, l.unit, l.unit_price, l.amount, l.modal, l.line_date,
         p.id, coalesce(nullif(btrim(p.supplier_invoice_no), ''), p.number)
    from lines l
    join wo on wo.id = l.work_order_id
    join public.vehicles v on v.id = wo.vehicle_id
    left join public.stock_batches b on b.id = l.batch_id
    left join public.purchase_items pi on pi.id = b.purchase_item_id
    left join public.purchases p on p.id = pi.purchase_id
   order by v.plate_number, wo.finished_at nulls last, l.grp,
            case l.kind when 'sparepart' then 0 when 'jasa' then 1 else 2 end, l.sort_order, l.line_date;
end $$;

revoke execute on function public.report_omzet_detail(date, date, uuid) from public, anon;
grant execute on function public.report_omzet_detail(date, date, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 2. Barang gudang di halaman work order (sama dengan 015, ditambah nota)
-- ---------------------------------------------------------------------
drop function if exists public.wo_stock_issues(uuid);
create function public.wo_stock_issues(p_wo uuid)
returns table (movement_id uuid, created_at timestamptz, item_id uuid, item_code text, item_name text, category text,
               unit text, batch_code text, qty numeric, unit_sell_price numeric, unit_buy_price numeric,
               notes text, cancelled_at timestamptz, purchase_id uuid, nota_no text)
language plpgsql stable security definer set search_path = public as $$
declare v_branch uuid;
        v_buy boolean := public.has_role('pemilik','kepala_bengkel','finance','gudang');
begin
  select w.branch_id into v_branch from public.work_orders w where w.id = p_wo;
  if v_branch is null or not public.can_access_branch(v_branch)
     or not public.has_role('pemilik','kepala_bengkel','admin','finance','gudang') then return; end if;
  return query
    select m.id, m.created_at, m.item_id, si.code, si.name, si.category, si.unit, b.batch_code, -m.qty,
           m.unit_sell_price, case when v_buy then m.unit_buy_price end, m.notes, m.cancelled_at,
           p.id, coalesce(nullif(btrim(p.supplier_invoice_no), ''), p.number)
      from public.stock_movements m
      join public.stock_items si on si.id = m.item_id
      left join public.stock_batches b on b.id = m.batch_id
      left join public.purchase_items pi on pi.id = b.purchase_item_id
      left join public.purchases p on p.id = pi.purchase_id
     where m.work_order_id = p_wo and m.qty < 0
     order by m.created_at;
end $$;

revoke execute on function public.wo_stock_issues(uuid) from public, anon;
grant execute on function public.wo_stock_issues(uuid) to authenticated;
