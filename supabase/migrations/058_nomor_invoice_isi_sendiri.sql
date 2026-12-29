-- =====================================================================
-- 058 — Nomor invoice bisa diisi sendiri
--
--  - Draf invoice menampilkan nomor berikutnya (next_invoice_no), dan nomor
--    itu boleh diganti oleh semua akun yang bisa membuat invoice
--    (Pemilik, Kepala Bengkel, Finance, Developer).
--  - Kalau tidak diganti, nomornya tetap otomatis seperti sebelumnya.
--  - Nomor yang sudah pernah dipakai di cabang yang sama ditolak, termasuk
--    nomor invoice yang sudah dibatalkan. Huruf besar/kecil dianggap sama.
--  - Kalau nomor yang diisi berpola sama dengan nomor otomatis (mis.
--    AWI/26/INV/0150), nomor berikutnya melanjutkan dari situ (0151).
--    Nomor yang sudah dipakai dilewati. Nomor dengan pola lain tidak
--    mengubah urutan.
--  - Tagihan asuransi + own risk: nomor yang diisi untuk tagihan asuransi,
--    own risk memakai nomor berikutnya. Kalau tagihan asuransinya lewat
--    sistem asuransi (tanpa nomor), nomor yang diisi untuk own risk.
--
-- Aman dijalankan ulang. Jalankan di Supabase SQL Editor setelah 057.
-- =====================================================================

-- Nomor yang diisi sendiri di draf (kosong = otomatis)
alter table public.invoices add column if not exists custom_number text;

-- ---------------------------------------------------------------------
-- 1. Fungsi bantu
-- ---------------------------------------------------------------------
-- Awalan nomor (mis. AWI/26/INV/), kunci urutan, dan nomor terakhir satu kop
create or replace function public._invoice_series(p_branch uuid, p_date date, p_letterhead uuid,
  out prefix text, out counter_key text, out last_no int)
language plpgsql stable security definer set search_path = public as $$
begin
  select upper(btrim(l.invoice_prefix)), coalesce(l.counter_key, 'INVY-' || l.id::text) into prefix, counter_key
    from public.letterheads l where l.id = p_letterhead and l.branch_id = p_branch;
  if not found then
    -- tanpa kop: kode & urutan cabang
    select coalesce(nullif(btrim(b.invoice_prefix), ''), b.code), 'INVY' into prefix, counter_key
      from public.branches b where b.id = p_branch;
  end if;
  prefix := prefix || '/' || to_char(p_date, 'YY') || '/INV/';
  select d.last_no into last_no from public.doc_counters d
   where d.branch_id = p_branch and d.doc_type = counter_key and d.period = to_char(p_date, 'YYYY');
  last_no := coalesce(last_no, 0);
end $$;
revoke execute on function public._invoice_series(uuid, date, uuid) from public, anon, authenticated;

create or replace function public._format_invoice_no(p_prefix text, p_no int) returns text
language sql immutable as $$
  select p_prefix || lpad(p_no::text, greatest(4, length(p_no::text)), '0')
$$;

-- Invoice di cabang ini yang sudah memakai nomor tersebut (termasuk yang batal)
create or replace function public._invoice_no_owner(p_branch uuid, p_number text) returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.invoices where branch_id = p_branch and upper(btrim(number)) = upper(btrim(p_number)) limit 1
$$;
revoke execute on function public._invoice_no_owner(uuid, text) from public, anon, authenticated;

-- Urutan berikutnya yang belum dipakai
create or replace function public._next_free_invoice_seq(p_branch uuid, p_prefix text, p_last int) returns int
language plpgsql stable security definer set search_path = public as $$
declare n int := p_last + 1;
begin
  while public._invoice_no_owner(p_branch, public._format_invoice_no(p_prefix, n)) is not null loop n := n + 1; end loop;
  return n;
end $$;
revoke execute on function public._next_free_invoice_seq(uuid, text, int) from public, anon, authenticated;

-- Rapikan nomor yang diketik. Kalau polanya sama dengan nomor otomatis, tulisannya
-- disamakan (awi/26/inv/13 -> AWI/26/INV/0013) dan seq berisi urutannya.
create or replace function public._parse_invoice_no(p_prefix text, p_number text, out number text, out seq int)
language plpgsql immutable as $$
declare v_tail text;
begin
  number := nullif(btrim(p_number), '');
  if number is null then return; end if;
  if length(number) > 60 then raise exception 'Nomor invoice terlalu panjang (maksimal 60 karakter)'; end if;
  if upper(left(number, length(p_prefix))) = upper(p_prefix) then
    v_tail := substr(number, length(p_prefix) + 1);
    if v_tail ~ '^[0-9]{1,6}$' then
      seq := v_tail::int;
      number := public._format_invoice_no(p_prefix, seq);
    end if;
  end if;
end $$;

