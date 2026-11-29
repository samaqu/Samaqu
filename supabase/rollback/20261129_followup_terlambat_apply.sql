-- PEMBERSIHAN lead TERLAMBAT 29 Nov 2026, tahap kedua (SUDAH DIJALANKAN di produksi; file ini hanya dokumentasi).
-- Pemulihan: 20261129_followup_terlambat_rollback.sql (memakai tabel cadangan leads_followup_backup_20261129b).
--
-- Tujuan: lead yang jadwal follow-up-nya sudah lewat dan tidak ada aktivitas lebih dari 7 hari mengganggu antrean
-- Follow-up. Dry-run ditunjukkan dan disetujui Surya (batas 7 hari). Jumlah: 339 lead (Agent 186, Lea 146, kosong 7).
--
-- Kelompok:
--   B_sudah_beli (2)  : nomor yang sama sudah membeli setelah tanggal lead -> followup_status 'selesai', outcome 'buy'
--   C_basi (337)      : belum closing -> followup_status 'lost', alasan 'Waktu pembelian belum tepat'
--   Tidak disentuh    : 111 lead terlambat dengan aktivitas <= 7 hari (tetap tugas aktif), serta yang jadwalnya hari
--                       ini atau mendatang.
-- "Terlambat" = followup_status 'dijadwalkan', belum closing, tidak do_not_contact, outcome belum final, dan
-- next_followup_at sebelum awal hari ini (WIB). "Aktivitas terakhir" = yang paling baru dari chat WA terakhir
-- (wa_inbox, nomor dinormalisasi), last_contact_at, dan tanggal lead.
-- Setiap lead yang diubah: nilai lama masuk tabel cadangan, catatan (note_followup) ditambah penjelasan, dan satu baris
-- log di lead_activities (action 'bulk_cleanup', request_id 'cleanup-20261129-terlambat', unik per lead).
-- Teks ASCII saja.

BEGIN;

create or replace function pg_temp.nk(t text) returns text language sql immutable as $$
 select case when t is null or btrim(t)='' then '' when regexp_replace(lower(btrim(t)),'^@','') ~ '[a-z]' then regexp_replace(lower(btrim(t)),'^@+','')
  else (select case when n like '628%' then substr(n,3) else n end from (select regexp_replace(regexp_replace(t,'\D','','g'),'^0+','') n) q) end $$;

create temp table tgt on commit drop as
with chat as (select pg_temp.nk(sender) k, max(created_at) last_at from wa_inbox where is_group=false group by 1),
ord as (select pg_temp.nk(customer_whatsapp) k, min(created_at) pertama from orders where status in ('diproses','dikirim','selesai') group by 1),
base as (select l.id, l.tanggal, pg_temp.nk(l.kontak) k,
  greatest(coalesce(l.last_contact_at,'epoch'::timestamptz), coalesce(c.last_at,'epoch'::timestamptz), l.tanggal::timestamptz) aktivitas
  from leads l left join chat c on c.k=pg_temp.nk(l.kontak)
  where l.status='belum_closing' and l.followup_status='dijadwalkan' and l.do_not_contact=false and coalesce(l.outcome,'') not in ('buy','not_interested','stop')
    and l.next_followup_at < date_trunc('day', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta')
select b.id, case when o.k is not null and o.pertama >= b.tanggal::timestamptz then 'B_sudah_beli' else 'C_basi' end kelompok
from base b left join ord o on o.k=b.k where now()-b.aktivitas > interval '7 days';

create table public.leads_followup_backup_20261129b as
select l.id, t.kelompok, l.status, l.followup_status, l.next_followup_at, l.outcome, l.lost_reason, l.note_followup, l.updated_at, now() as cadangan_at
from leads l join tgt t on t.id=l.id;
alter table public.leads_followup_backup_20261129b enable row level security;

update leads l set followup_status='selesai', outcome='buy', next_followup_at=null, updated_at=now(),
  note_followup = case when coalesce(btrim(l.note_followup),'')='' then 'Selesai otomatis: nomor ini sudah membeli (pembersihan terlambat 29 Nov 2026)' else l.note_followup || ' | Selesai otomatis: nomor ini sudah membeli (pembersihan terlambat 29 Nov 2026)' end
from tgt t where t.id=l.id and t.kelompok='B_sudah_beli';

update leads l set followup_status='lost', lost_reason='Waktu pembelian belum tepat', updated_at=now(),
  note_followup = case when coalesce(btrim(l.note_followup),'')='' then 'Basi - terlambat dan tanpa aktivitas lebih dari 7 hari (dibersihkan 29 Nov 2026)' else l.note_followup || ' | Basi - terlambat dan tanpa aktivitas lebih dari 7 hari (dibersihkan 29 Nov 2026)' end
from tgt t where t.id=l.id and t.kelompok='C_basi';

insert into lead_activities (lead_id, actor, action, outcome, note, prev_schedule, next_schedule, source, request_id)
select b.id, 'system', 'bulk_cleanup', case when b.kelompok='B_sudah_beli' then 'buy' else null end,
  case b.kelompok when 'B_sudah_beli' then 'Selesai otomatis: nomor ini sudah membeli' else 'Basi - terlambat dan tanpa aktivitas lebih dari 7 hari' end
    || ' (pembersihan terlambat 29 Nov 2026; status lama: ' || b.followup_status || ')',
  b.next_followup_at, null, 'cleanup', 'cleanup-20261129-terlambat'
from leads_followup_backup_20261129b b;

COMMIT;
