/**
 * Riwayat percakapan WhatsApp untuk bot: 8 pesan terakhir + sampai 5 "pesan penting" yang lebih lama
 * (alamat, rekap pesanan, bukti transfer, pesan pesanan dari tombol katalog, balasan terakhir yang menyebut total).
 *
 * Dulu hanya 8 pesan terakhir, sehingga di chat yang banyak balasan pendek alamat dan rekap terdorong keluar
 * dan bot meminta data yang sudah ada. Pesan penting dipotong supaya prompt tidak membengkak (maksimal 13 baris).
 *
 * Kasus 24 Des 2026: pesanan Thobe dari tombol sudah 15 pesan di atas, invoice hanya memuat Kabak dan customer transfer kurang.
 */

export const HISTORY_SCAN = 40;
export const HISTORY_RECENT = 8;
const ANCHOR_MESSAGE_MAX = 600;
const ANCHOR_REPLY_MAX = 900;
/** Pesanan/total yang lebih tua dari ini dianggap urusan lama, supaya barangnya tidak terbawa ke invoice baru. */
const ORDER_ANCHOR_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;

export interface HistoryRow {
  id: string;
  created_at: string;
  message: string | null;
  reply_text: string | null;
  /** Balasan bot dikirim sebagai foto/video (caption = reply_text). Dipakai bot untuk menandai riwayat. */
  reply_media_url?: string | null;
  media_key: string | null;
}

const ADDRESS_HINT = /\b(rt|rw|blok|jl|jalan|perum|perumahan|gang|gg|kec|kecamatan|kel|kelurahan|desa|kota|kab|kabupaten)\b|\bno\.?\s*\d/i;

export const isAddressMessage = (r: HistoryRow) => {
  const m = String(r.message || "");
  return m.length >= 30 && ADDRESS_HINT.test(m);
};
export const isRecapReply = (r: HistoryRow) => /ini rekap pesanannya|ini rinciannya ya/i.test(String(r.reply_text || ""));
export const isOrderRequest = (r: HistoryRow) => /saya mau pesan produk/i.test(String(r.message || ""));
export const isTotalReply = (r: HistoryRow) => /\btotal(nya)?\b[^\n]{0,25}rp\s?\d/i.test(String(r.reply_text || ""));
export const hasProof = (r: HistoryRow) => Boolean(r.media_key);

export interface AdminReplyRow {
  id: string;
  message: string | null;
  media_url: string | null;
  created_at: string;
}

const squash = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim();

/**
 * Sisipkan balasan admin dari Academy WA Inbox (`wa_admin_replies`) ke riwayat. `recent` berurutan baru → lama,
 * hasil juga baru → lama. Balasan yang teksnya sudah ada sebagai `reply_text` (jalur "dibalas manual" menyalinnya ke
 * `wa_inbox`) tidak digandakan, dan balasan yang lebih tua dari jendela riwayat dibuang. Ditandai "(admin)" supaya bot
 * tahu manusia yang menjawab.
 */
export function mergeAdminReplies(recent: HistoryRow[], replies: AdminReplyRow[], scanLimit = HISTORY_SCAN): HistoryRow[] {
  if (!replies.length) return recent;
  const oldest = recent.length >= scanLimit ? String(recent[recent.length - 1]?.created_at ?? "") : "";
  const known = new Set(recent.map((r) => squash(r.reply_text)).filter(Boolean));
  const extra: HistoryRow[] = [];
  for (const r of replies) {
    if (oldest && String(r.created_at) < oldest) continue;
    const text = squash(r.message) || (r.media_url ? "[mengirim foto/lampiran]" : "");
    if (!text || known.has(text)) continue;
    extra.push({ id: `admin-${r.id}`, created_at: r.created_at, message: null, reply_text: `(admin) ${text}`, media_key: null });
  }
  if (!extra.length) return recent;
  return [...recent, ...extra].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
}

/**
 * Satu pesan customer bisa dibalas beberapa bubble (foto + teks penutup). Semuanya disambung di `reply_text` sesuai urutan
 * kirim: dulu bubble tambahan tidak tercatat, jadi bot lupa foto yang sudah ia kirim (27 Des 2026: Imalah vs Nahawand).
 */
export function gabungBalasan(lama: string | null | undefined, baru: string, foto = false): string {
  const isi = foto ? `[foto] ${baru}`.trim() : baru;
  return [String(lama ?? "").trim(), isi].filter(Boolean).join("\n\n");
}

/** `recent` berurutan baru → lama. Hasil berurutan lama → baru, tanpa duplikat. */
export function pickHistory(recent: HistoryRow[]): HistoryRow[] {
  const latest = recent.slice(0, HISTORY_RECENT);
  const older = recent.slice(HISTORY_RECENT);
  const anchors: HistoryRow[] = [];
  const newest = Date.parse(String(recent[0]?.created_at ?? ""));
  const masihBaru = (test: (r: HistoryRow) => boolean) => (r: HistoryRow) =>
    test(r) && !(newest - Date.parse(r.created_at) > ORDER_ANCHOR_MAX_AGE_MS);
  for (const test of [isAddressMessage, isRecapReply, hasProof, masihBaru(isOrderRequest), masihBaru(isTotalReply)]) {
    // Pesan penting yang sudah ada di 8 terakhir tidak perlu diambil lagi dari yang lebih lama.
    if (latest.some(test)) continue;
    const found = older.find(test);
    if (found && !anchors.some((a) => a.id === found.id)) {
      anchors.push({
        ...found,
        message: found.message && found.message.length > ANCHOR_MESSAGE_MAX ? found.message.slice(0, ANCHOR_MESSAGE_MAX) : found.message,
        reply_text: found.reply_text && found.reply_text.length > ANCHOR_REPLY_MAX ? found.reply_text.slice(0, ANCHOR_REPLY_MAX) : found.reply_text,
      });
    }
  }
  return [...anchors, ...latest].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
}
