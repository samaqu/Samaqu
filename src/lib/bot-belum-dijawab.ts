/**
 * Customer yang belum dijawab bot, untuk lonceng panel admin (`api/ops/belum-dijawab`). Murni supaya bisa diuji.
 * Dilihat dari akibatnya (pesan belum terbalas), jadi apa pun penyebab macetnya tetap ketahuan.
 */

export const BELUM_DIJAWAB_MS = 5 * 60 * 1000;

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
 * Satu baris per customer (pesan terlama yang belum terbalas), yang paling lama menunggu di atas.
 *
 * @param rows pesan yang masih mengantre atau gagal dibalas
 * @param dibalas balasan admin dan pesan lebih baru yang sudah dijawab bot; pesan sebelum waktu itu dianggap beres
 * @param ditangani nomor yang sudah dipegang admin atau kasusnya baru diteruskan
 */
export function pilihBelumDijawab(
  rows: PesanMenunggu[],
  dibalas: Array<{ sender: string; created_at: string }>,
  ditangani: Set<string>,
  now: number,
): PesanMenunggu[] {
  const terakhirDibalas = new Map<string, number>();
  for (const { sender, created_at } of dibalas) {
    terakhirDibalas.set(sender, Math.max(terakhirDibalas.get(sender) ?? 0, Date.parse(created_at)));
  }
  const terlama = new Map<string, PesanMenunggu>();
  for (const row of rows) {
    const at = Date.parse(row.created_at);
    if (ditangani.has(row.sender) || now - at < BELUM_DIJAWAB_MS || at < (terakhirDibalas.get(row.sender) ?? 0)) continue;
    const ada = terlama.get(row.sender);
    if (!ada || at < Date.parse(ada.created_at)) terlama.set(row.sender, row);
  }
  return [...terlama.values()].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
}
