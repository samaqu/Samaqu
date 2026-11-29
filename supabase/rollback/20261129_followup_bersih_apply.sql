-- PEMBERSIHAN antrean follow-up 29 Nov 2026 (SUDAH DIJALANKAN di produksi; file ini hanya dokumentasi).
-- Pemulihan: 20261129_followup_bersih_rollback.sql (memakai tabel cadangan leads_followup_backup_20261129).
--
-- Tujuan: antrean Follow-up Center berisi 1.800+ tugas, mayoritas tidak pernah dikerjakan. Sebelum dijalankan
-- sudah ditunjukkan dry-run dan disetujui Surya (batas umur 30 hari).
--
-- Kelompok (sama dengan dry-run):
--   A_closing     (213): lead sudah closing tetapi masih jadi tugas   -> followup_status 'selesai', outcome 'buy'
--   A2_batal      (3)  : lead berstatus batal                          -> followup_status 'lost', alasan 'Alasan lainnya'
--   B_sudah_beli  (13) : belum closing, nomor yang sama sudah membeli setelah tanggal lead -> 'selesai', outcome 'buy'
--   C_basi        (1102): belum closing, aktivitas terakhir > 30 hari (chat WA terakhir, kontak terakhir, atau
--                         tanggal lead; semuanya tanpa chat WA, dibuat 1-30 Okt) -> 'lost', alasan 'Waktu pembelian belum tepat'
--   Tidak disentuh (490): belum closing dengan aktivitas <= 30 hari tetap menjadi tugas aktif.
-- Setiap lead yang diubah: nilai lama masuk tabel cadangan, catatan (note_followup) ditambah penjelasan, dan satu
-- baris log di lead_activities (action 'bulk_cleanup', request_id 'cleanup-20261129' sehingga tidak bisa jalan dua kali).
-- Teks ASCII saja (tanpa karakter khusus).

BEGIN;

create or replace function pg_temp.nk(t text) returns text language sql immutable as $$
 select case when t is null or btrim(t)='' then '' when regexp_replace(lower(btrim(t)),'^@','') ~ '[a-z]' then regexp_replace(lower(btrim(t)),'^@+','')
  else (select case when n like '628%' then substr(n,3) else n end from (select regexp_replace(regexp_replace(t,'\D','','g'),'^0+','') n) q) end $$;

create temp table tgt on commit drop as
with chat as (select pg_temp.nk(sender) k, max(created_at) last_at from wa_inbox where is_group=false group by 1),
ord as (select pg_temp.nk(customer_whatsapp) k, min(created_at) pertama from orders where status in ('diproses','dikirim','selesai') group by 1),
base as (select l.id, l.status, l.tanggal, pg_temp.nk(l.kontak) k,
  greatest(coalesce(l.last_contact_at,'epoch'::timestamptz), coalesce(c.last_at,'epoch'::timestamptz), l.tanggal::timestamptz) aktivitas
  from leads l left join chat c on c.k=pg_temp.nk(l.kontak)
  where l.followup_status in ('baru','dijadwalkan') and l.do_not_contact=false and coalesce(l.outcome,'') not in ('buy','not_interested','stop'))
select b.id,
  case when b.status='closing' then 'A_closing'
       when b.status='batal' then 'A2_batal'
       when o.k is not null and o.pertama >= b.tanggal::timestamptz then 'B_sudah_beli'
       else 'C_basi' end kelompok
from base b left join ord o on o.k=b.k
where b.status in ('closing','batal') or (b.status='belum_closing' and now()-b.aktivitas > interval '30 days');

create table public.leads_followup_backup_20261129 as
select l.id, t.kelompok, l.status, l.followup_status, l.next_followup_at, l.outcome, l.lost_reason, l.note_followup, l.updated_at, now() as cadangan_at
from leads l join tgt t on t.id=l.id;
alter table public.leads_followup_backup_20261129 enable row level security;

update leads l set followup_status='selesai', outcome='buy', updated_at=now(),
  note_followup = case when coalesce(btrim(l.note_followup),'')='' then 'Selesai otomatis: lead sudah closing (pembersihan antrean 29 Nov 2026)' else l.note_followup || ' | Selesai otomatis: lead sudah closing (pembersihan antrean 29 Nov 2026)' end
from tgt t where t.id=l.id and t.kelompok='A_closing';

update leads l set followup_status='lost', lost_reason='Alasan lainnya', updated_at=now(),
  note_followup = case when coalesce(btrim(l.note_followup),'')='' then 'Order batal: ditutup otomatis (pembersihan antrean 29 Nov 2026)' else l.note_followup || ' | Order batal: ditutup otomatis (pembersihan antrean 29 Nov 2026)' end
from tgt t where t.id=l.id and t.kelompok='A2_batal';

update leads l set followup_status='selesai', outcome='buy', updated_at=now(),
  note_followup = case when coalesce(btrim(l.note_followup),'')='' then 'Selesai otomatis: nomor ini sudah membeli (pembersihan antrean 29 Nov 2026)' else l.note_followup || ' | Selesai otomatis: nomor ini sudah membeli (pembersihan antrean 29 Nov 2026)' end
from tgt t where t.id=l.id and t.kelompok='B_sudah_beli';

update leads l set followup_status='lost', lost_reason='Waktu pembelian belum tepat', updated_at=now(),
  note_followup = case when coalesce(btrim(l.note_followup),'')='' then 'Basi - dibersihkan 29 Nov 2026 (tanpa aktivitas lebih dari 30 hari)' else l.note_followup || ' | Basi - dibersihkan 29 Nov 2026 (tanpa aktivitas lebih dari 30 hari)' end
from tgt t where t.id=l.id and t.kelompok='C_basi';

insert into lead_activities (lead_id, actor, action, outcome, note, prev_schedule, next_schedule, source, request_id)
select b.id, 'system', 'bulk_cleanup',
  case when b.kelompok in ('A_closing','B_sudah_beli') then 'buy' else null end,
  case b.kelompok when 'A_closing' then 'Selesai otomatis: lead sudah closing' when 'A2_batal' then 'Order batal: ditutup otomatis'
                  when 'B_sudah_beli' then 'Selesai otomatis: nomor ini sudah membeli' else 'Basi - tanpa aktivitas lebih dari 30 hari' end
    || ' (pembersihan antrean 29 Nov 2026; status lama: ' || b.followup_status || ')',
  b.next_followup_at, null, 'cleanup', 'cleanup-20261129'
from leads_followup_backup_20261129 b;

COMMIT;
