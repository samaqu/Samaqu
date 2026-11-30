-- Mengembalikan penjaga berat samaqu_edit_order_items ke versi lama (berlaku untuk semua order).
do $$
declare
  d text;
  n text;
  old_guard constant text := 'if v_old_weight > 0 and coalesce(p_new_weight, 0) > v_old_weight then';
  new_guard constant text := 'if v_old_weight > 0 and coalesce(nullif(v_order.awb_no, ''''), '''') <> '''' and coalesce(p_new_weight, 0) > v_old_weight then';
begin
  select pg_get_functiondef(
    'public.samaqu_edit_order_items(text,text,jsonb,jsonb,numeric,integer,text,jsonb,text,text)'::regprocedure
  ) into d;
  n := replace(d, new_guard, old_guard);
  if n = d then
    raise exception 'Penjaga baru tidak ditemukan; rollback dibatalkan';
  end if;
  execute n;
end $$;
