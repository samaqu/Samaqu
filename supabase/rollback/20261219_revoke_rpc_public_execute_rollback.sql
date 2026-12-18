-- Mengembalikan hak EXECUTE bawaan (anon, authenticated) untuk enam fungsi yang dicabut di
-- migrations/20261219_revoke_rpc_public_execute.sql. Pakai hanya kalau ada pemanggil dari browser yang terputus.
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
        'rls_auto_enable', 'samaqu_consume_promo_quota', 'samaqu_restore_promo_quota',
        'samaqu_effective_stock_map', 'samaqu_save_stock_opname_lines', 'wa_inbox_notify_realtime'
      )
  loop
    execute format('grant execute on function %s to anon, authenticated', fn.sig);
  end loop;
end $$;
