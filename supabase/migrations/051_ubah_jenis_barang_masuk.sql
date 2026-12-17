-- =====================================================================
-- 051 — Jenis barang masuk bisa diubah
--
--  Gudang yang salah pilih jenis (mis. "Stok awal", padahal barang dari
--  supplier) bisa mengganti jenisnya lewat "Ubah" di kartu stok.
--  Stok tidak berubah; hanya jenis catatan masuk & asal batchnya.
--  Setelah diganti ke "Dari supplier (nota menyusul)", barangnya muncul di
--  daftar tarikan Finance di menu Pembelian.
--  Barang yang sudah masuk nota pembelian tidak bisa diganti jenisnya
--  (lepas dulu dari notanya).
--
-- Aman dijalankan ulang. Jalankan di Supabase SQL Editor setelah 050.
-- =====================================================================

drop function if exists public.update_stock_in(uuid, numeric, text);

create or replace function public.update_stock_in(
  p_movement uuid, p_qty numeric, p_notes text default null, p_type public.stock_move_type default null
) returns void
language plpgsql security definer set search_path = public as $$
declare v_m public.stock_movements; v_b public.stock_batches; v_used numeric;
        v_type public.stock_move_type;
begin
  if not public.has_role('pemilik','kepala_bengkel','gudang') then
    raise exception 'Hanya Gudang, Kepala Bengkel, atau Pemilik yang bisa mengubah barang masuk';
  end if;
  select * into v_m from public.stock_movements where id = p_movement for update;
  if not found or not public.can_access_branch(v_m.branch_id) then raise exception 'Data barang masuk tidak ditemukan'; end if;
  if v_m.qty <= 0 or v_m.batch_id is null or v_m.reversal_of is not null or v_m.ref_table is not null
     or v_m.movement_type not in ('masuk_pembelian','saldo_awal','masuk_retur','masuk_penyesuaian') then
    raise exception 'Barang ini sudah masuk nota pembelian, jadi diubah lewat menu Pembelian.';
  end if;
  if exists (select 1 from public.stock_movements
              where batch_id = v_m.batch_id and qty > 0 and id <> v_m.id and reversal_of is null) then
    raise exception 'Batch ini punya catatan masuk lain, jadi tidak bisa diubah di sini';
  end if;
  if coalesce(p_qty, 0) <= 0 then raise exception 'Jumlah masuk harus lebih dari 0'; end if;
  v_type := coalesce(p_type, v_m.movement_type);
  if v_type not in ('masuk_pembelian','saldo_awal','masuk_retur','masuk_penyesuaian') then
    raise exception 'Jenis barang masuk tidak dikenal';
  end if;

  select * into v_b from public.stock_batches where id = v_m.batch_id for update;
  if v_b.purchase_item_id is not null then
    raise exception 'Barang ini sudah masuk nota pembelian, jadi diubah lewat menu Pembelian.';
  end if;
  v_used := v_b.qty_in - v_b.qty_remaining;
  if p_qty < v_used then
    raise exception 'Sudah keluar % dari batch % ini, jadi jumlah masuk tidak boleh kurang dari itu',
      trim_scale(v_used), coalesce(v_b.batch_code, '');
  end if;

  update public.stock_batches
     set qty_in = p_qty, qty_remaining = qty_remaining + (p_qty - qty_in), notes = nullif(btrim(p_notes), ''),
         source = case v_type when 'masuk_pembelian' then 'pembelian' when 'masuk_retur' then 'retur'
                              when 'saldo_awal' then 'saldo_awal' else 'penyesuaian' end
   where id = v_b.id;
  update public.stock_movements set qty = p_qty, notes = nullif(btrim(p_notes), ''), movement_type = v_type
   where id = p_movement;
end $$;

notify pgrst, 'reload schema';
