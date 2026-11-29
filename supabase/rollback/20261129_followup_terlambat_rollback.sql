-- PEMULIHAN pembersihan lead TERLAMBAT 29 Nov 2026 (tahap kedua)
-- Mengembalikan 339 lead ke nilai sebelumnya dari tabel cadangan leads_followup_backup_20261129b.
--
-- Pengaman: lead yang sudah diubah orang/sistem SETELAH pembersihan (updated_at lebih baru dari waktu
-- cadangan + 1 menit) TIDAK ditimpa. Cek dulu berapa baris yang akan dipulihkan:
--   select count(*) from leads l join leads_followup_backup_20261129b b on b.id = l.id
--   where l.updated_at <= b.cadangan_at + interval '1 minute';
--
-- Jalankan manual di Supabase SQL editor. Satu transaksi: gagal berarti tidak ada yang berubah.

BEGIN;

-- 1) Hapus log pembersihan HANYA untuk lead yang akan dipulihkan (harus SEBELUM update, karena update
--    mengubah updated_at yang dipakai sebagai syarat).
delete from lead_activities a
using leads_followup_backup_20261129b b, leads l
where a.lead_id = b.id
  and l.id = b.id
  and l.updated_at <= b.cadangan_at + interval '1 minute'
  and a.action = 'bulk_cleanup'
  and a.request_id = 'cleanup-20261129-terlambat';

-- 2) Pulihkan nilai lama.
update leads l
set followup_status = b.followup_status,
    next_followup_at = b.next_followup_at,
    outcome = b.outcome,
    lost_reason = b.lost_reason,
    note_followup = b.note_followup,
    updated_at = now()
from leads_followup_backup_20261129b b
where b.id = l.id
  and l.updated_at <= b.cadangan_at + interval '1 minute';

COMMIT;

-- Setelah yakin cadangan tidak diperlukan lagi:
--   drop table leads_followup_backup_20261129b;
