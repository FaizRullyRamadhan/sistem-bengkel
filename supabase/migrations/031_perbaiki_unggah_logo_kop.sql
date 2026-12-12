-- =====================================================================
-- 031 — Perbaiki simpan kop surat yang gagal saat mengganti logo
--
--  Bucket "branding" (logo kop surat) hanya punya aturan insert, update, dan
--  delete. Supabase Storage juga butuh aturan SELECT untuk mengunggah file,
--  jadi unggah logo ditolak ("new row violates row-level security policy")
--  di semua akun, dan kop surat tidak tersimpan.
--
--  Aturan di sini: Pemilik, Developer, dan Kepala Bengkel boleh membaca,
--  mengunggah, mengganti, dan menghapus file di bucket branding. Logo tetap
--  bisa dilihat siapa saja lewat URL publik (bucket publik).
--
-- Aman dijalankan berulang kali. Jalankan di Supabase SQL Editor setelah 030.
-- =====================================================================

insert into storage.buckets (id, name, public) values ('branding', 'branding', true)
on conflict (id) do update set public = true;

drop policy if exists branding_select on storage.objects;
create policy branding_select on storage.objects for select to authenticated
  using (bucket_id = 'branding');

drop policy if exists branding_insert on storage.objects;
create policy branding_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'branding' and public.has_role('pemilik','kepala_bengkel'));

drop policy if exists branding_update on storage.objects;
create policy branding_update on storage.objects for update to authenticated
  using (bucket_id = 'branding' and public.has_role('pemilik','kepala_bengkel'))
  with check (bucket_id = 'branding' and public.has_role('pemilik','kepala_bengkel'));

drop policy if exists branding_delete on storage.objects;
create policy branding_delete on storage.objects for delete to authenticated
  using (bucket_id = 'branding' and public.has_role('pemilik','kepala_bengkel'));

-- Jaga-jaga: aturan tabel kop surat (dari 019) dipasang ulang apa adanya.
drop policy if exists letterheads_select on public.letterheads;
create policy letterheads_select on public.letterheads for select to authenticated
  using (public.can_access_branch(branch_id));
drop policy if exists letterheads_write on public.letterheads;
create policy letterheads_write on public.letterheads for all to authenticated
  using (public.has_role('pemilik','kepala_bengkel') and public.can_access_branch(branch_id))
  with check (public.has_role('pemilik','kepala_bengkel') and public.can_access_branch(branch_id));
