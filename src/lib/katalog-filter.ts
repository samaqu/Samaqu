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

/**
 * Warna bulatan di filter HP, diambil dari foto kain di katalog (Des 2026). Kode warna di database dan
 * `colorMap` tidak dipakai karena banyak yang beda dari fotonya (Mint, Latte, Sand Beige, ...).
 * Urutan di sini = urutan tampil. Kunci "Kategori Warna" dipakai kalau kainnya beda di kategori itu.
 */
const WARNA_KAIN: Record<string, string> = {
  Superblack: "#1c1a1f",
  Jetblack: "#22232b",
  Black: "#3c3c3c",
  "Charcoal Grey": "#5c4e55",
  "Grey Indigo": "#4e4d5d",
  "Kandora Grey Indigo": "#3a3648",
  Navy: "#232647",
  "Deep Forest Green": "#1f5546",
  Mint: "#a6b0a5",
  "Kandora Mint": "#cbcfcc",
  "Broken White": "#e6e4e0",
  "Light Greige": "#f0efec",
  "Light Warm Grey": "#d1d1d3",
  "Abu Silver": "#dbd1d2",
  "Soft Grey": "#c5b9b6",
  "Dark Taupe": "#c8c0bc",
  Beige: "#c2aca6",
  "Warm Taupe": "#af9e96",
  "Sand Beige": "#d6b399",
  Latte: "#846850",
  "Kandora Latte": "#a57050",
  Cinnamon: "#924b35",
  "Coffee Brown": "#4c2d21",
  "Kandora Coffee Brown": "#83613e",
  Maroon: "#551d24",
  "Deep Maroon": "#3c1d1e",
};

/** Warna terlaris (penjualan Sep-Des 2026), tampil duluan; sisanya di balik "Lihat semua warna". */
const WARNA_UTAMA = ["Superblack", "Broken White", "Navy", "Deep Maroon", "Grey Indigo", "Latte", "Mint", "Coffee Brown"];

/**
 * Pilihan warna filter HP, dengan nama persis seperti di katalog. Paket cover dan motif kabak bukan
 * warna, jadi dibuang. Warna baru yang belum ada di daftar tetap tampil di belakang (`hex` null).
 */
export function pilihanWarna(nama: string[], kategori: string): { nama: string; hex: string | null }[] {
  const urutan = [...WARNA_UTAMA, ...Object.keys(WARNA_KAIN)];
  const rank = (n: string) => (urutan.indexOf(n) + 1 || Infinity);
  return nama
    .filter((n) => !/kabak|cover|hanger/i.test(n))
    .sort((a, b) => (rank(a) === rank(b) ? a.localeCompare(b) : rank(a) - rank(b)))
    .map((n) => ({ nama: n, hex: WARNA_KAIN[`${kategori} ${n}`] ?? WARNA_KAIN[n] ?? null }));
}

/** Sebutan umum customer -> kata di nama warna katalog. */
const SEBUTAN_WARNA: [RegExp, RegExp][] = [
  [/hitam/, /black/],
  [/putih/, /white/],
  [/abu/, /grey|abu/],
  [/co?klat/, /brown|latte|taupe|cinnamon/],
  [/merah|marun/, /maroon/],
  [/hijau/, /green|mint/],
  [/biru/, /navy|indigo/],
  [/krem/, /beige|greige/],
];

/** Apakah produk ini berwarna `cari`? Memakai `warnaProduk`, karena kolom warna thobe cuma berisi "default". */
export function cocokWarna(p: { name: string; colors: string[] }, cari: string): boolean {
  const kata = cari.trim().toLowerCase();
  const sebutan = SEBUTAN_WARNA.find(([pola]) => pola.test(kata))?.[1];
  return warnaProduk(p).some((w) => w.toLowerCase().includes(kata) || Boolean(sebutan?.test(w.toLowerCase())));
}
