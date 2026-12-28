/**
 * Penjelasan tiap series Thobe untuk customer. Faktanya sama dengan "Panduan lengkap series Thobe"
 * di src/lib/chat-persona.ts; kalau modelnya berubah, ubah dua-duanya.
 */
export interface SeriesInfo {
  /** Ciri singkat, tampil sebagai label kecil. */
  points: string[];
  description: string;
}

/** Teks bawaan. Admin bisa menggantinya di Konten Website (`store_settings.thobe_texts`). */
export const THOBE_TEXT_DEFAULTS = {
  jiharkah:
    "Kerah bulat dengan plaket depan polos tanpa aksesori. Tampilannya bersih dan tenang, dengan zipper tersembunyi di balik plaket supaya praktis dipakai. Pas untuk ibadah, kajian, maupun harian.",
  imron:
    "Kerah bulat dengan kancing diamond di bagian depan, memberi kesan lebih mewah tanpa berlebihan. Di balik plaketnya ada zipper, jadi tetap praktis dipakai. Cocok untuk Jumatan, hari raya, atau kondangan.",
  bayati:
    "Kerah bulat dengan hiasan eyelet (ring berlubang) di bagian depan, detail kecil yang bikin tampilan lebih berkarakter tapi tetap kalem. Ada zipper di balik plaket, jadi praktis dipakai. Cocok untuk kajian, kumpul keluarga, maupun harian.",
  nahawand:
    "Thobe kerah kemeja dengan bagian depan polos. Simpel, rapi, dan formal, pas buat yang sudah terbiasa pakai kemeja.",
  karim:
    "Thobe kerah kemeja dengan kancing diamond di bagian depan. Formal dan berkelas, cocok untuk acara resmi.",
  imalah:
    "Thobe kerah kemeja dengan pin di bagian kerah, depannya tetap polos. Tampilannya modern dan tegas.",
  kabak:
    "Kabak adalah kancing manset yang bikin ujung lengan terlihat lebih rapi dan berkelas. Harga di atas belum termasuk kabak.",
  cover: "Free cover + hanger khusus pembelian pertama, selama promo dan stok masih ada.",
};

export type ThobeTextKey = keyof typeof THOBE_TEXT_DEFAULTS;
export type ThobeTexts = Partial<Record<ThobeTextKey, string>>;

export const THOBE_TEXT_LABELS: Record<ThobeTextKey, string> = {
  jiharkah: "Series Jiharkah",
  imron: "Series Imron",
  bayati: "Series Bayati",
  nahawand: "Series Nahawand",
  karim: "Series Karim",
  imalah: "Series Imalah",
  kabak: "Catatan kabak dijual terpisah",
  cover: "Keterangan free cover + hanger (katalog, selama promo aktif)",
};

const SERIES_POINTS: Record<string, string[]> = {
  jiharkah: ["Kerah bulat", "Depan polos"],
  imron: ["Kerah bulat", "Kancing diamond"],
  bayati: ["Kerah bulat", "Hiasan eyelet"],
  nahawand: ["Kerah kemeja", "Depan polos"],
  karim: ["Kerah kemeja", "Kancing diamond"],
  imalah: ["Kerah kemeja", "Pin di kerah"],
};

export function thobeText(key: ThobeTextKey, texts?: ThobeTexts | null): string {
  return texts?.[key]?.trim() || THOBE_TEXT_DEFAULTS[key];
}

export function seriesInfo(category: string, series?: string | null, texts?: ThobeTexts | null): SeriesInfo | null {
  const key = (series ?? "").trim().toLowerCase();
  const points = category === "Thobe" ? SERIES_POINTS[key] : undefined;
  return points ? { points, description: thobeText(key as ThobeTextKey, texts) } : null;
}