create or replace function public._check_invoice_no_free(p_branch uuid, p_number text) returns void
language plpgsql stable security definer set search_path = public as $$
declare v public.invoices;
begin
  select * into v from public.invoices where id = public._invoice_no_owner(p_branch, p_number);
  if found then
    raise exception 'Nomor invoice % sudah dipakai (%, tanggal %). Pakai nomor lain.', v.number,
      coalesce(v.plate_number, v.bill_to_name, '-'), to_char(v.invoice_date, 'DD-MM-YYYY') || case when v.status = 'batal' then ', sudah dibatalkan' else '' end;
  end if;
end $$;
revoke execute on function public._check_invoice_no_free(uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. Dipanggil aplikasi: nomor berikutnya & simpan nomor di draf
-- ---------------------------------------------------------------------
-- Hanya membaca, urutan tidak bertambah
create or replace function public.next_invoice_no(p_branch uuid, p_date date, p_letterhead uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare s record;
begin
  if not public.has_role('pemilik','kepala_bengkel','finance') or not public.can_access_branch(p_branch) then
    raise exception 'Anda tidak punya akses untuk tindakan ini';
  end if;
  select * into s from public._invoice_series(p_branch, p_date, p_letterhead);
  return public._format_invoice_no(s.prefix, public._next_free_invoice_seq(p_branch, s.prefix, s.last_no));
end $$;
revoke execute on function public.next_invoice_no(uuid, date, uuid) from public, anon;
grant execute on function public.next_invoice_no(uuid, date, uuid) to authenticated;

-- Kosong = nomor otomatis saat terbit
create or replace function public.set_invoice_number(p_id uuid, p_number text) returns text
language plpgsql security definer set search_path = public as $$
declare v public.invoices; s record; n record;
begin
  v := public.inv_check(p_id);
  if v.status <> 'draf' then raise exception 'Invoice sudah terbit, nomornya tidak bisa diganti'; end if;
  select * into s from public._invoice_series(v.branch_id, v.invoice_date, v.letterhead_id);
  select * into n from public._parse_invoice_no(s.prefix, p_number);
  if n.number is not null then perform public._check_invoice_no_free(v.branch_id, n.number); end if;
  update public.invoices set custom_number = n.number where id = p_id;
  return n.number;
end $$;
revoke execute on function public.set_invoice_number(uuid, text) from public, anon;
grant execute on function public.set_invoice_number(uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- 3. Ambil nomor saat terbit
-- ---------------------------------------------------------------------
create or replace function public.use_invoice_number(p_branch uuid, p_date date, p_letterhead uuid, p_custom text) returns text
language plpgsql security definer set search_path = public as $$
declare s record; n record; v_seq int; v_number text;
begin
  -- satu per satu per cabang, supaya dua invoice yang terbit bersamaan tidak dapat nomor yang sama
  perform pg_advisory_xact_lock(hashtextextended('invoice_number:' || p_branch::text, 0));
  select * into s from public._invoice_series(p_branch, p_date, p_letterhead);
  select * into n from public._parse_invoice_no(s.prefix, p_custom);
  if n.number is not null then
    perform public._check_invoice_no_free(p_branch, n.number);
    v_number := n.number;
    v_seq := n.seq;
  else
    v_seq := public._next_free_invoice_seq(p_branch, s.prefix, s.last_no);
    v_number := public._format_invoice_no(s.prefix, v_seq);
  end if;
  if v_seq is not null then
    insert into public.doc_counters (branch_id, doc_type, period, last_no)
    values (p_branch, s.counter_key, to_char(p_date, 'YYYY'), v_seq)
    on conflict (branch_id, doc_type, period) do update set last_no = excluded.last_no;
  end if;
  return v_number;
end $$;
revoke execute on function public.use_invoice_number(uuid, date, uuid, text) from public, anon, authenticated;

-- issue_invoice yang sedang terpasang diambil apa adanya, hanya cara mengambil nomornya yang diganti
do $$
declare
  d text := pg_get_functiondef('public.issue_invoice(uuid)'::regprocedure);
  a_old text := 'public.next_invoice_number(branch_id, invoice_date, letterhead_id)';
  a_new text := 'public.use_invoice_number(branch_id, invoice_date, letterhead_id, custom_number)';
  b_old text := 'public.next_invoice_number(v.branch_id, v.invoice_date, v.letterhead_id)';
  b_new text := 'public.use_invoice_number(v.branch_id, v.invoice_date, v.letterhead_id, case when v.external_billing then v.custom_number end)';
begin
  if position('use_invoice_number' in d) > 0 then return; end if;  -- sudah dijalankan sebelumnya
  if position(a_old in d) = 0 or position(b_old in d) = 0 then
    raise exception 'Fungsi issue_invoice berbeda dari yang diharapkan, migrasi dihentikan tanpa perubahan';
  end if;
  execute replace(replace(d, a_old, a_new), b_old, b_new);
end $$;

notify pgrst, 'reload schema';
