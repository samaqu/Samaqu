-- Rollback 20261223_smq_manual_edit.sql: semua `SMQ-` dianggap website lagi.
do $migrasi$
declare
  v_lama text := $q$(upper(coalesce(v_order.order_number, '')) like 'SMQ-%' and coalesce(trim(v_order.source), '') = '')$q$;
  v_baru text := $q$upper(coalesce(v_order.order_number, '')) like 'SMQ-%'$q$;
  v_nama text;
  v_def text;
begin
  foreach v_nama in array array['samaqu_edit_preorder_items', 'samaqu_edit_order_items'] loop
    select pg_get_functiondef(p.oid) into strict v_def
      from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = v_nama;
    if (length(v_def) - length(replace(v_def, v_lama, ''))) / length(v_lama) <> 1 then
      raise exception '%: cek awalan SMQ- tidak ditemukan tepat satu kali, tidak ada yang diubah', v_nama;
    end if;
    execute replace(v_def, v_lama, v_baru);
  end loop;
end
$migrasi$;
