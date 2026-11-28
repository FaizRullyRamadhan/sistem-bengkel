-- =====================================================================
--  PEMBARUAN 009 — Invoice (Minggu 2, hari 11–12)
--  - Tata letak mengikuti invoice PT. 217 Autoworks Indonesia.
--  - Satu invoice bisa berisi beberapa SPK (work order) untuk kendaraan yang
--    sama, termasuk pengerjaan tambahan.
--  - Draf dulu (bisa diubah), lalu Terbitkan: nomor AWI/26/INV/0001 diberikan,
--    isi dikunci, dan baris pekerjaan disalin (untuk laporan omzet & laba).
--  - Kendaraan asuransi: tagihan ke asuransi (total dikurangi own risk) +
--    invoice own risk ke pemilik kendaraan. Tagihan asuransi bisa ditandai
--    "lewat sistem asuransi" (tetap tercatat, tidak diberi nomor & tidak perlu dicetak).
--  - PPN opsional per invoice, tarif dari pengaturan cabang.
--  - Jatuh tempo tempo dihitung dalam HARI KERJA Senin–Sabtu (Minggu dilewati,
--    libur nasional tetap dihitung).
--  - Daftar penandatangan (dipilih saat cetak), logo, kop invoice.
--  - Invoice terbit tidak bisa dihapus, hanya dibatalkan dengan alasan.
--  Jalankan SEKALI di Supabase (setelah 008): SQL Editor > New query > tempel > Run.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Kop invoice per cabang
-- ---------------------------------------------------------------------
alter table public.branches
  add column if not exists company_name    text,
  add column if not exists postal_code     text,
  add column if not exists city            text,
  add column if not exists invoice_prefix  text not null default 'AWI',
  add column if not exists invoice_top_days int not null default 30,
  add column if not exists invoice_top_note text not null default 'TOP 30 Hari Kerja',
  add column if not exists invoice_footer  text;

create table if not exists public.invoice_signers (
  id          uuid primary key default gen_random_uuid(),
  branch_id   uuid not null references public.branches(id),
  name        text not null,
  title       text,
  is_default  boolean not null default false,
  is_active   boolean not null default true,
  sort_order  int not null default 0,
  created_at  timestamptz not null default now()
);
alter table public.invoice_signers enable row level security;
create policy invoice_signers_select on public.invoice_signers for select to authenticated
  using (public.can_access_branch(branch_id));
create policy invoice_signers_write on public.invoice_signers for all to authenticated
  using (public.has_role('pemilik','finance') and public.can_access_branch(branch_id))
  with check (public.has_role('pemilik','finance') and public.can_access_branch(branch_id));

-- Logo (publik, supaya tampil di invoice)
insert into storage.buckets (id, name, public) values ('branding', 'branding', true) on conflict (id) do nothing;
create policy branding_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'branding' and public.has_role('pemilik'));
create policy branding_update on storage.objects for update to authenticated
  using (bucket_id = 'branding' and public.has_role('pemilik'));
create policy branding_delete on storage.objects for delete to authenticated
  using (bucket_id = 'branding' and public.has_role('pemilik'));

-- ---------------------------------------------------------------------
-- 2. Invoice: status draf/terbit/batal, jenis, kolom tampilan
-- ---------------------------------------------------------------------
do $$ begin
  create type public.invoice_state as enum ('draf','terbit','batal');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.invoice_kind as enum ('normal','asuransi','own_risk');
exception when duplicate_object then null; end $$;

drop policy if exists invoice_items_write on public.invoice_items;
drop policy if exists invoices_insert on public.invoices;
drop policy if exists invoices_update on public.invoices;
drop trigger if exists invoices_number on public.invoices;

alter table public.invoices alter column status drop default;
alter table public.invoices alter column status type public.invoice_state using status::text::public.invoice_state;
alter table public.invoices alter column status set default 'draf';
alter table public.invoices alter column number drop not null;

