-- products.hpp hanya untuk server (service_role). Kolom baru di `products` perlu:
--   grant select (nama_kolom) on public.products to anon, authenticated;
-- Batalkan: grant select on public.products to anon, authenticated;
do $$
declare cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into cols
    from information_schema.columns
    where table_schema = 'public' and table_name = 'products' and column_name <> 'hpp';
  revoke select on public.products from anon, authenticated;
  execute format('grant select (%s) on public.products to anon, authenticated', cols);
end $$;
