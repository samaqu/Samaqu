/**
 * Nilai kerja admin (skema bonus Surya, berlaku Desember 2026).
 * Tiap hari kerja mulai dari 100 poin dalam 5 aturan. Catatan Ringan = poin aturan itu tinggal setengah, Sedang = nol.
 * Hari yang belum dinilai tidak ikut rata-rata. Rata-rata sebulan menentukan persen bonus yang cair.
 */
export const ATURAN = [
  { key: "balas", nama: "Balas chat cepat", poin: 25, isi: "Balas pembeli paling lama 10 menit. Kalau sedang sibuk, kabari Surya." },
  { key: "ingatkan", nama: "Ingatkan yang belum bayar", poin: 20, isi: "Ingatkan 2 jam setelah tagihan dikirim, lalu sekali lagi besoknya. Cukup 2 kali, jangan memaksa." },
  { key: "catatan", nama: "Catatan rapi", poin: 20, isi: "Setiap pembeli yang chat dicatat, chat diberi tanda sebelum pulang, pesanan dicatat hari itu juga." },
  { key: "komplain", nama: "Urus komplain", poin: 20, isi: "Lapor ke kurir dulu, baru jawab pembeli. Kabari pembeli paling lama 3 jam. Masalah besar langsung ke Surya. Tidak ada komplain = poin penuh." },
  { key: "tugas", nama: "Tugas harian dan laporan", poin: 15, isi: "Kerjakan tugas pagi dari Surya lebih dulu, dan laporkan hasil kerja tanpa harus ditanya. Termasuk koordinasi: lagi apa, kapan selesai, chat dipegang siapa." },
] as const;

/** `info` = dicatat saja, tidak mengurangi poin (misalnya datang terlambat). */
export type Tingkat = "ringan" | "sedang" | "info";
export interface CatatanNilai {
  aturan: string;
  tingkat: Tingkat;
  judul: string;
  kejadian: string;
  arahan: string;
}
export interface NilaiHari {
  tanggal: string;
  catatan: CatatanNilai[];
  bagus: string;
}

/** Poin satu aturan; beberapa catatan di aturan yang sama = dipakai yang paling berat. */
export function poinAturan(catatan: CatatanNilai[], key: string): number {
  const penuh = ATURAN.find((a) => a.key === key)?.poin ?? 0;
  const kena = catatan.filter((c) => c.aturan === key);
  if (kena.some((c) => c.tingkat === "sedang")) return 0;
  return kena.some((c) => c.tingkat === "ringan") ? penuh / 2 : penuh;
}

export const nilaiHari = (catatan: CatatanNilai[]) => ATURAN.reduce((n, a) => n + poinAturan(catatan, a.key), 0);

/** Rata-rata nilai (1 angka di belakang koma); null = belum ada hari yang dinilai. */
export function rataNilai(hari: NilaiHari[]): number | null {
  if (!hari.length) return null;
  return Math.round((hari.reduce((n, h) => n + nilaiHari(h.catatan), 0) / hari.length) * 10) / 10;
}

export const persenBonus = (rata: number) => (rata >= 90 ? 100 : rata >= 80 ? 85 : rata >= 70 ? 70 : 0);

/** 1% dari penjualan dikali persen nilai kerja; belum ada nilai = 1% penuh (perkiraan). */
export const hitungBonus = (nominal: number, rata: number | null) => (nominal * (rata === null ? 100 : persenBonus(rata))) / 10_000;

const teks = (v: unknown, maks: number) => (typeof v === "string" ? v.trim().slice(0, maks) : "");

/** Periksa isian satu hari dari browser. `hariIni` = tanggal WIB, supaya hari depan tidak bisa dinilai. */
export function periksaNilai(body: unknown, hariIni: string): { ok: true; value: NilaiHari } | { ok: false; error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const tanggal = String(b.tanggal ?? "");
  const waktu = /^\d{4}-\d{2}-\d{2}$/.test(tanggal) ? Date.parse(`${tanggal}T00:00:00Z`) : NaN;
  if (Number.isNaN(waktu) || new Date(waktu).toISOString().slice(0, 10) !== tanggal) return { ok: false, error: "Tanggal tidak valid." };
  if (tanggal > hariIni) return { ok: false, error: "Tanggal ini belum terjadi, jadi belum bisa dinilai." };
  if (!Array.isArray(b.catatan) || b.catatan.length > 20) return { ok: false, error: "Catatan tidak valid." };
  const catatan: CatatanNilai[] = [];
  for (const x of b.catatan as Record<string, unknown>[]) {
    const tingkat = x?.tingkat;
    if (tingkat !== "ringan" && tingkat !== "sedang" && tingkat !== "info") return { ok: false, error: "Pilih tingkat catatannya." };
    const aturan = tingkat === "info" ? "" : String(x.aturan ?? "");
    if (tingkat !== "info" && !ATURAN.some((a) => a.key === aturan)) return { ok: false, error: "Pilih aturan yang kena catatan." };
    const judul = teks(x.judul, 160);
    if (!judul) return { ok: false, error: "Judul catatan wajib diisi." };
    catatan.push({ aturan, tingkat, judul, kejadian: teks(x.kejadian, 2000), arahan: teks(x.arahan, 1000) });
  }
  return { ok: true, value: { tanggal, catatan, bagus: teks(b.bagus, 1000) } };
}