alter table public.invoices
  add column if not exists kind              public.invoice_kind not null default 'normal',
  add column if not exists vehicle_id        uuid references public.vehicles(id),
  add column if not exists related_invoice_id uuid references public.invoices(id),
  add column if not exists bill_to_name      text,
  add column if not exists vehicle_desc      text,
  add column if not exists plate_number      text,
  add column if not exists repair_description text,
  add column if not exists estimate_ref      text,
  add column if not exists own_risk_amount   numeric(14,2) not null default 0,
  add column if not exists other_label       text,
  add column if not exists other_amount      numeric(14,2) not null default 0,
  add column if not exists dpp               numeric(14,2) not null default 0,   -- dasar pengenaan pajak
  add column if not exists cost_of_parts     numeric(14,2) not null default 0,   -- harga beli sparepart (untuk laba)
  add column if not exists external_billing  boolean not null default false,
  add column if not exists external_ref      text,
  add column if not exists top_days          int,
  add column if not exists note              text,
  add column if not exists extra_show        text[] not null default '{}',
  add column if not exists bank_account_id   uuid references public.bank_accounts(id),
  add column if not exists signer_id         uuid references public.invoice_signers(id),
  add column if not exists issued_at         timestamptz,
  add column if not exists issued_by         uuid references auth.users(id);

create table if not exists public.invoice_work_orders (
  invoice_id     uuid not null references public.invoices(id) on delete cascade,
  work_order_id  uuid not null references public.work_orders(id),
  sort_order     int not null default 0,
  spk_number     text,
  amount         numeric(14,2) not null default 0,   -- biaya perbaikan SPK ini (setelah diskon, sebelum PPN)
  primary key (invoice_id, work_order_id)
);
create index if not exists invoice_work_orders_wo_idx on public.invoice_work_orders (work_order_id);

alter table public.invoice_items
  add column if not exists work_order_id uuid references public.work_orders(id);

alter table public.invoice_work_orders enable row level security;
create policy invoice_wo_select on public.invoice_work_orders for select to authenticated
  using (exists (select 1 from public.invoices i where i.id = invoice_id
                 and public.has_role('pemilik','kepala_bengkel','admin','finance') and public.can_access_branch(i.branch_id)));

-- Invoice hanya diubah lewat fungsi di bawah.

-- ---------------------------------------------------------------------
-- 3. Fungsi bantu
-- ---------------------------------------------------------------------
-- Tambah hari kerja Senin–Sabtu (Minggu dilewati, libur nasional tetap dihitung)
create or replace function public.add_working_days(p_date date, p_days int) returns date
language plpgsql immutable as $$
declare d date := p_date; n int := 0;
begin
  if coalesce(p_days, 0) <= 0 then return p_date; end if;
  while n < p_days loop
    d := d + 1;
    if extract(isodow from d) <> 7 then n := n + 1; end if;
  end loop;
  return d;
end $$;

