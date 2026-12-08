-- Stok khusus series (series_stock)
--
-- Latar: series turunan (Imron, Bayati, Karim, Imalah) menumpang stok induk (Jiharkah / Nahawand).
-- Kadang ada barang fisik yang HANYA boleh dijual satu series (mis. hasil tukar size Imron).
-- Kolom baru `product_variants.series_stock` menyimpan jumlah itu pada BARIS TURUNAN.
--
-- Aturan:
--   stok dijual series turunan = stok induk + series_stock
--   series lain di induk yang sama hanya melihat stok induk
--   penjualan memakai series_stock lebih dulu, sisanya dari induk
--   pembatalan/retur mengembalikan bagian series_stock ke series_stock (dicatat per ref)
--
-- Kolom BARU (bukan memakai `stock`) karena form Edit Produk menulis `stock = 0` untuk
-- setiap baris turunan setiap kali produk disimpan, jadi `stock` tidak aman dipakai.
--
-- Aman dijalankan ulang. Saat series_stock = 0 semua hasil SAMA dengan sebelumnya.
-- Cadangan fungsi lama: tabel `_backup_fn_20261208`. Rollback: supabase/rollback/20261208_series_stock_rollback.sql

-- ── 1. Kolom ──
alter table public.product_variants
  add column if not exists series_stock integer not null default 0;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'product_variants_series_stock_nonneg') then
    alter table public.product_variants
      add constraint product_variants_series_stock_nonneg check (series_stock >= 0);
  end if;
end $$;

comment on column public.product_variants.series_stock is
  'Stok khusus series (hanya bermakna di baris turunan: base_product_id terisi). Dijual bersama stok induk.';

-- ── 2. Cadangan fungsi lama + foto stok efektif sebelum perubahan ──
create table if not exists public._backup_fn_20261208 (
  name text primary key,
  def text not null,
  saved_at timestamptz not null default now()
);
alter table public._backup_fn_20261208 enable row level security;

insert into public._backup_fn_20261208 (name, def)
select p.proname, pg_get_functiondef(p.oid)
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('samaqu_decrement_stock', 'samaqu_restore_stock',
                    'samaqu_variant_effective_stock', 'samaqu_public_variant_stock')
on conflict (name) do nothing;

create table if not exists public._snap_effective_20261208 as
  select product_id, color, size, effective_stock
  from public.samaqu_effective_stock_map(null);
alter table public._snap_effective_20261208 enable row level security;

-- ── 3. Stok efektif: turunan = induk + series_stock ──
create or replace function public.samaqu_variant_effective_stock(
  p_product_id text,
  p_color text,
  p_size text
)
returns integer
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  v_track boolean;
  v_stock integer;
  v_base text;
  v_base_size text;
  v_series integer;
  v_min integer;
begin
  select track_stock, stock, base_product_id, base_size, series_stock
    into v_track, v_stock, v_base, v_base_size, v_series
  from public.product_variants
  where product_id = p_product_id
    and lower(coalesce(color, '')) = lower(coalesce(p_color, ''))
    and lower(coalesce(size, '')) = lower(coalesce(p_size, ''))
  limit 1;

  if not found then
    return null;
  end if;

  -- Stok sharing: varian turunan menumpang stok produk induk, ditambah stok khusus series-nya.
  if v_base is not null and v_base_size is not null then
    select stock into v_stock
    from public.product_variants
    where product_id = v_base
      and lower(coalesce(size, '')) = lower(coalesce(v_base_size, ''))
    limit 1;
    return coalesce(v_stock, 0) + coalesce(v_series, 0);
  end if;

  if coalesce(v_track, true) then
    return coalesce(v_stock, 0);
  end if;

  -- Varian tanpa stok sendiri: stok tampil = stok terkecil komponennya.
  select min(coalesce(pv.stock, 0)) into v_min
  from public.samaqu_component_plan(p_product_id, 1, p_color, p_size) c
  join public.product_variants pv
    on pv.product_id = c.component_product_id
   and lower(coalesce(pv.color, '')) = lower(coalesce(c.component_color, ''))
   and lower(coalesce(pv.size, '')) = lower(coalesce(c.component_size, ''));

  return coalesce(v_min, 0);
end;
$function$;

