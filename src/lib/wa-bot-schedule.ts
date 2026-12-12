/**
 * Jadwal bot WhatsApp (MURNI, tanpa dependensi server, aman dipakai tampilan dan server).
 *
 * - JAM ADMIN (Senin-Sabtu, bawaan 08.00-16.30 WIB, bisa diubah): bot DIAM, chat ditangani admin. Minggu admin libur.
 * - Di luar jam admin bot AKTIF otomatis.
 * - MODE LIBUR: bot aktif 24 jam sampai waktu tertentu, lalu kembali ke jadwal biasa sendiri. Boleh dimatikan lebih awal.
 *
 * Jadwal hanya berlaku DI ATAS mode bot (`wa_bot_control`: auto/local/server/off) dan handover admin per chat; keduanya
 * tidak berubah artinya. Mode "Mati total" tetap mengalahkan jadwal.
 *
 * Penyangga: pesan yang masuk sampai ADMIN_BUFFER_MIN menit sesudah jam admin selesai tetap dianggap urusan admin
 * (admin masih menutup chat lewat HP), sama seperti aturan lama 16.30-16.40.
 */

export const DEFAULT_ADMIN_START = "08:00";
export const DEFAULT_ADMIN_END = "16:30";
export const ADMIN_BUFFER_MIN = 10;
/** Mode libur paling lama (hari) dari sekarang, supaya tidak tersangkut aktif berbulan-bulan tanpa sengaja. */
export const MAX_HOLIDAY_DAYS = 45;

const WIB_MS = 7 * 3600_000;
const MIN_MS = 60_000;
const DAY_MS = 24 * 3600_000;

export type BotScheduleSettings = {
  /** "HH:MM" WIB */
  adminStart: string;
  adminEnd: string;
  /** ISO; null = mode libur mati. `holidayFrom` = kapan dinyalakan (untuk memotong penyaring pesan jam admin). */
  holidayFrom: string | null;
  holidayUntil: string | null;
};

export type BotScheduleStatus = {
  state: "aktif" | "diam" | "libur";
  /** Kalimat siap tampil, mis. "Bot diam (jam admin) sampai 16.30". */
  label: string;
  /** Penjelasan tambahan (kapan berubah berikutnya). */
  detail: string;
  /** ISO perubahan keadaan berikutnya; null kalau tidak ada dalam 8 hari. */
  until: string | null;
};

export const DEFAULT_SCHEDULE: BotScheduleSettings = {
  adminStart: DEFAULT_ADMIN_START,
  adminEnd: DEFAULT_ADMIN_END,
  holidayFrom: null,
  holidayUntil: null,
};

/** "HH:MM" -> menit sejak 00.00, atau null kalau formatnya salah. */
export function parseHm(value: unknown): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(value ?? "").trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** Pesan galat untuk pasangan jam admin, atau null kalau valid. */
export function validateAdminHours(start: unknown, end: unknown): string | null {
  const s = parseHm(start);
  const e = parseHm(end);
  if (s === null || e === null) return "Jam harus berformat JJ:MM, mis. 08:00.";
  if (e <= s) return "Jam selesai harus setelah jam mulai.";
  if (e - s < 60) return "Jam kerja admin minimal 1 jam.";
  if (e + ADMIN_BUFFER_MIN > 24 * 60) return "Jam selesai terlalu malam (maksimal 23:50).";
  return null;
}

const isoOrNull = (value: unknown): string | null => {
  if (value === null || value === undefined || value === "") return null;
  const ms = Date.parse(String(value));
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
};

/** Rapikan data mentah (mis. dari database). Jam admin yang tidak valid kembali ke bawaan. */
export function normalizeSchedule(raw: Partial<Record<keyof BotScheduleSettings, unknown>> | null | undefined): BotScheduleSettings {
  const start = String(raw?.adminStart ?? DEFAULT_ADMIN_START);
  const end = String(raw?.adminEnd ?? DEFAULT_ADMIN_END);
  const valid = validateAdminHours(start, end) === null;
  return {
    adminStart: valid ? start : DEFAULT_ADMIN_START,
    adminEnd: valid ? end : DEFAULT_ADMIN_END,
    holidayFrom: isoOrNull(raw?.holidayFrom),
    holidayUntil: isoOrNull(raw?.holidayUntil),
  };
}

const wibParts = (ms: number) => {
  const w = new Date(ms + WIB_MS);
  return { day: w.getUTCDay(), minutes: w.getUTCHours() * 60 + w.getUTCMinutes() };
};

/** Mode libur sedang menyala pada waktu `ms`? */
export function isHolidayActive(s: BotScheduleSettings, ms: number): boolean {
  const until = s.holidayUntil ? Date.parse(s.holidayUntil) : NaN;
  if (!Number.isFinite(until) || ms >= until) return false;
  const from = s.holidayFrom ? Date.parse(s.holidayFrom) : NaN;
  return !Number.isFinite(from) || ms >= from;
}

/** Jatuh di jam kerja admin (Senin-Sabtu, [mulai, selesai))? Mengabaikan mode libur. */
export function inAdminHours(ms: number, s: BotScheduleSettings): boolean {
  const { day, minutes } = wibParts(ms);
  if (day === 0) return false; // Minggu: admin libur
  return minutes >= (parseHm(s.adminStart) ?? 0) && minutes < (parseHm(s.adminEnd) ?? 0);
}