-- Nilai satu work order = jumlah baris - diskon total estimasi
create or replace function public.wo_amount(p_wo uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select greatest(coalesce((select sum(line_total) from public.work_order_items where work_order_id = p_wo), 0)
                  - coalesce((select discount_total from public.work_orders where id = p_wo), 0), 0)
$$;

-- Invoice utama (bukan own risk) yang masih aktif untuk sebuah work order
create or replace function public.wo_active_invoice(p_wo uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select i.id from public.invoice_work_orders iw join public.invoices i on i.id = iw.invoice_id
   where iw.work_order_id = p_wo and i.status <> 'batal' and i.kind <> 'own_risk'
   limit 1
$$;

-- Nomor invoice: AWI/26/INV/0001 (urut per tahun)
create or replace function public.next_invoice_number(p_branch uuid, p_date date) returns text
language plpgsql security definer set search_path = public as $$
declare v_prefix text; v_no int; v_year text := to_char(p_date, 'YYYY');
begin
  select coalesce(nullif(btrim(invoice_prefix), ''), code) into v_prefix from public.branches where id = p_branch;
  insert into public.doc_counters (branch_id, doc_type, period, last_no) values (p_branch, 'INVY', v_year, 1)
  on conflict (branch_id, doc_type, period) do update set last_no = public.doc_counters.last_no + 1
  returning last_no into v_no;
  return v_prefix || '/' || to_char(p_date, 'YY') || '/INV/' || lpad(v_no::text, 4, '0');
end $$;
revoke execute on function public.next_invoice_number(uuid, date) from public, anon, authenticated;

create or replace function public.inv_check(p_id uuid, p_lock boolean default true) returns public.invoices
language plpgsql security definer set search_path = public as $$
declare v public.invoices;
begin
  if not public.has_role('pemilik','kepala_bengkel','finance') then
    raise exception 'Hanya Pemilik, Kepala Bengkel, atau Finance yang bisa mengubah invoice';
  end if;
  if p_lock then select * into v from public.invoices where id = p_id for update;
  else select * into v from public.invoices where id = p_id; end if;
  if not found or not public.can_access_branch(v.branch_id) then raise exception 'Invoice tidak ditemukan'; end if;
  return v;
end $$;
revoke execute on function public.inv_check(uuid, boolean) from public, anon, authenticated;

-- Hitung ulang isi & total invoice draf dari work order-nya
create or replace function public.recalc_invoice(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v public.invoices; v_parts numeric; v_svc numeric; v_disc numeric; v_base numeric; v_dpp numeric; v_ppn numeric;
begin
  select * into v from public.invoices where id = p_id;
  if v.kind = 'own_risk' then
    v_dpp := v.own_risk_amount + v.other_amount;
    v_ppn := case when v.use_ppn then round(v_dpp * v.ppn_rate / 100, 0) else 0 end;
    update public.invoices set subtotal_parts = 0, subtotal_services = 0, discount = 0, dpp = v_dpp,
           ppn_amount = v_ppn, total = v_dpp + v_ppn where id = p_id;
    return;
  end if;
  update public.invoice_work_orders iw
     set amount = public.wo_amount(iw.work_order_id),
         spk_number = (select spk_number from public.work_orders where id = iw.work_order_id)
   where iw.invoice_id = p_id;
  select coalesce(sum(i.line_total) filter (where i.item_type = 'sparepart'), 0),
         coalesce(sum(i.line_total) filter (where i.item_type = 'jasa'), 0)
    into v_parts, v_svc
    from public.work_order_items i join public.invoice_work_orders iw on iw.work_order_id = i.work_order_id
   where iw.invoice_id = p_id;
  select coalesce(sum(w.discount_total), 0) into v_disc
    from public.work_orders w join public.invoice_work_orders iw on iw.work_order_id = w.id where iw.invoice_id = p_id;
  v_base := greatest(v_parts + v_svc - v_disc, 0);
  v_dpp := greatest(v_base - case when v.kind = 'asuransi' then v.own_risk_amount else 0 end, 0) + v.other_amount;
  v_ppn := case when v.use_ppn then round(v_dpp * v.ppn_rate / 100, 0) else 0 end;
  update public.invoices set subtotal_parts = v_parts, subtotal_services = v_svc, discount = v_disc,
         dpp = v_dpp, ppn_amount = v_ppn, total = v_dpp + v_ppn
   where id = p_id;
end $$;
revoke execute on function public.recalc_invoice(uuid) from public, anon, authenticated;

-- Isi otomatis kolom dari work order (No. SPK, No. PO, No. Klaim, estimasi, uraian biaya)
create or replace function public.fill_invoice_defaults(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_spk text; v_po text; v_claim text; v_est text; v_has_parts boolean; v_ins text;
begin
  select c.name into v_ins from public.invoices i join public.work_orders w on w.id = i.work_order_id
    join public.customers c on c.id = w.insurer_id where i.id = p_id;
  select string_agg(distinct w.spk_number, ' & '), string_agg(distinct w.po_number, ' & '), string_agg(distinct w.claim_number, ' & ')
    into v_spk, v_po, v_claim
    from public.work_orders w join public.invoice_work_orders iw on iw.work_order_id = w.id where iw.invoice_id = p_id;
  select string_agg(e.number || ' / ' || to_char(e.estimate_date, 'DD-MM-YYYY'), ', ' order by e.estimate_date)
    into v_est
    from public.estimates e join public.invoice_work_orders iw on iw.work_order_id = e.work_order_id
   where iw.invoice_id = p_id and e.is_latest and e.status = 'disetujui';
  select exists (select 1 from public.work_order_items i join public.invoice_work_orders iw on iw.work_order_id = i.work_order_id
                  where iw.invoice_id = p_id and i.item_type = 'sparepart') into v_has_parts;
  update public.invoices
     set extra_fields = coalesce(extra_fields, '{}'::jsonb)
                        || jsonb_strip_nulls(jsonb_build_object('no_spk', v_spk, 'no_po', v_po, 'no_klaim', v_claim, 'no_polisi', plate_number, 'asuransi', v_ins)),
         estimate_ref = v_est,
         repair_description = case when kind = 'own_risk' then repair_description
                                   when v_has_parts then 'Jasa Perbaikan & Penggantian Sparepart' else 'Jasa Perbaikan' end
   where id = p_id;
end $$;
revoke execute on function public.fill_invoice_defaults(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. Buat, ubah, terbitkan, batalkan
-- ---------------------------------------------------------------------
-- Work order yang siap ditagih untuk satu kendaraan (selesai/diambil, belum masuk invoice aktif)
create or replace function public.billable_work_orders(p_vehicle uuid default null)
returns table (work_order_id uuid, number text, vehicle_id uuid, plate_number text, spk_number text, status public.wo_status,
               is_additional boolean, insurer_id uuid, customer_id uuid, finished_at timestamptz, amount numeric)
language sql stable security definer set search_path = public as $$
  select w.id, w.number, w.vehicle_id, v.plate_number, w.spk_number, w.status, w.is_additional, w.insurer_id, w.customer_id,
         w.finished_at, public.wo_amount(w.id)
    from public.work_orders w join public.vehicles v on v.id = w.vehicle_id
   where w.status in ('selesai','diambil') and public.can_access_branch(w.branch_id)
     and public.has_role('pemilik','kepala_bengkel','admin','finance')
     and (p_vehicle is null or w.vehicle_id = p_vehicle)
     and public.wo_active_invoice(w.id) is null
   order by v.plate_number, w.finished_at
$$;

-- Set daftar work order dalam invoice draf
create or replace function public.set_invoice_work_orders(p_id uuid, p_work_orders uuid[]) returns void
language plpgsql security definer set search_path = public as $$
declare v public.invoices; w record; n int := 0; v_ins uuid; v_first boolean := true;
begin
  v := public.inv_check(p_id);
  if v.status <> 'draf' then raise exception 'Invoice sudah terbit, isinya tidak bisa diubah'; end if;
  if v.kind = 'own_risk' then raise exception 'Invoice own risk tidak berisi work order'; end if;
  if coalesce(array_length(p_work_orders, 1), 0) = 0 then raise exception 'Pilih minimal satu work order'; end if;
  delete from public.invoice_work_orders where invoice_id = p_id;
  for w in select * from public.work_orders where id = any(p_work_orders) order by is_additional, entered_at loop
    if w.branch_id <> v.branch_id then raise exception 'Work order % beda cabang', w.number; end if;
    if w.vehicle_id <> v.vehicle_id then raise exception 'Work order % bukan untuk kendaraan yang sama', w.number; end if;
    if w.status not in ('selesai','diambil') then raise exception 'Work order % belum Selesai', w.number; end if;
    if public.wo_active_invoice(w.id) is not null then raise exception 'Work order % sudah masuk invoice lain', w.number; end if;
    if v_first then v_ins := w.insurer_id; v_first := false;
    elsif w.insurer_id is distinct from v_ins then
      raise exception 'Work order % punya pihak penagihan (asuransi) yang berbeda. Buat invoice terpisah.', w.number;
    end if;
    insert into public.invoice_work_orders (invoice_id, work_order_id, sort_order, spk_number)
    values (p_id, w.id, n, w.spk_number);
    n := n + 1;
  end loop;
  if n <> array_length(p_work_orders, 1) then raise exception 'Sebagian work order tidak ditemukan'; end if;
  perform public.fill_invoice_defaults(p_id);
  perform public.recalc_invoice(p_id);
end $$;

-- Buat invoice draf dari satu atau beberapa work order kendaraan yang sama
create or replace function public.create_invoice_draft(p_work_orders uuid[]) returns uuid
language plpgsql security definer set search_path = public as $$
declare w public.work_orders; v_br public.branches; v_id uuid; v_veh public.vehicles; v_bill uuid; v_bank uuid; v_signer uuid;
begin
  if not public.has_role('pemilik','kepala_bengkel','finance') then
    raise exception 'Hanya Pemilik, Kepala Bengkel, atau Finance yang bisa membuat invoice';
  end if;
  select * into w from public.work_orders where id = p_work_orders[1];
  if not found or not public.can_access_branch(w.branch_id) then raise exception 'Work order tidak ditemukan'; end if;
  select * into v_br from public.branches where id = w.branch_id;
  select * into v_veh from public.vehicles where id = w.vehicle_id;
  v_bill := coalesce(w.insurer_id, w.customer_id);
  select id into v_bank from public.bank_accounts where branch_id = w.branch_id and is_active order by is_default desc, sort_order limit 1;
  select id into v_signer from public.invoice_signers where branch_id = w.branch_id and is_active order by is_default desc, sort_order limit 1;

  insert into public.invoices (branch_id, kind, work_order_id, vehicle_id, customer_id, bill_to_id, bill_to_name,
                               vehicle_desc, plate_number, payment_term, top_days, note, ppn_rate, bank_account_id, signer_id,
                               extra_show, status)
  values (w.branch_id, case when w.insurer_id is null then 'normal' else 'asuransi' end::public.invoice_kind,
          w.id, w.vehicle_id, w.customer_id, v_bill, (select name from public.customers where id = v_bill),
          upper(btrim(concat_ws(' ', v_veh.brand, v_veh.model))), v_veh.plate_number,
          case when w.insurer_id is not null or (select type from public.customers where id = w.customer_id) <> 'perorangan'
               then 'tempo' else 'tunai' end::public.payment_term,
          v_br.invoice_top_days, v_br.invoice_top_note, v_br.ppn_rate, v_bank, v_signer,
          array['no_spk'], 'draf')
  returning id into v_id;

  perform public.set_invoice_work_orders(v_id, p_work_orders);
  return v_id;
end $$;

-- Ubah isian draf (dan kolom tampilan invoice yang sudah terbit, selama tidak mengubah total)
create or replace function public.save_invoice(p_id uuid, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare v public.invoices; v_paid boolean;
begin
  v := public.inv_check(p_id);
  if v.status = 'batal' then raise exception 'Invoice ini sudah dibatalkan'; end if;
  -- Kolom tampilan: boleh diubah kapan saja
  update public.invoices set
    bill_to_name       = coalesce(nullif(btrim(p->>'bill_to_name'), ''), bill_to_name),
    vehicle_desc       = case when p ? 'vehicle_desc' then nullif(btrim(p->>'vehicle_desc'), '') else vehicle_desc end,
    repair_description = case when p ? 'repair_description' then nullif(btrim(p->>'repair_description'), '') else repair_description end,
    estimate_ref       = case when p ? 'estimate_ref' then nullif(btrim(p->>'estimate_ref'), '') else estimate_ref end,
    note               = case when p ? 'note' then nullif(btrim(p->>'note'), '') else note end,
    extra_fields       = case when p ? 'extra_fields' then coalesce(p->'extra_fields', '{}'::jsonb) else extra_fields end,
    extra_show         = case when p ? 'extra_show' then array(select jsonb_array_elements_text(p->'extra_show')) else extra_show end,
    bank_account_id    = case when p ? 'bank_account_id' then nullif(p->>'bank_account_id', '')::uuid else bank_account_id end,
    signer_id          = case when p ? 'signer_id' then nullif(p->>'signer_id', '')::uuid else signer_id end,
    external_ref       = case when p ? 'external_ref' then nullif(btrim(p->>'external_ref'), '') else external_ref end,
    notes              = case when p ? 'notes' then nullif(btrim(p->>'notes'), '') else notes end
  where id = p_id;

  -- PPN boleh diganti selama belum ada pembayaran
  if p ? 'use_ppn' and (p->>'use_ppn')::boolean is distinct from v.use_ppn then
    select exists (select 1 from public.invoice_payments where invoice_id = p_id and not coalesce(is_cancelled, false)) into v_paid;
    if v.status = 'terbit' and v_paid then raise exception 'Sudah ada pembayaran. PPN tidak bisa diganti; batalkan invoice dan buat ulang.'; end if;
    update public.invoices set use_ppn = (p->>'use_ppn')::boolean,
           ppn_rate = (select ppn_rate from public.branches where id = v.branch_id) where id = p_id;
    if v.status = 'terbit' then
      update public.invoices set ppn_amount = case when use_ppn then round(dpp * ppn_rate / 100, 0) else 0 end where id = p_id;
      update public.invoices set total = dpp + ppn_amount where id = p_id;
      perform public.refresh_invoice_paid(p_id);
    end if;
  end if;

  if v.status = 'draf' then
    update public.invoices set
      invoice_date     = coalesce(nullif(p->>'invoice_date', '')::date, invoice_date),
      payment_term     = coalesce(nullif(p->>'payment_term', '')::public.payment_term, payment_term),
      top_days         = case when p ? 'top_days' then nullif(p->>'top_days', '')::int else top_days end,
      own_risk_amount  = case when p ? 'own_risk_amount' then greatest(coalesce(nullif(p->>'own_risk_amount', '')::numeric, 0), 0) else own_risk_amount end,
      other_label      = case when p ? 'other_label' then nullif(btrim(p->>'other_label'), '') else other_label end,
      other_amount     = case when p ? 'other_amount' then coalesce(nullif(p->>'other_amount', '')::numeric, 0) else other_amount end,
      external_billing = case when p ? 'external_billing' then coalesce((p->>'external_billing')::boolean, false) and kind = 'asuransi' else external_billing end
    where id = p_id;
    perform public.recalc_invoice(p_id);
  elsif p ? 'own_risk_amount' or p ? 'other_amount' or p ? 'payment_term' or p ? 'invoice_date' then
    -- diabaikan diam-diam bila nilainya sama; tolak bila berubah
    if coalesce(nullif(p->>'own_risk_amount', '')::numeric, v.own_risk_amount) <> v.own_risk_amount
       or coalesce(nullif(p->>'other_amount', '')::numeric, v.other_amount) <> v.other_amount then
      raise exception 'Invoice sudah terbit. Nilai tagihan tidak bisa diubah; batalkan invoice dan buat ulang.';
    end if;
  end if;
end $$;

create or replace function public.delete_invoice_draft(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v public.invoices;
begin
  v := public.inv_check(p_id);
  if v.status <> 'draf' then raise exception 'Hanya draf yang bisa dihapus. Invoice terbit dibatalkan dengan alasan.'; end if;
  delete from public.invoices where id = p_id;
end $$;

-- Terbitkan: kunci isi, salin baris, beri nomor, hitung jatuh tempo, buat invoice own risk.
create or replace function public.issue_invoice(p_id uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v public.invoices; w record; v_cost numeric; v_or uuid; v_cust public.customers; v_wo public.work_orders;
begin
  v := public.inv_check(p_id);
  if v.status <> 'draf' then raise exception 'Invoice ini sudah terbit'; end if;
  if v.kind <> 'own_risk' and not exists (select 1 from public.invoice_work_orders where invoice_id = p_id) then
    raise exception 'Invoice belum berisi work order';
  end if;
  -- pastikan work order masih bisa ditagih & sparepart sudah keluar dari stok
  for w in select iw.work_order_id, wo.number, wo.status from public.invoice_work_orders iw
             join public.work_orders wo on wo.id = iw.work_order_id where iw.invoice_id = p_id loop
    if w.status not in ('selesai','diambil') then raise exception 'Work order % belum Selesai', w.number; end if;
    if exists (select 1 from public.invoice_work_orders iw2 join public.invoices i2 on i2.id = iw2.invoice_id
                where iw2.work_order_id = w.work_order_id and i2.id <> p_id and i2.status = 'terbit' and i2.kind <> 'own_risk') then
      raise exception 'Work order % sudah masuk invoice lain', w.number;
    end if;
    perform public.issue_wo_parts_internal(w.work_order_id);
  end loop;

  perform public.recalc_invoice(p_id);
  select * into v from public.invoices where id = p_id;
  if v.kind = 'asuransi' and v.own_risk_amount > (v.subtotal_parts + v.subtotal_services - v.discount) then
    raise exception 'Own risk lebih besar dari total perbaikan';
  end if;
  if v.total <= 0 and not (v.kind = 'asuransi' and v.own_risk_amount > 0) then
    raise exception 'Total invoice Rp 0. Periksa isi work order.';
  end if;

  -- salin baris pekerjaan (harga beli dari batch untuk laporan laba)
  delete from public.invoice_items where invoice_id = p_id;
  insert into public.invoice_items (invoice_id, sort_order, item_type, part_id, batch_id, service_id, description, qty, unit,
                                    unit_price, discount_percent, buy_price, work_order_id)
  select p_id, row_number() over (order by iw.sort_order, i.sort_order)::int, i.item_type, i.part_id, i.batch_id, i.service_id,
         i.description, i.qty, i.unit, i.unit_price, i.discount_percent,
         case when i.item_type = 'sparepart' then (select b.buy_price from public.stock_batches b where b.id = i.batch_id) end,
         i.work_order_id
    from public.work_order_items i join public.invoice_work_orders iw on iw.work_order_id = i.work_order_id
   where iw.invoice_id = p_id;
  select coalesce(sum(qty * coalesce(buy_price, 0)), 0) into v_cost from public.invoice_items where invoice_id = p_id and item_type = 'sparepart';

  update public.invoices
     set status = 'terbit', issued_at = now(), issued_by = auth.uid(), cost_of_parts = round(v_cost, 0),
         number = case when external_billing then null else public.next_invoice_number(branch_id, invoice_date) end,
         due_date = case when payment_term = 'tempo' then public.add_working_days(invoice_date, coalesce(top_days, 0)) else invoice_date end
   where id = p_id;

  -- Invoice own risk ke pemilik kendaraan
  if v.kind = 'asuransi' and v.own_risk_amount > 0 then
    select * into v_cust from public.customers where id = v.customer_id;
    select * into v_wo from public.work_orders where id = v.work_order_id;
    insert into public.invoices (branch_id, kind, work_order_id, vehicle_id, customer_id, bill_to_id, bill_to_name, vehicle_desc,
                                 plate_number, repair_description, estimate_ref, payment_term, invoice_date, due_date,
                                 own_risk_amount, ppn_rate, bank_account_id, signer_id, extra_fields, extra_show,
                                 related_invoice_id, status, issued_at, issued_by, number)
    values (v.branch_id, 'own_risk', v.work_order_id, v.vehicle_id, v.customer_id, v.customer_id,
            coalesce(nullif(v_wo.insured_name, ''), v_cust.name), v.vehicle_desc, v.plate_number,
            'Own Risk (Risiko Sendiri) Klaim ' || coalesce((select name from public.customers where id = v.bill_to_id), 'Asuransi'),
            v.estimate_ref, 'tunai', v.invoice_date, v.invoice_date, v.own_risk_amount, v.ppn_rate, v.bank_account_id, v.signer_id,
            v.extra_fields, array['no_spk','no_klaim'], p_id, 'terbit', now(), auth.uid(),
            public.next_invoice_number(v.branch_id, v.invoice_date))
    returning id into v_or;
    perform public.recalc_invoice(v_or);
    update public.invoices set related_invoice_id = v_or where id = p_id;
  end if;
  return p_id;
end $$;

-- Batalkan invoice terbit (beserta pasangannya: tagihan asuransi <-> own risk)
create or replace function public.cancel_invoice(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare v public.invoices; v_ids uuid[];
begin
  v := public.inv_check(p_id);
  if v.status <> 'terbit' then raise exception 'Hanya invoice terbit yang bisa dibatalkan'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'Isi alasan pembatalan'; end if;
  v_ids := array_remove(array[v.id, v.related_invoice_id], null);
  if exists (select 1 from public.invoice_payments where invoice_id = any(v_ids) and not coalesce(is_cancelled, false)) then
    raise exception 'Sudah ada pembayaran. Batalkan pembayarannya dulu.';
  end if;
  update public.invoices set status = 'batal', cancel_reason = btrim(p_reason), cancelled_at = now(), cancelled_by = auth.uid()
   where id = any(v_ids) and status = 'terbit';
end $$;

-- ---------------------------------------------------------------------
-- 5. Kunci work order yang sudah masuk invoice terbit
-- ---------------------------------------------------------------------
create or replace function public.wo_is_invoiced(p_wo uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.invoice_work_orders iw join public.invoices i on i.id = iw.invoice_id
                  where iw.work_order_id = p_wo and i.status = 'terbit')
$$;

create or replace function public.tg_wo_item_invoice_lock() returns trigger
language plpgsql as $$
begin
  if public.wo_is_invoiced(coalesce(new.work_order_id, old.work_order_id)) then
    raise exception 'Work order ini sudah masuk invoice terbit. Batalkan invoice dulu untuk mengubah pekerjaan.';
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists work_order_items_invoice_lock on public.work_order_items;
create trigger work_order_items_invoice_lock before insert or update or delete on public.work_order_items
  for each row execute function public.tg_wo_item_invoice_lock();

create or replace function public.tg_wo_invoice_lock() returns trigger
language plpgsql as $$
begin
  if (new.status is distinct from old.status and new.status not in ('selesai','diambil')
      or new.discount_total is distinct from old.discount_total)
     and public.wo_is_invoiced(new.id) then
    raise exception 'Work order ini sudah masuk invoice terbit. Batalkan invoice dulu.';
  end if;
  return new;
end $$;
drop trigger if exists work_orders_invoice_lock on public.work_orders;
create trigger work_orders_invoice_lock before update on public.work_orders
  for each row execute function public.tg_wo_invoice_lock();

-- ---------------------------------------------------------------------
-- 6. Pembayaran invoice: kolom batal + status bayar (dipakai juga di pembaruan 010)
-- ---------------------------------------------------------------------
alter table public.invoice_payments add column if not exists is_cancelled boolean not null default false;

create or replace function public.refresh_invoice_paid(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_paid numeric; v_total numeric;
begin
  select coalesce(sum(amount), 0) into v_paid from public.invoice_payments where invoice_id = p_id and not is_cancelled;
  select total into v_total from public.invoices where id = p_id;
  update public.invoices
     set paid_amount = v_paid,
         pay_status = case when v_paid <= 0 then 'belum_bayar'::public.pay_status
                           when v_paid >= v_total then 'lunas'::public.pay_status
                           else 'sebagian'::public.pay_status end
   where id = p_id;
end $$;
revoke execute on function public.refresh_invoice_paid(uuid) from public, anon, authenticated;

-- 7. Kolom tambahan bawaan: tambah "No. Klaim" & "Asuransi" bila belum ada
insert into public.invoice_field_defs (branch_id, field_key, label, sort_order)
select b.id, 'asuransi', 'Asuransi', 5 from public.branches b
on conflict (branch_id, field_key) do nothing;

create index if not exists invoices_status_idx on public.invoices (branch_id, status, invoice_date);
create index if not exists invoices_vehicle_idx on public.invoices (vehicle_id);
