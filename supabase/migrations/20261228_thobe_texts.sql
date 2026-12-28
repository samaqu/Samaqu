-- Teks series Thobe, catatan kabak, dan keterangan cover yang bisa diedit di admin > Konten Website.
-- Kunci kosong = teks bawaan di src/lib/series-info.ts. RLS store_settings tidak berubah (tulis: admin).
-- Batalkan: supabase/rollback/20261228_thobe_texts_rollback.sql
alter table public.store_settings add column if not exists thobe_texts jsonb not null default '{}'::jsonb;
comment on column public.store_settings.thobe_texts is 'Teks series Thobe, catatan kabak, dan keterangan cover yang diedit di admin Konten Website. Kunci kosong = teks bawaan di src/lib/series-info.ts.';
