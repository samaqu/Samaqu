import { NextRequest, NextResponse } from "next/server";
import { isOpsAdmin, opsActorEmail, unauthorized } from "@/lib/ops-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { loadBotSchedule, saveBotSchedule } from "@/lib/wa-bot-schedule-store";
import {
  adminMessageWindows,
  botScheduleStatus,
  formatWhen,
  isBotActive,
  isHolidayActive,
  MAX_HOLIDAY_DAYS,
  validateAdminHours,
  type BotScheduleSettings,
} from "@/lib/wa-bot-schedule";

export const dynamic = "force-dynamic";

/**
 * Jadwal bot WhatsApp: jam kerja admin (bot diam) + mode libur (bot aktif 24 jam sampai waktu tertentu).
 *
 * GET  -> { settings, status, bot_active, admin_windows }. Dipakai kartu "Bot WhatsApp" di Beranda panel admin DAN bot
 *         (wa-agent): `bot_active` = boleh membalas sekarang, `admin_windows` = rentang pesan jam admin yang dilewati.
 *         Gagal membaca pengaturan = 503 (bot lalu memakai jadwal lama, jadi tidak ada yang rusak).
 * POST -> { adminStart, adminEnd } (jam admin) dan/atau { holidayUntil: ISO | null } (nyalakan/ubah/matikan mode libur).
 *
 * Jadwal hanya berlaku di atas mode bot (`/api/admin/wa-bot-mode`); "Mati total" tetap mengalahkan jadwal.
 */

const bad = (message: string, status = 400) => NextResponse.json({ error: message }, { status });

function view(settings: BotScheduleSettings, nowMs: number) {
  return {
    settings,
    holiday_active: isHolidayActive(settings, nowMs),
    status: botScheduleStatus(nowMs, settings),
    bot_active: isBotActive(nowMs, settings),
    admin_windows: adminMessageWindows(nowMs, settings, 3),
  };
}

export async function GET(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();
  const settings = await loadBotSchedule(getSupabaseAdmin());
  if (!settings) return bad("Pengaturan jadwal bot belum bisa dibaca.", 503);
  return NextResponse.json(view(settings, Date.now()), { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return bad("Permintaan tidak valid.");

  const admin = getSupabaseAdmin();
  const current = await loadBotSchedule(admin);
  if (!current) return bad("Pengaturan jadwal bot belum bisa dibaca.", 503);
  const nowMs = Date.now();

  const patch: Partial<BotScheduleSettings> = {};
  const notes: string[] = [];

  if ("adminStart" in body || "adminEnd" in body) {
    const start = String(body.adminStart ?? "").trim();
    const end = String(body.adminEnd ?? "").trim();
    const problem = validateAdminHours(start, end);
    if (problem) return bad(problem);
    patch.adminStart = start;
    patch.adminEnd = end;
    notes.push(`jam admin ${start}-${end}`);
  }

  if ("holidayUntil" in body) {
    if (body.holidayUntil === null || body.holidayUntil === "") {
      patch.holidayFrom = null;
      patch.holidayUntil = null;
      notes.push("mode libur dimatikan");
    } else {
      const until = Date.parse(String(body.holidayUntil));
      if (!Number.isFinite(until)) return bad("Waktu mode libur tidak valid.");
      if (until <= nowMs + 60_000) return bad("Waktu mode libur harus di masa depan.");
      if (until > nowMs + MAX_HOLIDAY_DAYS * 24 * 3600_000) return bad(`Mode libur maksimal ${MAX_HOLIDAY_DAYS} hari dari sekarang.`);
      // Kalau sudah menyala, `holidayFrom` dipertahankan (hanya memperpanjang/memperpendek); kalau baru, mulai sekarang.
      patch.holidayFrom = isHolidayActive(current, nowMs) && current.holidayFrom ? current.holidayFrom : new Date(nowMs).toISOString();
      patch.holidayUntil = new Date(until).toISOString();
      notes.push(`mode libur sampai ${formatWhen(until, nowMs)}`);
    }
  }

  if (!notes.length) return bad("Tidak ada yang diubah.");

  const failure = await saveBotSchedule(admin, patch);
  if (failure) return bad("Gagal menyimpan jadwal bot.", 500);

  await logChange(`jadwal bot: ${notes.join(", ")} (oleh ${await opsActorEmail(req)})`);

  const saved = await loadBotSchedule(admin);
  if (!saved) return bad("Tersimpan, tetapi gagal membaca ulang jadwal.", 500);
  return NextResponse.json({ ok: true, ...view(saved, Date.now()) });
}

/** Catat perubahan ke Log Bot (`wa_agent_runs` di Academy), seperti pergantian mode. Gagal mencatat tidak membatalkan simpan. */
async function logChange(note: string) {
  const base = (process.env.ACADEMY_SUPABASE_URL || "").replace(/\/+$/, "");
  const key = process.env.ACADEMY_SERVICE_ROLE_KEY || "";
  if (!base || !key) return;
  try {
    await fetch(`${base}/rest/v1/wa_agent_runs`, {
      method: "POST",
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify({ mode: "switch", note, handled: 0, replied: 0, held: 0, leftover: 0, rounds: 0, duration_ms: 0 }),
      signal: AbortSignal.timeout(4000),
    });
  } catch {
    // log gagal tidak boleh membatalkan perubahan jadwal
  }
}
