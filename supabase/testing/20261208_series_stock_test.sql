-- Uji 20261208_series_stock.sql
--
-- HANYA dijalankan di dalam transaksi yang DIBATALKAN:
--   begin;
--     <isi 20261208_series_stock.sql>   (kalau belum diterapkan)
--     <file ini>
--     select * from pg_temp.res order by n;
--   rollback;
-- Uji mengubah data sungguhan (stok induk, series_stock), jadi jangan jalankan tanpa rollback.

create temp table res (n serial, step text, hasil text);

do $t$
declare
  v_ref uuid := gen_random_uuid();
  v_ref2 uuid := gen_random_uuid();
  v_im text := 'thobe-broken-white-imron';
  v_ba text := 'thobe-broken-white-bayati';
  v_ji text := 'thobe-broken-white-jiharkah';
  v_par integer;
  v_x integer;
  v_y integer;
  v_ok boolean;
  v_beda integer;
  v_baris_lama integer;
  v_baris_baru integer;
  v_pub integer;
begin
  -- T1: tanpa stok khusus, semua angka sama persis dengan sebelum perubahan
  select count(*) into v_baris_lama from public._snap_effective_20261208;
  select count(*) into v_baris_baru from public.samaqu_effective_stock_map(null);
  select count(*) into v_beda
  from public._snap_effective_20261208 s
  full join public.samaqu_effective_stock_map(null) n using (product_id, color, size)
  where s.effective_stock is distinct from n.effective_stock;
  insert into res(step, hasil) values
    ('T1 baris lama / baru', v_baris_lama || ' / ' || v_baris_baru),
    ('T1 selisih angka (harus 0)', v_beda::text);

  select stock into v_par from public.product_variants
   where product_id = v_ji and lower(color) = 'default' and size = 'S';
  insert into res(step, hasil) values ('Stok induk Jiharkah S sekarang', coalesce(v_par::text, 'TIDAK ADA'));

  -- T2: tambah stok khusus Imron S = 1
  perform public.samaqu_adjust_series_stock(v_im, 'default', 'S', 1, 'uji dry-run', 'dryrun');
  v_x := public.samaqu_variant_effective_stock(v_im, 'default', 'S');
  v_y := public.samaqu_variant_effective_stock(v_ba, 'default', 'S');
  v_pub := public.samaqu_public_variant_stock(v_im, 'default', 'S');
  insert into res(step, hasil) values
    ('T2 Imron S efektif (harus induk+1 = ' || (v_par + 1) || ')', v_x::text),
    ('T2 Imron S versi publik (harus sama)', v_pub::text),
    ('T2 Bayati S efektif (harus = induk ' || v_par || ')', v_y::text),
    ('T2 Jiharkah S efektif (harus = induk ' || v_par || ')', public.samaqu_variant_effective_stock(v_ji, 'default', 'S')::text);

  -- T3: jual 1 -> pakai stok khusus dulu, induk tidak berubah
  v_ok := public.samaqu_decrement_stock(v_im, 'default', 'S', 1, 'order', v_ref);
  select series_stock into v_x from public.product_variants where product_id = v_im and lower(color) = 'default' and size = 'S';
  select stock into v_y from public.product_variants where product_id = v_ji and lower(color) = 'default' and size = 'S';
  insert into res(step, hasil) values
    ('T3 jual 1 berhasil', v_ok::text),
    ('T3 series_stock sesudah (harus 0)', v_x::text),
    ('T3 induk sesudah (harus ' || v_par || ')', v_y::text);

  -- T4: batalkan -> balik ke stok khusus, induk tidak berubah
  perform public.samaqu_restore_stock(v_im, 'default', 'S', 1, 'order', v_ref);
  select series_stock into v_x from public.product_variants where product_id = v_im and lower(color) = 'default' and size = 'S';
  select stock into v_y from public.product_variants where product_id = v_ji and lower(color) = 'default' and size = 'S';
  insert into res(step, hasil) values
    ('T4 series_stock sesudah batal (harus 1)', v_x::text),
    ('T4 induk sesudah batal (harus ' || v_par || ')', v_y::text);

  -- T5: campuran. Induk S dinaikkan jadi 5, jual 3 -> khusus 1 + induk 2
  update public.product_variants set stock = 5
   where product_id = v_ji and lower(color) = 'default' and size = 'S';
  v_ok := public.samaqu_decrement_stock(v_im, 'default', 'S', 3, 'order', v_ref2);
  select series_stock into v_x from public.product_variants where product_id = v_im and lower(color) = 'default' and size = 'S';
  select stock into v_y from public.product_variants where product_id = v_ji and lower(color) = 'default' and size = 'S';
  insert into res(step, hasil) values
    ('T5 jual 3 berhasil', v_ok::text),
    ('T5 series_stock (harus 0)', v_x::text),
    ('T5 induk (harus 3)', v_y::text);
  perform public.samaqu_restore_stock(v_im, 'default', 'S', 3, 'order', v_ref2);
  select series_stock into v_x from public.product_variants where product_id = v_im and lower(color) = 'default' and size = 'S';
  select stock into v_y from public.product_variants where product_id = v_ji and lower(color) = 'default' and size = 'S';
  insert into res(step, hasil) values
    ('T5 sesudah batal series_stock (harus 1)', v_x::text),
    ('T5 sesudah batal induk (harus 5)', v_y::text);

  -- T6: minta lebih dari total (1 + 5 = 6, minta 7) -> ditolak, tidak ada yang berubah
  v_ok := public.samaqu_decrement_stock(v_im, 'default', 'S', 7, 'order', gen_random_uuid());
  select series_stock into v_x from public.product_variants where product_id = v_im and lower(color) = 'default' and size = 'S';
  select stock into v_y from public.product_variants where product_id = v_ji and lower(color) = 'default' and size = 'S';
  insert into res(step, hasil) values
    ('T6 jual 7 (harus false)', v_ok::text),
    ('T6 series_stock tetap (harus 1)', v_x::text),
    ('T6 induk tetap (harus 5)', v_y::text);

  -- T7: Bayati tidak boleh memakai stok khusus Imron (minta 6, induk hanya 5)
  v_ok := public.samaqu_decrement_stock(v_ba, 'default', 'S', 6, 'order', gen_random_uuid());
  insert into res(step, hasil) values ('T7 Bayati jual 6 (harus false)', v_ok::text);

  -- T8: penjagaan input
  begin
    perform public.samaqu_adjust_series_stock(v_im, 'default', 'S', 1, '', 'dryrun');
    insert into res(step, hasil) values ('T8a tanpa alasan', 'GAGAL: lolos');
  exception when others then
    insert into res(step, hasil) values ('T8a tanpa alasan ditolak', 'ok: ' || sqlerrm);
  end;
  begin
    perform public.samaqu_adjust_series_stock(v_ji, 'default', 'S', 1, 'uji', 'dryrun');
    insert into res(step, hasil) values ('T8b baris induk', 'GAGAL: lolos');
  exception when others then
    insert into res(step, hasil) values ('T8b baris induk ditolak', 'ok: ' || sqlerrm);
  end;
  begin
    perform public.samaqu_adjust_series_stock(v_im, 'default', 'S', -9, 'uji', 'dryrun');
    insert into res(step, hasil) values ('T8c jadi negatif', 'GAGAL: lolos');
  exception when others then
    insert into res(step, hasil) values ('T8c jadi negatif ditolak', 'ok: ' || sqlerrm);
  end;

  -- T9: riwayat stok tercatat
  select count(*) into v_x from public.stock_movements
   where product_id = v_im and source in ('series_stock', 'series_manual') and created_at > now() - interval '1 minute';
  insert into res(step, hasil) values ('T9 baris riwayat series (harus > 0)', v_x::text);
end
$t$;