create or replace function public.samaqu_public_variant_stock(
  p_product_id text,
  p_color text,
  p_size text
)
returns integer
language sql
stable
security definer
set search_path to 'public'
as $function$
  with target as (
    select v.track_stock, v.stock, v.series_stock, v.base_product_id, v.base_size
    from public.product_variants v
    where v.product_id = p_product_id
      and lower(coalesce(v.color, '')) = lower(coalesce(p_color, ''))
      and lower(coalesce(v.size, '')) = lower(coalesce(p_size, ''))
    limit 1
  ),
  -- Varian turunan (stok sharing) memakai stok induknya.
  base as (
    select pv.stock
    from target t
    join public.product_variants pv
      on pv.product_id = t.base_product_id
     and lower(coalesce(pv.size, '')) = lower(coalesce(t.base_size, ''))
    where t.base_product_id is not null and t.base_size is not null
    limit 1
  ),
  -- Varian tanpa stok sendiri: stok terkecil komponennya.
  comp as (
    select min(coalesce(pv.stock, 0)) as min_stock
    from target t
    join public.product_components c
      on c.product_id = p_product_id
     and c.is_active
     and (c.product_color is null or lower(c.product_color) = lower(coalesce(p_color, '')))
     and (c.product_size is null or lower(c.product_size) = lower(coalesce(p_size, '')))
    join public.product_variants pv
      on pv.product_id = c.component_product_id
     and lower(coalesce(pv.color, '')) = lower(coalesce(c.component_color, ''))
     and lower(coalesce(pv.size, '')) = lower(coalesce(c.component_size, ''))
    where coalesce(t.track_stock, true) = false
  )
  select case
    when not exists (select 1 from target) then null
    when (select base_product_id from target) is not null then
      coalesce((select stock from base), 0) + coalesce((select series_stock from target), 0)
    when coalesce((select track_stock from target), true) then
      coalesce((select stock from target), 0)
    else
      coalesce((select min_stock from comp), 0)
  end;
$function$;

-- ── 4. Potong dan kembalikan stok: tambalan di atas fungsi AKTIF (dibaca dari cadangan) ──
-- Setiap penggantian wajib kena TEPAT satu kali; kalau tidak, seluruh migrasi dibatalkan.
create or replace function pg_temp.rep1(src text, a text, b text)
returns text
language plpgsql
as $f$
declare n integer;
begin
  n := (length(src) - length(replace(src, a, ''))) / greatest(length(a), 1);
  if n <> 1 then
    raise exception 'Tambalan gagal: potongan teks cocok % kali (harus 1): %', n, left(a, 80);
  end if;
  return replace(src, a, b);
end
$f$;

do $mig$
declare
  v text;
begin
  -- samaqu_decrement_stock
  select def into v from public._backup_fn_20261208 where name = 'samaqu_decrement_stock';
  if v is null then raise exception 'cadangan samaqu_decrement_stock tidak ada'; end if;

  v := pg_temp.rep1(v,
$a$  v_missing jsonb := '[]'::jsonb;
begin
  if p_qty is null or p_qty < 1 then
    return false;
  end if;
$a$,
$b$  v_missing jsonb := '[]'::jsonb;
  v_orig_product text := p_product_id;
  v_orig_color text := p_color;
  v_orig_size text := p_size;
  v_series integer := 0;
  v_from_series integer := 0;
begin
  if p_qty is null or p_qty < 1 then
    return false;
  end if;
$b$);

  v := pg_temp.rep1(v,
$a$      if v_color_ci is not null then p_color := v_color_ci; end if;
    end if;
  end if;
$a$,
$b$      if v_color_ci is not null then p_color := v_color_ci; end if;
    end if;
  end if;

  -- Stok khusus series: dipakai lebih dulu oleh series pemiliknya.
  if v_base_product_id is not null and v_base_size is not null then
    select coalesce(series_stock, 0) into v_series
    from public.product_variants
    where product_id = v_orig_product
      and lower(coalesce(color, '')) = lower(coalesce(v_orig_color, ''))
      and lower(coalesce(size, '')) = lower(coalesce(v_orig_size, ''))
    for update;
    v_series := coalesce(v_series, 0);
    v_from_series := least(v_series, p_qty);
  end if;
$b$);

  v := pg_temp.rep1(v,
$a$  if v_stock < p_qty then
    return false;
  end if;

  update public.product_variants
  set stock = v_stock - p_qty
  where product_id = p_product_id
    and lower(coalesce(color, '')) = lower(coalesce(p_color, ''))
    and lower(coalesce(size, '')) = v_size_ci;
$a$,
$b$  if v_stock + v_from_series < p_qty then
    return false;
  end if;

  if v_from_series > 0 then
    update public.product_variants
    set series_stock = series_stock - v_from_series
    where product_id = v_orig_product
      and lower(coalesce(color, '')) = lower(coalesce(v_orig_color, ''))
      and lower(coalesce(size, '')) = lower(coalesce(v_orig_size, ''));

    -- Dicatat per ref supaya pembatalan tahu berapa yang harus balik ke stok khusus.
    if p_ref_type is not null and p_ref_id is not null then
      insert into public.stock_movements (
        product_id, color, size, qty, direction, source, ref_type, ref_id,
        before_stock, after_stock, notes
      ) values (
        v_orig_product, v_orig_color, v_orig_size, v_from_series, 'out', 'series_stock', p_ref_type, p_ref_id,
        v_series, v_series - v_from_series,
        'Stok khusus series terpakai (penjualan)'
      );
    end if;
  end if;

  if p_qty - v_from_series > 0 then
    update public.product_variants
    set stock = v_stock - (p_qty - v_from_series)
    where product_id = p_product_id
      and lower(coalesce(color, '')) = lower(coalesce(p_color, ''))
      and lower(coalesce(size, '')) = v_size_ci;
  end if;
$b$);

  execute v;

  -- samaqu_restore_stock
  select def into v from public._backup_fn_20261208 where name = 'samaqu_restore_stock';
  if v is null then raise exception 'cadangan samaqu_restore_stock tidak ada'; end if;

  v := pg_temp.rep1(v,
$a$  v_comp_stock integer;
begin
  if p_qty is null or p_qty < 1 then
    return;
  end if;
$a$,
$b$  v_comp_stock integer;
  v_orig_product text := p_product_id;
  v_orig_color text := p_color;
  v_orig_size text := p_size;
  v_s_out integer;
  v_s_in integer;
  v_s_back integer := 0;
  v_parent_qty integer;
begin
  if p_qty is null or p_qty < 1 then
    return;
  end if;
$b$);

  v := pg_temp.rep1(v,
$a$  update public.product_variants
  set stock = stock + p_qty
  where product_id = p_product_id
    and lower(coalesce(color, '')) = lower(coalesce(p_color, ''))
    and lower(coalesce(size, '')) = v_size_ci;

  get diagnostics v_rows = row_count;
$a$,
$b$  -- Stok khusus series: bagian yang dulu dipotong dari series_stock (tercatat per ref) kembali ke sana.
  if v_base_product_id is not null and v_base_size is not null
     and p_ref_type is not null and p_ref_id is not null then
    select
      coalesce(sum(case when direction = 'out' then qty else 0 end), 0),
      coalesce(sum(case when direction = 'in'  then qty else 0 end), 0)
    into v_s_out, v_s_in
    from public.stock_movements
    where product_id = v_orig_product
      and lower(coalesce(color, '')) = lower(coalesce(v_orig_color, ''))
      and lower(coalesce(size, '')) = lower(coalesce(v_orig_size, ''))
      and source = 'series_stock'
      and ref_type = p_ref_type
      and ref_id = p_ref_id;

    v_s_back := least(p_qty, greatest(0, v_s_out - v_s_in));
    if v_s_back > 0 then
      update public.product_variants
      set series_stock = series_stock + v_s_back
      where product_id = v_orig_product
        and lower(coalesce(color, '')) = lower(coalesce(v_orig_color, ''))
        and lower(coalesce(size, '')) = lower(coalesce(v_orig_size, ''));

      insert into public.stock_movements (
        product_id, color, size, qty, direction, source, ref_type, ref_id, notes
      ) values (
        v_orig_product, v_orig_color, v_orig_size, v_s_back, 'in', 'series_stock', p_ref_type, p_ref_id,
        'Stok khusus series dikembalikan (pembatalan/retur)'
      );
    end if;
  end if;

  v_parent_qty := p_qty - v_s_back;
  v_rows := 1;
  if v_parent_qty > 0 then
    update public.product_variants
    set stock = stock + v_parent_qty
    where product_id = p_product_id
      and lower(coalesce(color, '')) = lower(coalesce(p_color, ''))
      and lower(coalesce(size, '')) = v_size_ci;

    get diagnostics v_rows = row_count;
  end if;
$b$);

  execute v;