/** Bot boleh membalas pada waktu `ms`? (jadwal saja; belum memperhitungkan mode bot). */
export function isBotActive(ms: number, s: BotScheduleSettings): boolean {
  return isHolidayActive(s, ms) || !inAdminHours(ms, s);
}

/** Rentang jam admin (ISO UTC) dalam `days` hari terakhir sampai `nowMs`, untuk menandai pesan jam admin sebagai dilewati. */
export function adminMessageWindows(nowMs: number, s: BotScheduleSettings, days = 3): Array<{ from: string; to: string }> {
  const start = parseHm(s.adminStart) ?? 0;
  const end = (parseHm(s.adminEnd) ?? 0) + ADMIN_BUFFER_MIN;
  const holidayFrom = s.holidayFrom ? Date.parse(s.holidayFrom) : NaN;
  const holidayUntil = s.holidayUntil ? Date.parse(s.holidayUntil) : NaN;
  const hasHoliday = Number.isFinite(holidayUntil);
  const wibNow = new Date(nowMs + WIB_MS);
  const y = wibNow.getUTCFullYear();
  const m = wibNow.getUTCMonth();
  const d = wibNow.getUTCDate();
  const out: Array<{ from: string; to: string }> = [];
  for (let k = 0; k < days; k += 1) {
    if (new Date(Date.UTC(y, m, d - k)).getUTCDay() === 0) continue;
    const dayStart = Date.UTC(y, m, d - k) - WIB_MS; // 00.00 WIB hari itu
    const from = dayStart + start * MIN_MS;
    const to = Math.min(dayStart + end * MIN_MS, nowMs);
    if (from >= to) continue;
    // Pesan yang masuk saat mode libur menyala dibalas bot, jadi potong rentang di bagian itu.
    const cutFrom = hasHoliday ? (Number.isFinite(holidayFrom) ? holidayFrom : -Infinity) : Infinity;
    const cutTo = hasHoliday ? holidayUntil : -Infinity;
    const parts: Array<[number, number]> = [];
    if (cutFrom >= to || cutTo <= from) parts.push([from, to]);
    else {
      if (from < cutFrom) parts.push([from, cutFrom]);
      if (cutTo < to) parts.push([cutTo, to]);
    }
    for (const [a, b] of parts) if (a < b) out.push({ from: new Date(a).toISOString(), to: new Date(b).toISOString() });
  }
  return out;
}

/** Perubahan keadaan bot (aktif <-> diam) berikutnya setelah `ms`, atau null kalau tidak ada dalam 8 hari. */
export function nextChangeMs(ms: number, s: BotScheduleSettings): number | null {
  const current = isBotActive(ms, s);
  const startOfMinute = Math.floor(ms / MIN_MS) * MIN_MS;
  for (let t = startOfMinute + MIN_MS; t < ms + 8 * DAY_MS; t += MIN_MS) {
    if (isBotActive(t, s) !== current) return t;
  }
  return null;
}

/** "16.30" (hari ini), "besok 08.00", "Senin 08.00", atau "20 Des 08.00" untuk waktu `ms`, relatif terhadap `nowMs`. */
export function formatWhen(ms: number, nowMs: number): string {
  const hm = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit", hour12: false })
    .format(new Date(ms))
    .replace(":", ".");
  const wibDay = (t: number) => Math.floor((t + WIB_MS) / DAY_MS);
  const diff = wibDay(ms) - wibDay(nowMs);
  if (diff <= 0) return hm;
  if (diff === 1) return `besok ${hm}`;
  if (diff < 7) {
    const weekday = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", weekday: "long" }).format(new Date(ms));
    return `${weekday} ${hm}`;
  }
  const date = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", day: "numeric", month: "short" }).format(new Date(ms));
  return `${date} ${hm}`;
}

/** Keadaan bot menurut jadwal pada waktu `ms`, dengan kalimat siap tampil. */
export function botScheduleStatus(ms: number, s: BotScheduleSettings): BotScheduleStatus {
  if (isHolidayActive(s, ms)) {
    const until = Date.parse(s.holidayUntil as string);
    return {
      state: "libur",
      label: `Mode libur sampai ${formatWhen(until, ms)}`,
      detail: "Bot aktif 24 jam. Setelah waktunya habis, kembali otomatis ke jadwal biasa.",
      until: new Date(until).toISOString(),
    };
  }
  const next = nextChangeMs(ms, s);
  const nextIso = next === null ? null : new Date(next).toISOString();
  if (inAdminHours(ms, s)) {
    return {
      state: "diam",
      label: next === null ? "Bot diam (jam admin)" : `Bot diam (jam admin) sampai ${formatWhen(next, ms)}`,
      detail: "Chat ditangani admin. Pesan tetap masuk dan tercatat.",
      until: nextIso,
    };
  }
  return {
    state: "aktif",
    label: "Bot aktif sekarang",
    detail: next === null ? "Di luar jam admin." : `Jam admin mulai ${formatWhen(next, ms)}, bot diam sampai selesai.`,
    until: nextIso,
  };
}
