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
--  - Setiap kop punya kode & urutan nomor invoice sendiri (mis. AWI/26/INV/0001
--    untuk PT pertama dan XYZ/26/INV/0001 untuk PT kedua). Kop yang sekarang
--    meneruskan urutan nomor yang sudah berjalan.
--  - Setelah invoice terbit dengan nomor, kopnya tidak bisa diganti lagi
--    (nomor sudah mengikuti PT itu).
--  PPN dan TOP tetap per cabang.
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
  invoice_prefix text not null,              -- kode nomor invoice PT ini, mis. AWI
  counter_key    text,                       -- kunci urutan nomor di doc_counters (kosong = per kop)
  is_default     boolean not null default false,
  is_active      boolean not null default true,
  sort_order     int not null default 0,
  created_at     timestamptz not null default now()
);
create index if not exists letterheads_branch_idx on public.letterheads (branch_id);
-- Kode nomor tidak boleh kembar dalam satu cabang (urutan nomornya terpisah)
create unique index if not exists letterheads_prefix_uniq on public.letterheads (branch_id, upper(btrim(invoice_prefix)));

alter table public.letterheads enable row level security;
drop policy if exists letterheads_select on public.letterheads;
create policy letterheads_select on public.letterheads for select to authenticated
  using (public.can_access_branch(branch_id));
drop policy if exists letterheads_write on public.letterheads;
create policy letterheads_write on public.letterheads for all to authenticated
  using (public.has_role('pemilik','kepala_bengkel') and public.can_access_branch(branch_id))
  with check (public.has_role('pemilik','kepala_bengkel') and public.can_access_branch(branch_id));

-- Data awal: kop yang sekarang dari data cabang menjadi kop Utama, meneruskan urutan nomor
-- invoice yang sudah berjalan (counter 'INVY' cabang).
insert into public.letterheads (branch_id, company_name, address, postal_code, city, phone, email, logo_url, invoice_footer,
                                invoice_prefix, counter_key, is_default, sort_order)
select b.id, coalesce(nullif(btrim(b.company_name), ''), b.name), b.address, b.postal_code, b.city, b.phone, b.email,
       b.logo_url, b.invoice_footer, coalesce(nullif(upper(btrim(b.invoice_prefix)), ''), b.code), 'INVY', true, 0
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

