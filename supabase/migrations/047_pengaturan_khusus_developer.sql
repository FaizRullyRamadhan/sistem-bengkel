-- =====================================================================
-- 047 — Halaman Pengaturan (cabang & PPN cabang) hanya untuk Developer
--
--  Sebelumnya Pemilik juga bisa membuka halaman Pengaturan dan
--  menambah / mengubah cabang (kode, nama, alamat, tarif PPN, logo).
--  Sekarang:
--    - Developer: satu-satunya yang boleh menambah / mengubah / menghapus
--      data cabang. Menu dan halaman Pengaturan juga hanya tampil untuk
--      Developer (diatur di aplikasi).
--    - Peran lain (termasuk Pemilik): tetap bisa MEMBACA data cabang,
--      karena dipakai di estimasi, invoice, dan laporan.
--  Kop surat sudah khusus Developer sejak 036 (tidak berubah).
--  Pengaturan Invoice (PPN & TOP, rekening, penandatangan) TIDAK berubah.
--
-- Aman dijalankan berulang kali. Jalankan di Supabase SQL Editor setelah 046.
-- =====================================================================

drop policy if exists branches_select on public.branches;
create policy branches_select on public.branches for select to authenticated
  using (public.my_role() is not null);

drop policy if exists branches_write on public.branches;
create policy branches_write on public.branches for all to authenticated
  using (public.is_developer())
  with check (public.is_developer());
