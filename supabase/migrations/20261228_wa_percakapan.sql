-- Ringkasan daftar chat Inbox WhatsApp: satu baris per nomor dari N pesan terbaru.
-- Dulu fungsi `wa-admin` (Academy) menarik 600 pesan lengkap (±72 KB terkirim) tiap daftar dimuat ulang, lalu
-- meringkasnya sendiri. Sekarang database yang meringkas. Hanya membaca; tidak mengubah tabel maupun RLS.
-- Batalkan: supabase/rollback/20261228_wa_percakapan_rollback.sql

create or replace function public.samaqu_wa_percakapan(p_limit integer default 600)
returns table (
  sender text, name text, message text, created_at timestamptz, status text,
  total bigint, pending bigint, processing bigint, sent bigint, skipped bigint,
  reply_at timestamptz, reply_text text, admin_at timestamptz, admin_text text
)
language sql
stable
set search_path to ''
as $$
  with pesan as (
    select w.* from public.wa_inbox w order by w.created_at desc limit p_limit
  ),
  per_nomor as (
    select
      p.sender,
      (array_agg(p.sender_name order by p.created_at desc) filter (where p.sender_name <> ''))[1] as name,
      (array_agg(p.message order by p.created_at desc))[1] as message,
      max(p.created_at) as created_at,
      (array_agg(p.status order by p.created_at desc))[1] as status,
      count(*) as total,
      count(*) filter (where p.status = 'pending') as pending,
      count(*) filter (where p.status = 'processing') as processing,
      count(*) filter (where p.status = 'sent') as sent,
      count(*) filter (where p.status = 'skipped') as skipped
    from pesan p
    where p.sender <> ''
    group by p.sender
  ),
  balasan as (
    select distinct on (p.sender) p.sender, p.replied_at, coalesce(nullif(p.reply_text, ''), 'Foto') as teks
    from pesan p
    where p.replied_at is not null and (p.reply_text <> '' or p.reply_media_url <> '')
    order by p.sender, p.replied_at desc, p.created_at desc
  ),
  admin as (
    select distinct on (a.sender) a.sender, a.sent_at,
      coalesce(nullif(a.message, ''), case when a.media_url <> '' then 'Foto' else '' end) as teks
    from (select * from public.wa_admin_replies r order by r.sent_at desc limit p_limit) a
    order by a.sender, a.sent_at desc
  )
  select n.sender, n.name, n.message, n.created_at, n.status,
    n.total, n.pending, n.processing, n.sent, n.skipped,
    b.replied_at, b.teks, a.sent_at, a.teks
  from per_nomor n
  left join balasan b on b.sender = n.sender
  left join admin a on a.sender = n.sender;
$$;

revoke all on function public.samaqu_wa_percakapan(integer) from public, anon, authenticated;
grant execute on function public.samaqu_wa_percakapan(integer) to service_role;
