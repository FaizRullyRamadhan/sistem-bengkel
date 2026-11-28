-- =====================================================================
--  PEMBARUAN 004 — Pisahkan estimasi tambahan LAMA menjadi unit baru
--  Estimasi tambahan yang dibuat sebelum pembaruan 003 masih menyatu di work order
--  asalnya. File ini memindahkannya menjadi work order (unit) baru berstatus Antri /
--  Belum SPK, tertaut ke work order asal. Aman dijalankan lebih dari sekali.
--  Jalankan di Supabase: SQL Editor > New query > tempel > Run.
--  (Pastikan file 003 sudah dijalankan lebih dulu.)
-- =====================================================================
do $$
declare r record; v_new uuid; v_count int := 0;
begin
  for r in
    select e.* from public.estimates e
      join public.work_orders w on w.id = e.work_order_id
     where e.is_latest and e.is_additional and not w.is_additional
       and exists (select 1 from public.estimates m
                    where m.work_order_id = w.id and m.number <> e.number and not m.is_additional)
  loop
    insert into public.work_orders (branch_id, vehicle_id, customer_id, insurer_id, km_in, complaint,
                                    is_additional, parent_work_order_id, created_by)
    values (r.branch_id, r.vehicle_id, r.customer_id, r.insurer_id, r.km,
            coalesce(nullif(r.notes, ''), r.complaint), true, r.work_order_id, r.created_by)
    returning id into v_new;

    update public.work_order_items set work_order_id = v_new
     where work_order_id = r.work_order_id and source_estimate_number = r.number;

    update public.estimates set work_order_id = v_new, parent_work_order_id = r.work_order_id
     where number = r.number and branch_id = r.branch_id;

    v_count := v_count + 1;
  end loop;
  raise notice 'Estimasi tambahan yang dipisahkan menjadi unit baru: %', v_count;
end $$;
