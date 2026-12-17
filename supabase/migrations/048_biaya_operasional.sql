-- =====================================================================
-- 048 — Biaya operasional & laporan laba bersih
--
--  1. Tabel operating_expenses: biaya operasional per cabang (gaji, listrik,
--     sewa, air, dll.) dengan kategori, tanggal, jumlah, dan keterangan.
--  2. Tabel recurring_expenses: daftar biaya rutin (mis. sewa, gaji tetap).
--     Tombol "Catat biaya rutin" di menu Biaya Operasional menyalin daftar ini
--     menjadi biaya bulan yang dipilih (tidak dobel bila ditekan dua kali).
--  3. Input / ubah / hapus biaya: Pemilik, Admin, Finance (dan Developer).
--  4. Laporan laba bersih (omzet − modal − biaya operasional) hanya tampil
--     untuk Pemilik & Developer (diatur di aplikasi). Omzet & modal tetap dari
--     report_omzet (tanggal work order Selesai).
--
-- Aman dijalankan berulang kali. Jalankan di Supabase SQL Editor setelah 047.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Biaya rutin (template)
-- ---------------------------------------------------------------------
create table if not exists public.recurring_expenses (
  id            uuid primary key default gen_random_uuid(),
  branch_id     uuid not null references public.branches(id),
  category      text not null check (btrim(category) <> ''),
  description   text,
  amount        numeric(14,0) not null check (amount > 0),
  day_of_month  int not null default 1 check (day_of_month between 1 and 31),
  is_active     boolean not null default true,
  created_by    uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at    timestamptz not null default now()
);
create index if not exists recurring_expenses_branch_idx on public.recurring_expenses (branch_id);

-- ---------------------------------------------------------------------
-- 2. Biaya operasional
-- ---------------------------------------------------------------------
create table if not exists public.operating_expenses (
  id               uuid primary key default gen_random_uuid(),
  branch_id        uuid not null references public.branches(id),
  category         text not null check (btrim(category) <> ''),
  expense_date     date not null default ((now() at time zone 'Asia/Jakarta')::date),
  amount           numeric(14,0) not null check (amount > 0),
  description      text,
  recurring_id     uuid references public.recurring_expenses(id) on delete set null,
  recurring_month  date,   -- tanggal 1 bulan yang diisi dari biaya rutin (cegah dobel)
  created_by       uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at       timestamptz not null default now(),
  updated_by       uuid references public.profiles(id) on delete set null,
  updated_at       timestamptz
);
create index if not exists operating_expenses_branch_date_idx on public.operating_expenses (branch_id, expense_date);
create unique index if not exists operating_expenses_recurring_uniq
  on public.operating_expenses (recurring_id, recurring_month) where recurring_id is not null;

create or replace function public.tg_operating_expenses_touch() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;
drop trigger if exists operating_expenses_touch on public.operating_expenses;
create trigger operating_expenses_touch before update on public.operating_expenses
  for each row execute function public.tg_operating_expenses_touch();

-- ---------------------------------------------------------------------
-- 3. Hak akses: Pemilik, Admin, Finance (Developer ikut Pemilik)
-- ---------------------------------------------------------------------
alter table public.operating_expenses enable row level security;
alter table public.recurring_expenses enable row level security;

drop policy if exists operating_expenses_all on public.operating_expenses;
create policy operating_expenses_all on public.operating_expenses for all to authenticated
  using (public.has_role('pemilik','admin','finance') and public.can_access_branch(branch_id))
  with check (public.has_role('pemilik','admin','finance') and public.can_access_branch(branch_id));

drop policy if exists recurring_expenses_all on public.recurring_expenses;
create policy recurring_expenses_all on public.recurring_expenses for all to authenticated
  using (public.has_role('pemilik','admin','finance') and public.can_access_branch(branch_id))
  with check (public.has_role('pemilik','admin','finance') and public.can_access_branch(branch_id));

-- Nama pencatat (kolom terhitung: select=*,creator_name). Daftar akun hanya bisa dibaca Developer.
create or replace function public.creator_name(e public.operating_expenses) returns text
language sql stable security definer set search_path = public as $$
  select p.full_name
    from public.operating_expenses x
    join public.profiles p on p.id = x.created_by
   where x.id = e.id
     and public.has_role('pemilik','admin','finance')
     and public.can_access_branch(x.branch_id)
$$;
revoke execute on function public.creator_name(public.operating_expenses) from public, anon;
grant execute on function public.creator_name(public.operating_expenses) to authenticated;

-- ---------------------------------------------------------------------
-- 4. Catat biaya rutin untuk satu bulan. Mengembalikan jumlah biaya yang ditambahkan.
--    Biaya rutin yang sudah tercatat di bulan itu dilewati (tidak dobel).
--    Tanggal = tanggal rutin; bila bulan itu lebih pendek, pakai tanggal terakhir.
-- ---------------------------------------------------------------------
create or replace function public.fill_recurring_expenses(p_branch uuid, p_month date) returns int
language plpgsql security definer set search_path = public as $$
declare
  v_branch uuid := coalesce(p_branch, public.my_branch());
  v_month date := date_trunc('month', p_month)::date;
  v_last int := extract(day from (date_trunc('month', p_month) + interval '1 month - 1 day'))::int;
  n int;
begin
  if not public.has_role('pemilik','admin','finance') or not public.can_access_branch(v_branch) then
    raise exception 'Hanya Pemilik, Admin, atau Finance yang bisa mencatat biaya operasional';
  end if;
  insert into public.operating_expenses (branch_id, category, expense_date, amount, description, recurring_id, recurring_month)
  select r.branch_id, r.category, v_month + (least(r.day_of_month, v_last) - 1), r.amount, r.description, r.id, v_month
    from public.recurring_expenses r
   where r.branch_id = v_branch and r.is_active
     and not exists (select 1 from public.operating_expenses e where e.recurring_id = r.id and e.recurring_month = v_month)
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.fill_recurring_expenses(uuid, date) from public, anon;
grant execute on function public.fill_recurring_expenses(uuid, date) to authenticated;

notify pgrst, 'reload schema';
