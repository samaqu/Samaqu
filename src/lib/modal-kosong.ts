import { isLayananLine } from "@/lib/layanan";

/**
 * Aturan "modal kosong" yang dipakai BERSAMA oleh Laporan Keuangan dan Dashboard Ops.
 *
 * Jasa (mis. Jasa Potong Panjang) dan Kabak SENGAJA tanpa modal (Rp0), jadi tidak dihitung sebagai "modal belum
 * lengkap". Barang biasa dengan modal kosong tetap dianggap belum lengkap, supaya laba tidak kelihatan lebih besar
 * dari kenyataan.
 */
export function sengajaTanpaModal(
  item: { product_id?: unknown; product_name?: unknown; category?: unknown } | null | undefined,
  categoryKatalog?: string | null,
): boolean {
  const kategori = String(categoryKatalog ?? "").trim().toLowerCase();
  return isLayananLine({ ...(item || {}), category: item?.category ?? categoryKatalog }) || kategori === "kabak";
}

/** Ringkas daftar barang tanpa modal: "Koko Warm Taupe ×1, Koko Ash Grey ×2 dan 3 lainnya". */
export function ringkasModalKosong(perBarang: Map<string, number>, maks = 3): string {
  const urut = [...perBarang.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const tampil = urut.slice(0, maks).map(([nama, unit]) => `${nama} ×${unit}`);
  const sisa = urut.length - tampil.length;
  return sisa > 0 ? `${tampil.join(", ")} dan ${sisa} barang lain` : tampil.join(", ");
}
