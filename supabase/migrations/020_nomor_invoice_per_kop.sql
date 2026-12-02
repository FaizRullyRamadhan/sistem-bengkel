-- =====================================================================
-- 020 — Nomor invoice terpisah per kop surat (per PT)
--
--  - Setiap kop punya kode nomor invoice & urutan sendiri, mis. AWI/26/INV/0001
--    untuk PT pertama dan XYZ/26/INV/0001 untuk PT kedua.
--  - Kop utama yang dibuat 019 memakai kode nomor cabang yang sekarang dan
--    MELANJUTKAN urutan nomor yang sudah berjalan.
--  - Kode nomor tidak boleh kembar dalam satu cabang.
--  - Setelah invoice terbit dengan nomor, kopnya tidak bisa diganti lagi.
--  - PPN & TOP tetap per cabang.
--
-- Jalankan SEKALI di Supabase SQL Editor setelah 019.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Kode & kunci urutan nomor per kop
-- ---------------------------------------------------------------------
alter table public.letterheads add column if not exists invoice_prefix text;   -- kode nomor invoice PT ini, mis. AWI
alter table public.letterheads add column if not exists counter_key    text;   -- kunci urutan di doc_counters (kosong = per kop)

-- Kop pertama tiap cabang meneruskan kode & urutan nomor cabang ('INVY')
with firsts as (
  select distinct on (l.branch_id) l.id
    from public.letterheads l
   where not exists (select 1 from public.letterheads x where x.branch_id = l.branch_id and x.counter_key = 'INVY')
   order by l.branch_id, l.is_default desc, l.sort_order, l.created_at
)
update public.letterheads l
   set counter_key = 'INVY',
       invoice_prefix = coalesce(l.invoice_prefix, (select coalesce(nullif(upper(btrim(b.invoice_prefix)), ''), b.code) from public.branches b where b.id = l.branch_id))
  from firsts f where f.id = l.id;

-- Kop lain yang belum punya kode: diberi kode sementara (bisa diubah di Pengaturan Invoice)
update public.letterheads l
   set invoice_prefix = 'KOP' || n.rn
  from (select id, row_number() over (partition by branch_id order by created_at) + 1 as rn
          from public.letterheads where invoice_prefix is null) n
 where n.id = l.id;

alter table public.letterheads alter column invoice_prefix set not null;
create unique index if not exists letterheads_prefix_uniq on public.letterheads (branch_id, upper(btrim(invoice_prefix)));

-- ---------------------------------------------------------------------
-- 2. Nomor invoice per kop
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
-- 3. Kop invoice dikunci setelah terbit dengan nomor
-- ---------------------------------------------------------------------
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
-- 4. PPN & TOP tetap per cabang (kode nomor sekarang di kop)
-- ---------------------------------------------------------------------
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
