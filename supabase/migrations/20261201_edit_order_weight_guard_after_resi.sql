-- Batas "berat baru tidak boleh melebihi berat lama" pada samaqu_edit_order_items
-- sekarang HANYA berlaku setelah resi terbit (orders.awb_no terisi).
-- Sebelum resi, berat order boleh naik (orders.weight ikut diperbarui oleh fungsi yang sama).
--
-- Fungsi diganti lewat replace() pada definisi yang sedang aktif, jadi seluruh isi lain
-- tidak tersentuh. Gagal bila potongan lama tidak ditemukan (mis. fungsi sudah berubah).
-- Rollback: supabase/rollback/20261201_edit_order_weight_guard_after_resi_rollback.sql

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
  n := replace(d, old_guard, new_guard);
  if n = d then
    raise exception 'Penjaga berat lama tidak ditemukan; migrasi dibatalkan';
  end if;
  execute n;
end $$;
