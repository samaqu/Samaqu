export interface FilterState {
  sizes: string[];
  colors: string[];
  priceRange: string | null;
}

export const priceRanges = [
  { id: "under300", label: "Di bawah Rp 300.000", min: 0, max: 299999 },
  { id: "300to500", label: "Rp 300.000 - 500.000", min: 300000, max: 500000 },
  { id: "above500", label: "Di atas Rp 500.000", min: 500001, max: Infinity },
];

/** Urutan tampil ukuran di laci filter. Ukuran lain yang ada di data ditaruh setelahnya. */
export const URUTAN_UKURAN = ["XS", "S", "M", "L", "XL", "XXL", "3XL"];

/**
 * Warna produk untuk filter. Warna di data dipakai kalau ada; thobe, vest, dan koko menyimpan
 * warnanya di NAMA ("Thobe Latte", "Vest Duha Series Dark Taupe") sementara kolom warnanya cuma
 * "default", jadi warna diambil dari nama setelah awalan jenis dan akhiran kode kain ("C-01").
 */
export function warnaProduk(p: { name: string; colors: string[] }): string[] {
  const dariData = (p.colors || []).map((c) => c.trim()).filter((c) => c && c.toLowerCase() !== "default");
  if (dariData.length > 0) return dariData;
  const dariNama = String(p.name || "")
    .replace(/^(Thobe|Kandora|Koko Tahsin Series|Koko|Vest Duha Series|Vest)\s+/i, "")
    .replace(/\s+C-\d+$/i, "")
    .trim();
  return dariNama ? [dariNama] : [];
}

/** Urutkan daftar ukuran sesuai `URUTAN_UKURAN`; yang tidak dikenal di belakang. "ALL SIZE" dibuang. */
export function urutkanUkuran(ukuran: Iterable<string>): string[] {
  const unik = [...new Set([...ukuran].filter((s) => s && s.toUpperCase() !== "ALL SIZE"))];
  const rank = (s: string) => { const i = URUTAN_UKURAN.indexOf(s); return i === -1 ? 999 : i; };
  return unik.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/**
 * Terapkan filter katalog ke daftar produk.
 * `ukuranTersedia(p)` mengembalikan ukuran yang masih ADA STOKNYA untuk produk itu, atau null kalau
 * data stok belum termuat (filter ukuran dilewati supaya katalog tidak kosong karena stok belum siap).
 */
export function applyFilters<T extends { name: string; colors: string[]; price: number }>(
  items: T[],
  filters: FilterState,
  ukuranTersedia?: (p: T) => string[] | null,
): T[] {
  let result = items;
  if (filters.colors.length > 0) {
    const pilih = filters.colors.map((c) => c.toLowerCase());
    result = result.filter((p) => warnaProduk(p).some((c) => pilih.includes(c.toLowerCase())));
  }
  if (filters.sizes.length > 0 && ukuranTersedia) {
    result = result.filter((p) => {
      const ada = ukuranTersedia(p);
      return ada === null || ada.some((s) => filters.sizes.includes(s));
    });
  }
  if (filters.priceRange) {
    const range = priceRanges.find((r) => r.id === filters.priceRange);
    if (range) {
      result = result.filter((p) => p.price >= range.min && p.price <= range.max);
    }
  }
  return result;
}

/** Kelompok warna untuk filter HP: customer mencari "cokelat", bukan "Cinnamon". Urutan = urutan tampil. */
export const KELOMPOK_WARNA = [
  { id: "hitam", hex: "#161616" },
  { id: "putih", hex: "#fbf8f0" },
  { id: "abu", hex: "#8d9096" },
  { id: "biru", hex: "#2b3f63" },
  { id: "hijau", hex: "#4d7a66" },
  { id: "cokelat", hex: "#6b4630" },
  { id: "krem", hex: "#cdb28c" },
  { id: "merah", hex: "#6b1d22" },
] as const;

export type KelompokWarna = (typeof KELOMPOK_WARNA)[number]["id"];

/** Urutan penting: "Grey Indigo" itu biru, "Light Greige" itu krem, jadi dicek sebelum abu. */
const POLA_WARNA: [KelompokWarna, RegExp][] = [
  ["hitam", /black|hitam/i],
  ["biru", /navy|indigo|blue|biru/i],
  ["hijau", /green|mint|army|olive|hijau/i],
  ["merah", /maroon|red\b|merah|burgundy|plum/i],
  ["krem", /greige|beige|sand|cream|krem/i],
  ["putih", /white|putih/i],
  ["abu", /grey|gray|abu|silver/i],
  ["cokelat", /taupe|brown|latte|coffe|cinnamon|cokelat|mocha/i],
];

/** Kelompok untuk satu nama warna; null kalau bukan nama warna yang dikenal (mis. "Kabak 01"). */
export function kelompokWarna(nama: string): KelompokWarna | null {
  return POLA_WARNA.find(([, pola]) => pola.test(nama))?.[0] ?? null;
}
