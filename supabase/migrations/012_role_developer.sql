-- =====================================================================
-- 012 — Peran DEVELOPER
--
-- - Peran baru "developer": punya semua akses Pemilik, DAN satu-satunya peran
--   yang boleh membuat / mengubah akun pengguna (peran, cabang, aktif/nonaktif).
-- - Pemilik tidak bisa lagi mengubah daftar akun pengguna (hanya melihat).
-- - Minimal harus selalu ada satu akun Developer aktif.
-- - Pendaftar baru tidak lagi otomatis menjadi Pemilik bila sudah ada akun
--   yang punya peran (sebelumnya: bila tidak ada Pemilik).
--
-- Jalankan SEKALI di Supabase SQL Editor setelah 011.
-- Setelah itu jadikan akun Anda Developer (lihat langkah di docs/SETUP.md):
--   update public.profiles set role = 'developer' where email = 'email-anda@contoh.com';
--
-- Catatan teknis: nilai enum baru belum boleh dipakai di transaksi yang sama
-- dengan penambahannya, jadi di bawah ini peran developer dibandingkan sebagai teks.
-- =====================================================================

alter type public.app_role add value if not exists 'developer';

-- ---------------------------------------------------------------------
-- 1. Fungsi bantu hak akses
-- ---------------------------------------------------------------------
create or replace function public.is_developer() returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  return coalesce((select p.role::text = 'developer' from public.profiles p where p.id = auth.uid() and p.is_active), false);
end $$;

-- Developer lolos semua pengecekan yang meloloskan Pemilik.
create or replace function public.has_role(variadic roles public.app_role[]) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare r public.app_role := public.my_role();
begin
  if r is null then return false; end if;
  return r = any(roles) or (r::text = 'developer' and 'pemilik'::public.app_role = any(roles));
end $$;

-- Pemilik & Developer boleh semua cabang; peran lain hanya cabangnya sendiri.
create or replace function public.can_access_branch(b uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare r public.app_role := public.my_role();
begin
  return r is not null and (r = 'pemilik' or r::text = 'developer' or b = public.my_branch());
end $$;

create or replace function public.wo_check_access(p_wo uuid, variadic roles public.app_role[]) returns public.work_orders
language plpgsql security definer set search_path = public as $$
declare v public.work_orders;
begin
  if not public.has_role(variadic roles) then
    raise exception 'Anda tidak punya akses untuk tindakan ini';
  end if;
  select * into v from public.work_orders where id = p_wo;
  if not found or not public.can_access_branch(v.branch_id) then raise exception 'Work order tidak ditemukan'; end if;
  if v.status = 'batal' then raise exception 'Work order ini sudah dibatalkan'; end if;
  return v;
end $$;
revoke execute on function public.wo_check_access(uuid, public.app_role[]) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. Akun pengguna: hanya Developer yang boleh mengubah
-- ---------------------------------------------------------------------
drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update to authenticated
  using (public.is_developer()) with check (public.is_developer());

-- Jangan sampai tidak ada Developer aktif (nanti tidak ada yang bisa mengatur akun).
create or replace function public.tg_profiles_keep_developer() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.role::text = 'developer' and old.is_active
     and (new.role is distinct from old.role or not new.is_active)
     and not exists (select 1 from public.profiles p
                     where p.id <> old.id and p.role::text = 'developer' and p.is_active) then
    raise exception 'Minimal harus ada satu akun Developer aktif. Jadikan akun lain Developer dulu.';
  end if;
  return new;
end $$;
drop trigger if exists profiles_keep_developer on public.profiles;
create trigger profiles_keep_developer before update of role, is_active on public.profiles
  for each row execute function public.tg_profiles_keep_developer();

-- Pengguna PERTAMA (belum ada akun yang punya peran) otomatis menjadi Pemilik.
-- Pendaftar berikutnya belum punya peran sampai Developer mengaturnya.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_first boolean;
begin
  perform pg_advisory_xact_lock(hashtext('bengkel_first_owner'));
  select not exists (select 1 from public.profiles where role is not null) into v_first;
  insert into public.profiles (id, full_name, email, role, branch_id)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data->>'full_name', ''), split_part(new.email, '@', 1)),
    new.email,
    case when v_first then 'pemilik'::public.app_role else null end,
    case when v_first then (select id from public.branches order by created_at limit 1) else null end
  );
  return new;
end $$;
