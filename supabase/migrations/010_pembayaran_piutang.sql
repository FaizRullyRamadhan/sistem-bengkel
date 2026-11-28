-- =====================================================================
--  PEMBARUAN 010 — Pembayaran invoice & piutang (Minggu 2, hari 13–14)
--  - Pembayaran tunai atau transfer (pilih rekening), boleh dicicil sampai lunas.
--  - Status invoice: Belum Bayar, Sebagian, Lunas (Terlambat = lewat jatuh tempo).
--  - Pembayaran yang salah input bisa dibatalkan (jejak tetap tersimpan).
--  - Hanya Finance & Pemilik yang mencatat pembayaran.
--  Jalankan SEKALI di Supabase (setelah 009): SQL Editor > New query > tempel > Run.
-- =====================================================================

create or replace function public.pay_invoice(
  p_invoice uuid, p_amount numeric, p_method public.payment_method,
  p_bank uuid default null, p_date date default null, p_reference text default null, p_notes text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v public.invoices; v_id uuid;
begin
  if not public.has_role('pemilik','finance') then raise exception 'Hanya Finance atau Pemilik yang bisa mencatat pembayaran'; end if;
  select * into v from public.invoices where id = p_invoice for update;
  if not found or not public.can_access_branch(v.branch_id) then raise exception 'Invoice tidak ditemukan'; end if;
  if v.status <> 'terbit' then raise exception 'Pembayaran hanya untuk invoice yang sudah terbit'; end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'Jumlah bayar harus lebih dari 0'; end if;
  if p_amount > v.total - v.paid_amount then
    raise exception 'Jumlah bayar melebihi sisa tagihan (sisa Rp %)', replace(to_char(v.total - v.paid_amount, 'FM999,999,999,999'), ',', '.');
  end if;
  if p_method = 'transfer' and p_bank is null then raise exception 'Pilih rekening tujuan transfer'; end if;
  insert into public.invoice_payments (invoice_id, paid_at, amount, method, bank_account_id, reference, notes)
  values (p_invoice, coalesce(p_date, (now() at time zone 'Asia/Jakarta')::date), p_amount, p_method, p_bank,
          nullif(btrim(p_reference), ''), nullif(btrim(p_notes), ''))
  returning id into v_id;
  perform public.refresh_invoice_paid(p_invoice);
  return v_id;
end $$;

create or replace function public.cancel_invoice_payment(p_payment uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_inv uuid; v_branch uuid;
begin
  if not public.has_role('pemilik','finance') then raise exception 'Hanya Finance atau Pemilik yang bisa membatalkan pembayaran'; end if;
  select ip.invoice_id, i.branch_id into v_inv, v_branch
    from public.invoice_payments ip join public.invoices i on i.id = ip.invoice_id where ip.id = p_payment;
  if v_inv is null or not public.can_access_branch(v_branch) then raise exception 'Pembayaran tidak ditemukan'; end if;
  update public.invoice_payments set is_cancelled = true where id = p_payment;
  perform public.refresh_invoice_paid(v_inv);
end $$;

-- Pembayaran hanya lewat fungsi di atas
drop policy if exists invoice_payments_insert on public.invoice_payments;

create index if not exists invoice_payments_inv_idx on public.invoice_payments (invoice_id);
create index if not exists invoices_pay_idx on public.invoices (branch_id, status, pay_status, due_date);
