-- Buang cache katalog/pengaturan toko di Vercel begitu datanya berubah, dari mana pun perubahannya (panel admin,
-- ops, skrip, SQL). Tidak mengubah data maupun RLS. Butuh 20261228_open_order_reminders.sql (pg_net + token Vault).
-- Stok (`product_variants`) sengaja tidak dipantau: stok tidak pernah di-cache.
-- Batalkan: supabase/rollback/20261228_segarkan_toko_rollback.sql

create or replace function public.samaqu_segarkan_toko()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  perform net.http_post(
    url := 'https://www.samaqu.id/api/cron/segarkan-toko',
    body := jsonb_build_object('tabel', tg_table_name),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization',
      'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'open_order_notify_token')
    )
  );
  return null;
exception when others then
  -- Gagal menyegarkan cache tidak boleh menggagalkan penyimpanan admin.
  raise warning 'samaqu_segarkan_toko: %', sqlerrm;
  return null;
end;
$$;
revoke all on function public.samaqu_segarkan_toko() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['products', 'product_images', 'jenis_kain', 'store_settings'] loop
    execute format('drop trigger if exists trg_segarkan_toko on public.%I', t);
    execute format(
      'create trigger trg_segarkan_toko after insert or update or delete on public.%I
       for each statement execute function public.samaqu_segarkan_toko()', t);
  end loop;
end;
$$;
