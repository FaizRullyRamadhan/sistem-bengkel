-- =====================================================================
-- 036 — Kop surat hanya bisa diubah oleh Developer
--
--  Sebelumnya Pemilik dan Kepala Bengkel bisa menambah, mengubah,
--  menjadikan utama, menonaktifkan kop surat, dan mengunggah logonya.
--  Sekarang:
--    - Developer: satu-satunya yang boleh menambah / mengubah / menghapus
--      kop surat dan mengunggah / mengganti / menghapus logo kop.
--    - Peran lain: tetap bisa melihat kop dan memilih kop saat membuat
--      atau mencetak estimasi & invoice (tidak berubah).
--  Pengaturan invoice lainnya (PPN & TOP, rekening bank, penandatangan,
--  kolom tambahan) TIDAK berubah.
--
-- Aman dijalankan berulang kali. Jalankan di Supabase SQL Editor setelah 035.
-- =====================================================================

-- Tabel kop surat: baca tetap untuk semua staf cabang, tulis hanya Developer.
drop policy if exists letterheads_select on public.letterheads;
create policy letterheads_select on public.letterheads for select to authenticated
  using (public.can_access_branch(branch_id));

drop policy if exists letterheads_write on public.letterheads;
create policy letterheads_write on public.letterheads for all to authenticated
  using (public.is_developer())
  with check (public.is_developer());

-- Logo kop surat (bucket "branding"): baca tetap, unggah/ganti/hapus hanya Developer.
insert into storage.buckets (id, name, public) values ('branding', 'branding', true)
on conflict (id) do update set public = true;

drop policy if exists branding_select on storage.objects;
create policy branding_select on storage.objects for select to authenticated
  using (bucket_id = 'branding');

drop policy if exists branding_insert on storage.objects;
create policy branding_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'branding' and public.is_developer());

drop policy if exists branding_update on storage.objects;
create policy branding_update on storage.objects for update to authenticated
  using (bucket_id = 'branding' and public.is_developer())
  with check (bucket_id = 'branding' and public.is_developer());

drop policy if exists branding_delete on storage.objects;
create policy branding_delete on storage.objects for delete to authenticated
  using (bucket_id = 'branding' and public.is_developer());
