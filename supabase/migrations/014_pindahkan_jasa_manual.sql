-- =====================================================================
-- 014 — Rapikan jasa yang masih ditambahkan lewat tombol lama "+ Jasa" di work order
--
-- Setelah 013, jasa untuk omzet diinput di menu "Input Jasa" (tabel wo_jasa).
-- Aplikasi versi lama (belum dimuat ulang) masih punya tombol "+ Jasa" yang
-- menyimpan jasa ke baris work order, sehingga jasanya tidak muncul di omzet.
-- Pembaruan ini:
--  1. Memindahkan semua jasa manual di work order (bagian "Tambahan di work order")
--     ke Input Jasa (wo_jasa), supaya masuk omzet dan bisa diubah / dihapus di sana.
--     Baris yang sudah disalin oleh 013 tidak disalin dua kali.
--  2. Menghapus baris jasa manual itu dari work order, kecuali work order yang sudah
--     masuk invoice terbit (nilai invoice terbit tidak diubah). Tagihan sekarang
--     murni dari estimasi.
--  3. Tombol lama "+ Jasa" / "Ubah" di aplikasi versi lama sekarang menolak dengan
--     pesan untuk memuat ulang aplikasi.
--
-- Jalankan SEKALI di Supabase SQL Editor setelah 013.
-- =====================================================================

-- 1. Salin jasa manual yang belum ada di wo_jasa
insert into public.wo_jasa (branch_id, work_order_id, service_id, description, qty, unit_price, notes, created_by)
select w.branch_id, i.work_order_id, i.service_id, i.description, i.qty,
       round(i.unit_price * (1 - coalesce(i.discount_percent, 0) / 100), 2),
       'Dipindahkan dari jasa yang ditambahkan di work order', null
  from public.work_order_items i
  join public.work_orders w on w.id = i.work_order_id
 where i.item_type = 'jasa' and i.manual_line
   and not exists (select 1 from public.wo_jasa j
                    where j.work_order_id = i.work_order_id
                      and j.description = i.description
                      and j.qty = i.qty
                      and j.unit_price = round(i.unit_price * (1 - coalesce(i.discount_percent, 0) / 100), 2));

-- 2. Hapus dari work order (tagihan) jika work order belum masuk invoice terbit
delete from public.work_order_items i
 where i.item_type = 'jasa' and i.manual_line
   and not public.wo_is_invoiced(i.work_order_id);

-- Hitung ulang total draf invoice (nilainya diambil dari work order)
select public.recalc_invoice(v.id) from public.invoices v where v.status = 'draf';

-- 3. Tombol jasa lama di work order: arahkan ke menu Input Jasa
create or replace function public.save_wo_service(
  p_wo uuid, p_item uuid, p_service uuid, p_description text, p_qty numeric, p_unit_price numeric, p_discount numeric default 0
) returns uuid
language plpgsql security definer set search_path = public as $$
begin
  raise exception 'Aplikasi Anda masih versi lama. Tutup lalu buka lagi aplikasinya (di komputer: Ctrl+Shift+R), lalu input jasa lewat menu Input Jasa.';
end $$;

create or replace function public.delete_wo_service(p_item uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  raise exception 'Aplikasi Anda masih versi lama. Tutup lalu buka lagi aplikasinya (di komputer: Ctrl+Shift+R), lalu ubah jasa lewat menu Input Jasa.';
end $$;
