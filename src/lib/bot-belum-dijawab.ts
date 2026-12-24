/**
 * Customer yang belum dijawab bot, untuk peringatan WA dari `api/cron/bot-watchdog`. Murni supaya bisa diuji.
 * Dilihat dari akibatnya (pesan masih mengantre), jadi apa pun penyebab macetnya tetap ketahuan.
 */

export const BELUM_DIJAWAB_MS = 5 * 60 * 1000;
/** Jeda sebelum customer yang sama dikabarkan lagi. */
export const ULANG_MS = 30 * 60 * 1000;
const MAKS_BARIS = 5;

export interface PesanMenunggu {
  sender: string;
  sender_name: string | null;
  message: string | null;
  created_at: string;
}

/** Pesan yang masuk di jam admin tetap mengantre sampai bot aktif lalu dilewati: bukan tanda bot macet. */
export function diLuarJamAdmin(rows: PesanMenunggu[], jamAdmin: Array<{ from: string; to: string }>): PesanMenunggu[] {
  return rows.filter((row) => {
    const at = Date.parse(row.created_at);
    return !jamAdmin.some((jam) => at >= Date.parse(jam.from) && at < Date.parse(jam.to));
  });
}

/**
 * @param rows pesan yang masih mengantre
 * @param dikabari nomor -> waktu terakhir dikabarkan (ms)
 * @param diteruskan nomor yang kasusnya sudah dikirim ke admin, tidak perlu dikabarkan dua kali
 */
export function pilihBelumDijawab(
  rows: PesanMenunggu[],
  dikabari: Record<string, number>,
  diteruskan: Set<string>,
  now: number,
): PesanMenunggu[] {
  const terlama = new Map<string, PesanMenunggu>();
  for (const row of rows) {
    if (diteruskan.has(row.sender) || now - Date.parse(row.created_at) < BELUM_DIJAWAB_MS) continue;
    const ada = terlama.get(row.sender);
    if (!ada || row.created_at < ada.created_at) terlama.set(row.sender, row);
  }
  return [...terlama.values()]
    .filter((row) => now - (dikabari[row.sender] ?? 0) >= ULANG_MS)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
}

export function pesanBelumDijawab(rows: PesanMenunggu[], now: number): string {
  const baris = rows.slice(0, MAKS_BARIS).map((row) => {
    const teks = String(row.message || "").replace(/\s+/g, " ").trim();
    const kutip = teks && teks !== "[lampiran]" ? `"${teks.length > 100 ? `${teks.slice(0, 100)}...` : teks}"` : "(mengirim lampiran)";
    return `${row.sender_name || "Tanpa nama"}, ${row.sender.replace(/^62/, "0")}\nMenunggu ${Math.floor((now - Date.parse(row.created_at)) / 60_000)} menit: ${kutip}`;
  });
  const sisa = rows.length - baris.length;
  return [
    `*Bot belum menjawab ${rows.length} customer*`,
    ...baris,
    ...(sisa > 0 ? [`dan ${sisa} customer lain`] : []),
    "Buka WA Inbox untuk ambil alih.",
  ].join("\n\n");
}
