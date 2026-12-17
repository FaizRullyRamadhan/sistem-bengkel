-- =====================================================================
-- 052 — Foto nota pembelian
--
--  Saat mencatat / mengubah pembelian, foto nota supplier bisa diunggah
--  (boleh lebih dari satu, mis. nota beberapa lembar). Foto dikecilkan dulu
--  di aplikasi (JPEG, sisi terpanjang maks. 1600 px) supaya hemat
--  penyimpanan tetapi tulisannya tetap terbaca.
--
--  - Kolom purchases.photo_paths: daftar file di bucket "nota".
--  - Bucket "nota" privat (dibuka lewat tautan sementara), maks. 2 MB/file,
--    hanya gambar. File disimpan di folder <id cabang>/.
--  - Lihat: Pemilik, Kepala Bengkel, Finance, Gudang (sama dengan pembelian).
--    Unggah / hapus: Pemilik, Finance, Gudang.
--
-- Aman dijalankan ulang. Jalankan di Supabase SQL Editor setelah 051.
-- =====================================================================

alter table public.purchases add column if not exists photo_paths text[] not null default '{}';

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('nota', 'nota', false, 2097152, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Folder pertama = id cabang yang bisa diakses
create or replace function public._nota_folder_ok(p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.branches b
                  where b.id::text = split_part(p_name, '/', 1) and public.can_access_branch(b.id));
$$;

drop policy if exists nota_select on storage.objects;
create policy nota_select on storage.objects for select to authenticated
  using (bucket_id = 'nota' and public.has_role('pemilik','kepala_bengkel','finance','gudang') and public._nota_folder_ok(name));

drop policy if exists nota_insert on storage.objects;
create policy nota_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'nota' and public.has_role('pemilik','finance','gudang') and public._nota_folder_ok(name));

drop policy if exists nota_delete on storage.objects;
create policy nota_delete on storage.objects for delete to authenticated
  using (bucket_id = 'nota' and public.has_role('pemilik','finance','gudang') and public._nota_folder_ok(name));

-- Simpan daftar foto nota (pembelian hanya diubah lewat fungsi)
create or replace function public.set_purchase_photos(p_id uuid, p_paths text[]) returns void
language plpgsql security definer set search_path = public as $$
declare v_branch uuid; v_path text;
begin
  if not public.has_role('pemilik','finance','gudang') then
    raise exception 'Hanya Pemilik, Finance, atau Gudang yang bisa mengubah foto nota';
  end if;
  select branch_id into v_branch from public.purchases where id = p_id for update;
  if v_branch is null or not public.can_access_branch(v_branch) then raise exception 'Pembelian tidak ditemukan'; end if;
  if coalesce(array_length(p_paths, 1), 0) > 10 then raise exception 'Maksimal 10 foto per nota'; end if;
  foreach v_path in array coalesce(p_paths, '{}') loop
    if split_part(v_path, '/', 1) <> v_branch::text then raise exception 'Lokasi foto nota tidak valid'; end if;
  end loop;
  update public.purchases set photo_paths = coalesce(p_paths, '{}') where id = p_id;
end $$;

notify pgrst, 'reload schema';
