-- =====================================================================
-- 049 — Hapus fitur biaya rutin (permintaan Pemilik)
--
--  Menu Biaya Operasional tidak lagi punya daftar "Biaya rutin".
--  Yang dihapus: tabel recurring_expenses, fungsi fill_recurring_expenses,
--  dan penanda biaya rutin di operating_expenses.
--  Biaya operasional yang sudah dicatat TIDAK ikut terhapus.
--
-- Aman dijalankan berulang kali. Jalankan di Supabase SQL Editor setelah 048.
-- =====================================================================

drop function if exists public.fill_recurring_expenses(uuid, date);
drop index if exists public.operating_expenses_recurring_uniq;
alter table if exists public.operating_expenses drop column if exists recurring_id;
alter table if exists public.operating_expenses drop column if exists recurring_month;
drop table if exists public.recurring_expenses;

notify pgrst, 'reload schema';
