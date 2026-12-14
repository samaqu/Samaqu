/**
 * Label produk untuk portal Affiliate — SATU sumber supaya dropdown, daftar tautan,
 * dan tampilan lain tidak merangkai nama + series + jenis kain sendiri-sendiri.
 *
 * Di katalog, banyak baris `products` punya NAMA yang sama dan hanya dibedakan oleh
 * series dan jenis kain (mis. "Thobe Superblack" × Jiharkah/Nahawand/Imron). Tanpa
 * kedua pembeda itu affiliate tidak bisa tahu produk mana yang ia pilih.
 */

export interface LabelableProduct {
  name: string;
  series?: string | null;
  kain?: string | null;
}

/** Urutan tampil series di pemilih produk (series lain menyusul di belakang). */
const SERIES_ORDER = ["Jiharkah", "Nahawand", "Imron", "Bayati", "Imalah", "Karim"];

function clean(value?: string | null): string {
  return String(value ?? "").trim();
}

function nameContains(name: string, part: string): boolean {
  return name.toLowerCase().includes(part.toLowerCase());
}

/**
 * Pembeda produk: "Jiharkah · B-01". Bagian yang kosong dilewati, begitu juga
 * bagian yang sudah tertulis di nama produk (mis. "Thobe Superblack C-01").
 */
export function productVariantDetail(product: LabelableProduct): string {
  const name = clean(product.name);
  const parts: string[] = [];
  const series = clean(product.series);
  const kain = clean(product.kain);
  if (series && !nameContains(name, series)) parts.push(series);
  if (kain && !nameContains(name, kain)) parts.push(kain);
  return parts.join(" · ");
}

/** Label satu baris: "Thobe Superblack · Jiharkah · B-01". */
export function productLabel(product: LabelableProduct): string {
  const detail = productVariantDetail(product);
  return detail ? `${clean(product.name)} · ${detail}` : clean(product.name);
}

function seriesRank(series?: string | null): number {
  const index = SERIES_ORDER.findIndex((s) => s.toLowerCase() === clean(series).toLowerCase());
  return index === -1 ? SERIES_ORDER.length : index;
}

/** Pembanding urutan pemilih produk: nama, lalu series (urutan tetap), lalu jenis kain. */
export function compareProductsForPicker(a: LabelableProduct, b: LabelableProduct): number {
  const byName = clean(a.name).localeCompare(clean(b.name), "id");
  if (byName !== 0) return byName;
  const bySeries = seriesRank(a.series) - seriesRank(b.series);
  if (bySeries !== 0) return bySeries;
  return clean(a.kain).localeCompare(clean(b.kain), "id");
}

/**
 * Jenis kain yang boleh ditampilkan ke affiliate. Koko: jenis kain hanya internal,
 * jadi tidak ikut tampil.
 */
export function affiliateFabric(
  category: string | null | undefined,
  jenisKain: { name: string | null } | { name: string | null }[] | null | undefined,
  kain: string | null | undefined,
): string | null {
  if (clean(category).toLowerCase() === "koko") return null;
  const fromRelation = Array.isArray(jenisKain) ? jenisKain[0]?.name : jenisKain?.name;
  return clean(fromRelation) || clean(kain) || null;
}
