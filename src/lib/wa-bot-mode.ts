/**
 * Mode bot WhatsApp dari tabel Academy `wa_bot_control` (satu baris, id = 1).
 * Mode: auto | local | server | off. Penulisnya `api/admin/wa-bot-mode`.
 */

export type WaBotMode = "auto" | "local" | "server" | "off";

const MODES: readonly string[] = ["auto", "local", "server", "off"];
const READ_TIMEOUT_MS = 4000;

/**
 * Baca mode bot. `null` = GAGAL dibaca (Academy belum dikonfigurasi, jaringan, timeout, atau error);
 * pemanggil yang menjaga kill switch harus menganggapnya "berhenti", bukan "auto".
 * Baris kosong tapi pembacaan sukses dianggap "auto" (sama seperti perilaku bot).
 */
export async function readBotMode(): Promise<WaBotMode | null> {
  const base = (process.env.ACADEMY_SUPABASE_URL || "").replace(/\/+$/, "");
  const key = process.env.ACADEMY_SERVICE_ROLE_KEY || "";
  if (!base || !key) return null;
  try {
    const res = await fetch(`${base}/rest/v1/wa_bot_control?select=mode&id=eq.1`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      cache: "no-store",
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const rows = (await res.json().catch(() => null)) as { mode?: string }[] | null;
    if (!Array.isArray(rows)) return null;
    const mode = String(rows[0]?.mode || "auto");
    return MODES.includes(mode) ? (mode as WaBotMode) : null;
  } catch {
    return null;
  }
}
