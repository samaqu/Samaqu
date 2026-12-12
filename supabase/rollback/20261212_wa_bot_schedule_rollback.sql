-- Rollback 20261212_wa_bot_schedule.sql: hapus kolom jadwal bot dari store_settings.
-- Setelah ini bot memakai jadwal lama (isWaOnline: 16.30-07.30, Minggu penuh) karena API jadwal gagal membaca.

alter table public.store_settings
  drop constraint if exists store_settings_wa_admin_hours_chk;

alter table public.store_settings
  drop column if exists wa_holiday_until,
  drop column if exists wa_holiday_from,
  drop column if exists wa_admin_end,
  drop column if exists wa_admin_start;