end
$mig$;

-- ── 5. Atur stok khusus manual (alasan wajib, tercatat di riwayat stok) ──
create or replace function public.samaqu_adjust_series_stock(
  p_product_id text,
  p_color text,
  p_size text,
  p_delta integer,
  p_reason text,
  p_actor text default null
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_before integer;
  v_after integer;
  v_base text;
begin
  if p_delta is null or p_delta = 0 then
    raise exception 'Perubahan stok khusus tidak boleh 0';
  end if;
  if p_reason is null or btrim(p_reason) = '' then
    raise exception 'Alasan wajib diisi';
  end if;

  select coalesce(series_stock, 0), base_product_id
    into v_before, v_base
  from public.product_variants
  where product_id = p_product_id
    and lower(coalesce(color, '')) = lower(coalesce(p_color, ''))
    and lower(coalesce(size, '')) = lower(coalesce(p_size, ''))
  for update;

  if not found then
    raise exception 'Varian tidak ditemukan';
  end if;
  if v_base is null then
    raise exception 'Stok khusus hanya untuk series turunan (yang ikut stok induk)';
  end if;

  v_after := v_before + p_delta;
  if v_after < 0 then
    raise exception 'Stok khusus tidak boleh negatif (sekarang %, perubahan %)', v_before, p_delta;
  end if;

  update public.product_variants
  set series_stock = v_after
  where product_id = p_product_id
    and lower(coalesce(color, '')) = lower(coalesce(p_color, ''))
    and lower(coalesce(size, '')) = lower(coalesce(p_size, ''));

  insert into public.stock_movements (
    product_id, color, size, qty, direction, source, ref_type,
    before_stock, after_stock, notes, actor_name
  ) values (
    p_product_id, p_color, p_size, abs(p_delta),
    case when p_delta > 0 then 'in' else 'out' end,
    'series_manual', 'koreksi_series',
    v_before, v_after, left(btrim(p_reason), 300), p_actor
  );

  return jsonb_build_object('before', v_before, 'after', v_after);
end;
$function$;

revoke all on function public.samaqu_adjust_series_stock(text, text, text, integer, text, text)
  from public, anon, authenticated;
grant execute on function public.samaqu_adjust_series_stock(text, text, text, integer, text, text)
  to service_role;

notify pgrst, 'reload schema';
