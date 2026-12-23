-- Kembalikan penolakan edit PO website. Blok total website tidak pernah tercapai lagi setelah ini, jadi dibiarkan.
do $rollback$
declare
  v_def text;
  v_a text := $q$like 'CYO-%' then$q$;
begin
  select pg_get_functiondef(p.oid) into strict v_def
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'samaqu_edit_preorder_items';
  if (length(v_def) - length(replace(v_def, v_a, ''))) / length(v_a) <> 1 then
    raise exception 'samaqu_edit_preorder_items: teks tidak ditemukan tepat satu kali, tidak ada yang diubah';
  end if;
  execute replace(v_def, v_a, $q$like 'CYO-%' or (upper(coalesce(v_order.order_number, '')) like 'SMQ-%' and coalesce(trim(v_order.source), '') = '') or lower(coalesce(v_order.source, '')) = 'website' then$q$);
end
$rollback$;
