-- =====================================================================
-- 043 — Riwayat barang keluar gudang
--
--  Daftar semua barang keluar di satu cabang (ke nopol, retur supplier,
--  rusak, penyesuaian) lengkap dengan tanggal & jam, nopol, no. WO,
--  pelanggan, dan siapa yang mencatat. Bisa dicari per nopol, no. WO,
--  nama/kode barang, atau keterangan, dan disaring per rentang tanggal.
--
--  Ubah jumlah dan hapus barang keluar memakai fungsi yang sudah ada
--  (update_stock_out dan cancel_stock_out), jadi stok batch ikut
--  dikembalikan dengan benar dan jejaknya tetap ada di kartu stok.
--
--  Harga jual hanya dikirim ke peran yang boleh melihatnya (Gudang tidak),
--  harga beli hanya ke peran yang boleh melihat modal.
--
-- Aman dijalankan ulang.
-- =====================================================================

create index if not exists stock_movements_branch_created_idx
  on public.stock_movements (branch_id, created_at desc);

drop function if exists public.stock_out_history(uuid, date, date, text, boolean);
create or replace function public.stock_out_history(
  p_branch uuid default null,
  p_from date default null,
  p_to date default null,
  p_term text default null,
  p_include_cancelled boolean default false
) returns setof jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_branch uuid := coalesce(p_branch, public.my_branch());
        v_sell boolean := public.has_role('pemilik','kepala_bengkel','admin','finance');
        v_buy  boolean := public.has_role('pemilik','kepala_bengkel','finance','gudang');
        v_t    text := lower(coalesce(btrim(p_term), ''));
        v_tp   text := replace(lower(coalesce(btrim(p_term), '')), ' ', '');
begin
  if not public.can_access_branch(v_branch)
     or not public.has_role('pemilik','kepala_bengkel','admin','finance','gudang') then
    return;
  end if;
  return query
    select jsonb_build_object(
             'id', m.id,
             'created_at', m.created_at,
             'movement_type', m.movement_type,
             'qty', m.qty,
             'notes', m.notes,
             'ref_table', m.ref_table,
             'cancelled_at', m.cancelled_at,
             'work_order_id', m.work_order_id,
             'item_id', m.item_id,
             'item_name', i.name,
             'item_code', i.code,
             'unit', i.unit,
             'category', i.category,
             'batch_code', b.batch_code,
             'wo_number', w.number,
             'plate_number', v.plate_number,
             'customer_name', c.name,
             'created_by_name', pr.full_name,
             'unit_sell_price', case when v_sell then m.unit_sell_price end,
             'unit_buy_price',  case when v_buy  then m.unit_buy_price  end)
      from public.stock_movements m
      join public.stock_items i on i.id = m.item_id
      left join public.stock_batches b on b.id = m.batch_id
      left join public.work_orders w on w.id = m.work_order_id
      left join public.vehicles v on v.id = w.vehicle_id
      left join public.customers c on c.id = w.customer_id
      left join public.profiles pr on pr.id = m.created_by
     where m.branch_id = v_branch
       and m.qty < 0
       and m.movement_type in ('keluar_work_order','keluar_retur_supplier','keluar_rusak','keluar_penyesuaian','transfer_keluar')
       and (p_include_cancelled or m.cancelled_at is null)
       -- rentang tanggal mengikuti jam Indonesia (WIB)
       and (p_from is null or m.created_at >= (p_from::timestamp at time zone 'Asia/Jakarta'))
       and (p_to   is null or m.created_at <  ((p_to + 1)::timestamp at time zone 'Asia/Jakarta'))
       and (v_t = ''
            or strpos(replace(lower(coalesce(v.plate_number, '')), ' ', ''), v_tp) > 0
            or strpos(lower(coalesce(w.number, '')), v_t) > 0
            or strpos(replace(lower(coalesce(w.spk_number, '')), ' ', ''), v_tp) > 0
            or strpos(lower(i.name), v_t) > 0
            or strpos(lower(coalesce(i.code, '')), v_t) > 0
            or strpos(lower(coalesce(c.name, '')), v_t) > 0
            or strpos(lower(coalesce(m.notes, '')), v_t) > 0)
     order by m.created_at desc
     limit 1000;
end $$;

grant execute on function public.stock_out_history(uuid, date, date, text, boolean) to authenticated;
