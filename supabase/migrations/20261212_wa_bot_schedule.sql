-- Jadwal bot WhatsApp: jam kerja admin (bot diam) + mode libur (bot aktif 24 jam sampai waktu tertentu).
--
-- Dibaca/ditulis lewat api/admin/wa-bot-schedule (kartu "Bot WhatsApp" di Beranda panel admin); bot (wa-agent) membaca
-- keputusannya lewat API yang sama. Jadwal hanya berlaku DI ATAS mode bot (wa_bot_control di Academy) dan handover admin.
--
-- Aditif: hanya menambah kolom di baris tunggal store_settings (id = 1) dengan nilai bawaan, tidak mengubah data lama.
-- Rollback: supabase/rollback/20261212_wa_bot_schedule_rollback.sql

alter table public.store_settings
  add column if not exists wa_admin_start text not null default '08:00',
  add column if not exists wa_admin_end text not null default '16:30',
  add column if not exists wa_holiday_from timestamptz,
  add column if not exists wa_holiday_until timestamptz;

alter table public.store_settings
  drop constraint if exists store_settings_wa_admin_hours_chk;
alter table public.store_settings
  add constraint store_settings_wa_admin_hours_chk
  check (
    wa_admin_start ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    and wa_admin_end ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    and wa_admin_start < wa_admin_end
  );
