-- Rollback 20261208_series_stock.sql
--
-- Mengembalikan 4 fungsi stok ke versi sebelum migrasi (dari tabel cadangan) dan menghapus fungsi atur manual.
-- Kolom `series_stock` dan tabel `_backup_fn_20261208` / `_snap_effective_20261208` SENGAJA tidak dihapus:
--   - kolom berisi data stok khusus (kalau sudah ada isinya, jangan dibuang diam-diam);
--   - tabel cadangan masih berguna sebagai bukti. Hapus manual kalau sudah yakin:
--       drop table public._backup_fn_20261208, public._snap_effective_20261208;
--       alter table public.product_variants drop column series_stock;
--
-- PERHATIAN: sesudah rollback, angka series_stock > 0 TIDAK lagi ikut terhitung di stok yang dijual.
-- Cek dulu:  select product_id, color, size, series_stock from public.product_variants where series_stock > 0;

do $r$
declare
  r record;
  n integer := 0;
begin
  if not exists (select 1 from public._backup_fn_20261208) then
    raise exception 'Cadangan fungsi tidak ada, rollback dibatalkan';
  end if;
  for r in select name, def from public._backup_fn_20261208 loop
    execute r.def;
    n := n + 1;
  end loop;
  raise notice 'Fungsi dikembalikan: %', n;
end
$r$;

drop function if exists public.samaqu_adjust_series_stock(text, text, text, integer, text, text);

notify pgrst, 'reload schema';
