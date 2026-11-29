-- =====================================================================
-- 018 — Daftar akun pengguna hanya untuk Developer
--
--  Sebelumnya semua staf (termasuk Pemilik) bisa membaca tabel profiles,
--  sehingga daftar akun (nama, email, peran, cabang, status aktif) bisa
--  dilihat. Sekarang:
--    - Developer: melihat & mengelola semua akun (seperti sebelumnya).
--    - Peran lain (termasuk Pemilik): hanya membaca akunnya sendiri.
--  Nama pencatat di Input Jasa tetap tampil lewat creator_name(), yang hanya
--  mengembalikan nama (tanpa email / peran) untuk baris jasa yang memang boleh
--  dilihat pengguna itu.
--
-- Jalankan SEKALI di Supabase SQL Editor setelah 017.
-- =====================================================================

drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_developer());

-- Nama pencatat satu baris Input Jasa (dipakai sebagai kolom terhitung: select=*,creator_name)
create or replace function public.creator_name(j public.wo_jasa) returns text
language sql stable security definer set search_path = public as $$
  select p.full_name
    from public.wo_jasa w
    join public.profiles p on p.id = w.created_by
   where w.id = j.id
     and public.has_role('pemilik','kepala_bengkel','finance')
     and public.can_access_branch(w.branch_id)
$$;
revoke execute on function public.creator_name(public.wo_jasa) from public, anon;
grant execute on function public.creator_name(public.wo_jasa) to authenticated;
