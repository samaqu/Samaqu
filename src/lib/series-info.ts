/**
 * Penjelasan tiap series Thobe untuk customer. Faktanya sama dengan "Panduan lengkap series Thobe"
 * di src/lib/chat-persona.ts; kalau modelnya berubah, ubah dua-duanya.
 */
export interface SeriesInfo {
  /** Ciri singkat, tampil sebagai label kecil. */
  points: string[];
  description: string;
}

const SERIES_INFO: Record<string, SeriesInfo> = {
  jiharkah: {
    points: ["Kerah bulat", "Depan polos"],
    description:
      "Kerah bulat dengan plaket depan polos tanpa aksesori. Tampilannya bersih dan tenang, dengan zipper tersembunyi di balik plaket supaya praktis dipakai. Pas untuk ibadah, kajian, maupun harian.",
  },
  imron: {
    points: ["Kerah bulat", "Kancing diamond"],
    description:
      "Kerah bulat dengan kancing diamond di bagian depan, memberi kesan lebih mewah tanpa berlebihan. Di balik plaketnya ada zipper, jadi tetap praktis dipakai. Cocok untuk Jumatan, hari raya, atau kondangan.",
  },
  bayati: {
    points: ["Kerah bulat", "Hiasan eyelet"],
    description:
      "Thobe kerah bulat dengan hiasan eyelet (ring berlubang) di bagian depan. Lebih berkarakter, tapi tetap kalem dipakai ke mana saja.",
  },
  nahawand: {
    points: ["Kerah kemeja", "Depan polos"],
    description:
      "Thobe kerah kemeja dengan bagian depan polos. Simpel, rapi, dan formal, pas buat yang sudah terbiasa pakai kemeja.",
  },
  karim: {
    points: ["Kerah kemeja", "Kancing diamond"],
    description:
      "Thobe kerah kemeja dengan kancing diamond di bagian depan. Formal dan berkelas, cocok untuk acara resmi.",
  },
  imalah: {
    points: ["Kerah kemeja", "Pin di kerah"],
    description:
      "Thobe kerah kemeja dengan pin di bagian kerah, depannya tetap polos. Tampilannya modern dan tegas.",
  },
};

export function seriesInfo(category: string, series?: string | null): SeriesInfo | null {
  return category === "Thobe" ? SERIES_INFO[(series ?? "").trim().toLowerCase()] ?? null : null;
}
