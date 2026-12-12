import type { getSupabaseAdmin } from "@/lib/supabase-admin";
import { normalizeSchedule, type BotScheduleSettings } from "@/lib/wa-bot-schedule";

/**
 * Baca/tulis jadwal bot di baris tunggal `store_settings` (id = 1), kolom `wa_admin_start`, `wa_admin_end`,
 * `wa_holiday_from`, `wa_holiday_until` (migrasi 20261212_wa_bot_schedule.sql). Khusus server (memakai klien admin).
 */

type Admin = ReturnType<typeof getSupabaseAdmin>;

const COLUMNS = "wa_admin_start, wa_admin_end, wa_holiday_from, wa_holiday_until";

/** Jadwal tersimpan. `null` = GAGAL dibaca (migrasi belum jalan, galat database); pemanggil memakai perilaku lama. */
export async function loadBotSchedule(admin: Admin): Promise<BotScheduleSettings | null> {
  const { data, error } = await admin.from("store_settings").select(COLUMNS).eq("id", 1).maybeSingle();
  if (error || !data) return null;
  return normalizeSchedule({
    adminStart: data.wa_admin_start,
    adminEnd: data.wa_admin_end,
    holidayFrom: data.wa_holiday_from,
    holidayUntil: data.wa_holiday_until,
  });
}

/** Simpan sebagian kolom jadwal. Mengembalikan pesan galat, atau null kalau berhasil. */
export async function saveBotSchedule(
  admin: Admin,
  patch: Partial<Pick<BotScheduleSettings, "adminStart" | "adminEnd" | "holidayFrom" | "holidayUntil">>,
): Promise<string | null> {
  const row: Record<string, string | null> = { updated_at: new Date().toISOString() };
  if (patch.adminStart !== undefined) row.wa_admin_start = patch.adminStart;
  if (patch.adminEnd !== undefined) row.wa_admin_end = patch.adminEnd;
  if (patch.holidayFrom !== undefined) row.wa_holiday_from = patch.holidayFrom;
  if (patch.holidayUntil !== undefined) row.wa_holiday_until = patch.holidayUntil;
  const { error } = await admin.from("store_settings").update(row).eq("id", 1);
  return error ? error.message : null;
}
