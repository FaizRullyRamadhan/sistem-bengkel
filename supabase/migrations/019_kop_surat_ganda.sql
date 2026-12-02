-- =====================================================================
-- 019 — Beberapa kop surat untuk estimasi & invoice
--
--  Satu bengkel bisa menerbitkan dokumen atas nama lebih dari satu PT.
--  Sekarang kop surat (nama PT, alamat, kode pos, kota, no. HP, email, logo,
--  catatan kaki invoice) disimpan di tabel tersendiri dan bisa lebih dari satu
--  per cabang:
--    - Satu kop ditandai "Utama" dan otomatis terpilih di estimasi & invoice baru.
--    - Kop dipilih per estimasi / per invoice, dan bisa diganti lagi saat cetak.
--    - Kop yang sekarang (dari data cabang) dijadikan kop pertama (Utama), dan
--      semua estimasi & invoice lama memakai kop itu, jadi hasil cetak tidak berubah.
--    - Invoice own risk otomatis memakai kop yang sama dengan tagihan asuransinya.
--    - Revisi estimasi memakai kop yang sama dengan versi sebelumnya.
--  Nomor invoice, PPN, dan TOP tetap per cabang (tidak berubah).
--
-- Jalankan SEKALI di Supabase SQL Editor setelah 018.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Tabel kop surat
-- ---------------------------------------------------------------------
create table if not exists public.letterheads (
  id             uuid primary key default gen_random_uuid(),
  branch_id      uuid not null references public.branches(id),
  company_name   text not null,
  address        text,
  postal_code    text,
  city           text,
  phone          text,
  email          text,
  logo_url       text,
  invoice_footer text,
  is_default     boolean not null default false,
  is_active      boolean not null default true,
  sort_order     int not null default 0,
  created_at     timestamptz not null default now()
);
create index if not exists letterheads_branch_idx on public.letterheads (branch_id);

alter table public.letterheads enable row level security;
drop policy if exists letterheads_select on public.letterheads;
create policy letterheads_select on public.letterheads for select to authenticated
  using (public.can_access_branch(branch_id));
drop policy if exists letterheads_write on public.letterheads;
create policy letterheads_write on public.letterheads for all to authenticated
  using (public.has_role('pemilik','kepala_bengkel') and public.can_access_branch(branch_id))
  with check (public.has_role('pemilik','kepala_bengkel') and public.can_access_branch(branch_id));

-- Data awal: kop yang sekarang dari data cabang menjadi kop Utama
insert into public.letterheads (branch_id, company_name, address, postal_code, city, phone, email, logo_url, invoice_footer, is_default, sort_order)
select b.id, coalesce(nullif(btrim(b.company_name), ''), b.name), b.address, b.postal_code, b.city, b.phone, b.email,
       b.logo_url, b.invoice_footer, true, 0
  from public.branches b
 where not exists (select 1 from public.letterheads l where l.branch_id = b.id);

-- Kop utama cabang (dipakai sebagai bawaan)
create or replace function public.default_letterhead(p_branch uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.letterheads
   where branch_id = p_branch and is_active
   order by is_default desc, sort_order, created_at
   limit 1
$$;

-- ---------------------------------------------------------------------
-- 2. Kop per estimasi & per invoice
-- ---------------------------------------------------------------------
alter table public.invoices  add column if not exists letterhead_id uuid references public.letterheads(id);
alter table public.estimates add column if not exists letterhead_id uuid references public.letterheads(id);

-- Dokumen lama memakai kop utama cabangnya (hasil cetak sama seperti sebelumnya).
update public.invoices  set letterhead_id = public.default_letterhead(branch_id) where letterhead_id is null;
update public.estimates set letterhead_id = public.default_letterhead(branch_id) where letterhead_id is null;

-- Isi kop otomatis saat dokumen dibuat:
--  - invoice own risk: sama dengan tagihan asuransinya
--  - revisi estimasi: sama dengan versi sebelumnya
--  - selain itu: kop utama cabang
create or replace function public.tg_invoice_letterhead() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.letterhead_id is null and new.related_invoice_id is not null then
    select letterhead_id into new.letterhead_id from public.invoices where id = new.related_invoice_id;
  end if;
  if new.letterhead_id is null then new.letterhead_id := public.default_letterhead(new.branch_id); end if;
  return new;
end $$;
drop trigger if exists invoices_letterhead on public.invoices;
create trigger invoices_letterhead before insert on public.invoices
  for each row execute function public.tg_invoice_letterhead();

create or replace function public.tg_estimate_letterhead() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.letterhead_id is null and new.previous_id is not null then
    select letterhead_id into new.letterhead_id from public.estimates where id = new.previous_id;
  end if;
  if new.letterhead_id is null then new.letterhead_id := public.default_letterhead(new.branch_id); end if;
  return new;
end $$;
drop trigger if exists estimates_letterhead on public.estimates;
create trigger estimates_letterhead before insert on public.estimates
  for each row execute function public.tg_estimate_letterhead();

-- Kop hanya boleh dari cabang yang sama dengan dokumennya
create or replace function public.tg_check_letterhead_branch() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.letterhead_id is not null
     and not exists (select 1 from public.letterheads where id = new.letterhead_id and branch_id = new.branch_id) then
    raise exception 'Kop surat tidak ditemukan di cabang ini';
  end if;
  return new;
end $$;
drop trigger if exists invoices_letterhead_check on public.invoices;
create trigger invoices_letterhead_check before insert or update of letterhead_id on public.invoices
  for each row execute function public.tg_check_letterhead_branch();
drop trigger if exists estimates_letterhead_check on public.estimates;
create trigger estimates_letterhead_check before insert or update of letterhead_id on public.estimates
  for each row execute function public.tg_check_letterhead_branch();

-- Ganti kop invoice. Kop hanya tampilan, jadi boleh diganti juga setelah invoice terbit
-- (selama belum dibatalkan).
create or replace function public.set_invoice_letterhead(p_id uuid, p_letterhead uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v public.invoices;
begin
  v := public.inv_check(p_id);
  if v.status = 'batal' then raise exception 'Invoice ini sudah dibatalkan'; end if;
  update public.invoices set letterhead_id = p_letterhead where id = p_id;
end $$;
revoke execute on function public.set_invoice_letterhead(uuid, uuid) from public, anon;
grant execute on function public.set_invoice_letterhead(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 3. Nomor & syarat invoice (tetap per cabang)
-- ---------------------------------------------------------------------
-- Pengganti save_invoice_letterhead untuk bagian nomor & syarat. Data kop sekarang
-- disimpan di tabel letterheads.
create or replace function public.save_invoice_terms(p_branch uuid, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('pemilik','kepala_bengkel') then
    raise exception 'Hanya Pemilik atau Kepala Bengkel yang bisa mengubah nomor & syarat invoice';
  end if;
  if p_branch is null or not public.can_access_branch(p_branch) then raise exception 'Cabang tidak ditemukan'; end if;
  update public.branches
     set invoice_prefix   = coalesce(nullif(upper(btrim(p->>'invoice_prefix')), ''), code),
         invoice_top_days = greatest(coalesce(nullif(p->>'invoice_top_days', '')::int, 0), 0),
         invoice_top_note = coalesce(p->>'invoice_top_note', ''),
         ppn_rate         = greatest(coalesce(nullif(p->>'ppn_rate', '')::numeric, 0), 0)
   where id = p_branch;
  if not found then raise exception 'Cabang tidak ditemukan'; end if;
end $$;
revoke execute on function public.save_invoice_terms(uuid, jsonb) from public, anon;
grant execute on function public.save_invoice_terms(uuid, jsonb) to authenticated;
