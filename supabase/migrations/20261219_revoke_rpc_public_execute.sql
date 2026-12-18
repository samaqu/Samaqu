-- Cabut EXECUTE dari anon, authenticated, dan PUBLIC untuk fungsi SECURITY DEFINER yang hanya dipakai server.
--
-- Latar belakang: fungsi di schema public otomatis bisa dipanggil lewat /rest/v1/rpc oleh role anon/authenticated
-- (hak bawaan Supabase). `revoke ... from public` saja TIDAK mencabut hak yang diberikan eksplisit ke anon dan
-- authenticated, jadi keduanya harus disebut. Fungsi yang bisa dipanggil publik = siapa pun yang tahu anon key
-- (ada di browser) bisa menjalankannya, termasuk memotong kuota promo atau menulis hasil stock opname.
--
-- Dicabut (hanya dipanggil dari server dengan service role; sudah diperiksa di seluruh kode situs dan bot WA):
--   samaqu_consume_promo_quota, samaqu_restore_promo_quota   -> api/promo-order, lib/cancel-order
--   samaqu_effective_stock_map                               -> api/ops/*, cron restock-notify, bot WA (service key)
--   samaqu_save_stock_opname_lines                           -> api/ops/stock-opname
--   wa_inbox_notify_realtime                                 -> fungsi trigger; trigger tidak butuh EXECUTE pemanggil DML
--   rls_auto_enable                                          -> fungsi event trigger; dijalankan sistem, bukan lewat rpc
--
-- SENGAJA DIBIARKAN: samaqu_public_variant_stock (dipakai view stok varian yang dibaca halaman produk publik;
-- hak execute untuk anon/authenticated sudah diberikan sendiri di 20261105_public_variant_stock_view.sql).
--
-- Aman dijalankan berulang. Fungsi yang tidak ada dilewati. Semua overload ikut ditangani.
-- service_role tetap diberi EXECUTE supaya route server dan bot WA tidak terputus.

do $$
declare
  fn record;
begin
  for fn in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (
        'rls_auto_enable',
        'samaqu_consume_promo_quota',
        'samaqu_restore_promo_quota',
        'samaqu_effective_stock_map',
        'samaqu_save_stock_opname_lines',
        'wa_inbox_notify_realtime'
      )
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn.sig);
    execute format('grant execute on function %s to service_role', fn.sig);
    raise notice 'EXECUTE dicabut dari anon/authenticated/public: %', fn.sig;
  end loop;
end $$;

-- Cek hasil (jalankan terpisah; kolom anon_bisa dan auth_bisa harus false untuk keenam fungsi di atas):
--   select p.oid::regprocedure as fungsi,
--          has_function_privilege('anon', p.oid, 'execute')          as anon_bisa,
--          has_function_privilege('authenticated', p.oid, 'execute') as auth_bisa,
--          has_function_privilege('service_role', p.oid, 'execute')  as service_bisa
--   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--   where n.nspname = 'public'
--     and p.proname in ('rls_auto_enable','samaqu_consume_promo_quota','samaqu_restore_promo_quota',
--                       'samaqu_effective_stock_map','samaqu_save_stock_opname_lines','wa_inbox_notify_realtime',
--                       'samaqu_public_variant_stock');