-- Ganti kop invoice. Setelah invoice terbit dengan nomor, kop dikunci (nomor mengikuti PT kop itu).
-- Tagihan lewat sistem asuransi (tanpa nomor) tetap boleh diganti.
create or replace function public.set_invoice_letterhead(p_id uuid, p_letterhead uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v public.invoices;
begin
  v := public.inv_check(p_id);
  if v.status = 'batal' then raise exception 'Invoice ini sudah dibatalkan'; end if;
  if v.number is not null and p_letterhead is distinct from v.letterhead_id then
    raise exception 'Invoice sudah terbit dengan nomor %, kop surat tidak bisa diganti', v.number;
  end if;
  update public.invoices set letterhead_id = p_letterhead where id = p_id;
end $$;
revoke execute on function public.set_invoice_letterhead(uuid, uuid) from public, anon;
grant execute on function public.set_invoice_letterhead(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 3. Nomor invoice per kop
-- ---------------------------------------------------------------------
-- Nomor: <kode kop>/26/INV/0001, urut per tahun per kop.
create or replace function public.next_invoice_number(p_branch uuid, p_date date, p_letterhead uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v_prefix text; v_key text; v_no int; v_year text := to_char(p_date, 'YYYY');
begin
  select upper(btrim(invoice_prefix)), coalesce(counter_key, 'INVY-' || id::text) into v_prefix, v_key
    from public.letterheads where id = p_letterhead and branch_id = p_branch;
  if not found then
    -- tanpa kop: cara lama (kode & urutan cabang)
    return public.next_invoice_number(p_branch, p_date);
  end if;
  insert into public.doc_counters (branch_id, doc_type, period, last_no) values (p_branch, v_key, v_year, 1)
  on conflict (branch_id, doc_type, period) do update set last_no = public.doc_counters.last_no + 1
  returning last_no into v_no;
  return v_prefix || '/' || to_char(p_date, 'YY') || '/INV/' || lpad(v_no::text, 4, '0');
end $$;
revoke execute on function public.next_invoice_number(uuid, date, uuid) from public, anon, authenticated;

-- Terbitkan invoice (sama seperti 011, nomor sekarang mengikuti kop invoice)
create or replace function public.issue_invoice(p_id uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v public.invoices; w record; v_cost numeric; v_or uuid; v_cust public.customers; v_wo public.work_orders;
begin
  v := public.inv_check(p_id);
  if v.status <> 'draf' then raise exception 'Invoice ini sudah terbit'; end if;
  if v.kind <> 'own_risk' and not exists (select 1 from public.invoice_work_orders where invoice_id = p_id) then
    raise exception 'Invoice belum berisi work order';
  end if;
  for w in select iw.work_order_id, wo.number, wo.status from public.invoice_work_orders iw
             join public.work_orders wo on wo.id = iw.work_order_id where iw.invoice_id = p_id loop
    if w.status not in ('selesai','diambil') then raise exception 'Work order % belum Selesai', w.number; end if;
    if exists (select 1 from public.invoice_work_orders iw2 join public.invoices i2 on i2.id = iw2.invoice_id
                where iw2.work_order_id = w.work_order_id and i2.id <> p_id and i2.status = 'terbit' and i2.kind <> 'own_risk') then
      raise exception 'Work order % sudah masuk invoice lain', w.number;
    end if;
  end loop;

  perform public.recalc_invoice(p_id);
  select * into v from public.invoices where id = p_id;
  if v.kind = 'asuransi' and v.own_risk_amount > (v.subtotal_parts + v.subtotal_services - v.discount) then
    raise exception 'Own risk lebih besar dari total perbaikan';
  end if;
  if v.total <= 0 and not (v.kind = 'asuransi' and v.own_risk_amount > 0) then
    raise exception 'Total invoice Rp 0. Periksa isi work order.';
  end if;

  -- salin baris pekerjaan (arsip isi invoice)
  delete from public.invoice_items where invoice_id = p_id;
  insert into public.invoice_items (invoice_id, sort_order, item_type, part_id, service_id, description, qty, unit,
                                    unit_price, discount_percent, work_order_id)
  select p_id, row_number() over (order by iw.sort_order, i.sort_order)::int, i.item_type, i.part_id, i.service_id,
         i.description, i.qty, i.unit, i.unit_price, i.discount_percent, i.work_order_id
    from public.work_order_items i join public.invoice_work_orders iw on iw.work_order_id = i.work_order_id
   where iw.invoice_id = p_id;
  select coalesce(sum(-m.qty * coalesce(m.unit_buy_price, 0)), 0) into v_cost
    from public.stock_movements m join public.invoice_work_orders iw on iw.work_order_id = m.work_order_id
   where iw.invoice_id = p_id;

  update public.invoices
     set status = 'terbit', issued_at = now(), issued_by = auth.uid(), cost_of_parts = round(v_cost, 0),
         number = case when external_billing then null else public.next_invoice_number(branch_id, invoice_date, letterhead_id) end,
         due_date = case when payment_term = 'tempo' then public.add_working_days(invoice_date, coalesce(top_days, 0)) else invoice_date end
   where id = p_id;

  -- Invoice own risk ke pemilik kendaraan (kop & urutan nomor sama dengan tagihan asuransinya)
  if v.kind = 'asuransi' and v.own_risk_amount > 0 then
    select * into v_cust from public.customers where id = v.customer_id;
    select * into v_wo from public.work_orders where id = v.work_order_id;
    insert into public.invoices (branch_id, kind, work_order_id, vehicle_id, customer_id, bill_to_id, bill_to_name, vehicle_desc,
                                 plate_number, repair_description, estimate_ref, payment_term, invoice_date, due_date,
                                 own_risk_amount, ppn_rate, bank_account_id, signer_id, extra_fields, extra_show,
                                 related_invoice_id, status, issued_at, issued_by, letterhead_id, number)
    values (v.branch_id, 'own_risk', v.work_order_id, v.vehicle_id, v.customer_id, v.customer_id,
            coalesce(nullif(v_wo.insured_name, ''), v_cust.name), v.vehicle_desc, v.plate_number,
            'Own Risk (Risiko Sendiri) Klaim ' || coalesce((select name from public.customers where id = v.bill_to_id), 'Asuransi'),
            v.estimate_ref, 'tunai', v.invoice_date, v.invoice_date, v.own_risk_amount, v.ppn_rate, v.bank_account_id, v.signer_id,
            v.extra_fields, array['no_spk','no_klaim'], p_id, 'terbit', now(), auth.uid(), v.letterhead_id,
            public.next_invoice_number(v.branch_id, v.invoice_date, v.letterhead_id))
    returning id into v_or;
    perform public.recalc_invoice(v_or);
    update public.invoices set related_invoice_id = v_or where id = p_id;
  end if;
  return p_id;
end $$;

-- ---------------------------------------------------------------------
-- 4. Syarat invoice (tetap per cabang)
-- ---------------------------------------------------------------------
-- Pengganti save_invoice_letterhead untuk PPN & TOP. Data kop dan kode nomor
-- sekarang disimpan di tabel letterheads.
create or replace function public.save_invoice_terms(p_branch uuid, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('pemilik','kepala_bengkel') then
    raise exception 'Hanya Pemilik atau Kepala Bengkel yang bisa mengubah syarat invoice';
  end if;
  if p_branch is null or not public.can_access_branch(p_branch) then raise exception 'Cabang tidak ditemukan'; end if;
  update public.branches
     set invoice_top_days = greatest(coalesce(nullif(p->>'invoice_top_days', '')::int, 0), 0),
         invoice_top_note = coalesce(p->>'invoice_top_note', ''),
         ppn_rate         = greatest(coalesce(nullif(p->>'ppn_rate', '')::numeric, 0), 0)
   where id = p_branch;
  if not found then raise exception 'Cabang tidak ditemukan'; end if;
end $$;
revoke execute on function public.save_invoice_terms(uuid, jsonb) from public, anon;
grant execute on function public.save_invoice_terms(uuid, jsonb) to authenticated;
