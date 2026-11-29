-- =====================================================================
-- 017 — Masukan Pemilik: harga beli opsional & rincian laporan per nopol
--
--  1. Barang masuk di Gudang (stok awal / retur / penyesuaian) boleh tanpa
--     harga beli. Batch seperti itu ditandai "harga beli belum diisi" dan
--     harga belinya diisi kemudian oleh Finance (atau Pemilik / Kepala
--     Bengkel) lewat "Ubah harga". Modal barang yang sudah keluar dari batch
--     itu ikut terisi. Pembelian dari supplier tetap wajib harga beli
--     (menentukan hutang).
--  2. Laporan omzet: rincian per nopol, yaitu sparepart & material yang
--     dikeluarkan Gudang (harga jual) dan jasa yang diinput Finance.
--
-- Jalankan SEKALI di Supabase SQL Editor setelah 016.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Harga beli boleh kosong (= belum diisi)
-- ---------------------------------------------------------------------
alter table public.stock_batches alter column buy_price drop not null;

create or replace function public.stock_in_internal(
  p_branch uuid, p_item uuid, p_qty numeric, p_buy numeric, p_sell numeric,
  p_type public.stock_move_type, p_notes text, p_ref_table text default null, p_ref_id uuid default null,
  p_purchase_item uuid default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_batch uuid;
begin
  if coalesce(p_qty, 0) <= 0 then raise exception 'Jumlah masuk harus lebih dari 0'; end if;
  if coalesce(p_buy, 0) < 0 or coalesce(p_sell, 0) < 0 then raise exception 'Harga tidak boleh minus'; end if;
  if not exists (select 1 from public.stock_items where id = p_item) then raise exception 'Barang gudang tidak ditemukan'; end if;

  -- Harga beli kosong disimpan kosong (belum diisi), bukan 0
  insert into public.stock_batches (branch_id, item_id, batch_code, qty_in, qty_remaining, buy_price, sell_price,
                                    source, purchase_item_id, notes)
  values (p_branch, p_item, public.next_batch_code(p_branch, p_item), p_qty, p_qty, p_buy, coalesce(p_sell, 0),
          case p_type when 'masuk_pembelian' then 'pembelian' when 'masuk_retur' then 'retur'
                      when 'saldo_awal' then 'saldo_awal' else 'penyesuaian' end,
          p_purchase_item, nullif(btrim(p_notes), ''))
  returning id into v_batch;

  insert into public.stock_movements (branch_id, item_id, batch_id, movement_type, qty, ref_table, ref_id, notes,
                                      unit_buy_price, unit_sell_price)
  values (p_branch, p_item, v_batch, p_type, p_qty, p_ref_table, p_ref_id, nullif(btrim(p_notes), ''),
          p_buy, coalesce(p_sell, 0));
  return v_batch;
end $$;
revoke execute on function public.stock_in_internal(uuid, uuid, numeric, numeric, numeric, public.stock_move_type, text, text, uuid, uuid)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. Rincian laporan omzet per nopol (work order yang sama dengan report_omzet):
--    - sparepart / material: barang keluar Gudang ke work order itu yang tidak dibatalkan
--      (harga jual saat keluar; modal = harga beli batch, kosong bila belum diisi)
--    - jasa: jasa yang diinput per nopol (menu Input Jasa)
-- ---------------------------------------------------------------------
create or replace function public.report_omzet_detail(p_from date, p_to date, p_branch uuid default null)
returns table (work_order_id uuid, wo_number text, plate_number text, done_date date, kind text,
               item_name text, qty numeric, unit text, unit_price numeric, amount numeric, modal numeric, line_date timestamptz)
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
                  or exists (select 1 from public.wo_jasa j where j.work_order_id = w.id))))
  ), lines as (
    select m.work_order_id, si.category::text as kind, si.name as item_name, -m.qty as qty, si.unit,
           m.unit_sell_price as unit_price, round(-m.qty * coalesce(m.unit_sell_price, 0)) as amount,
           case when m.unit_buy_price is not null then round(-m.qty * m.unit_buy_price) end as modal, m.created_at as line_date
      from public.stock_movements m join public.stock_items si on si.id = m.item_id
     where m.work_order_id in (select wo.id from wo) and m.qty < 0 and m.cancelled_at is null
    union all
    select j.work_order_id, 'jasa', j.description, j.qty, null::text, j.unit_price, j.amount, null::numeric, j.created_at
      from public.wo_jasa j
     where j.work_order_id in (select wo.id from wo)
  )
  select wo.id, wo.number, v.plate_number,
         case when wo.status in ('selesai','diambil') then (wo.finished_at at time zone 'Asia/Jakarta')::date end,
         l.kind, l.item_name, l.qty, l.unit, l.unit_price, l.amount, l.modal, l.line_date
    from lines l
    join wo on wo.id = l.work_order_id
    join public.vehicles v on v.id = wo.vehicle_id
   order by v.plate_number, wo.finished_at nulls last, case l.kind when 'jasa' then 1 else 0 end, l.line_date;
end $$;
