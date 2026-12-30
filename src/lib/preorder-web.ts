/**
 * Pre-Order di checkout WEBSITE — aturan bersama (MURNI, tanpa I/O) untuk server dan layar.
 *
 * Aturan bisnis (Surya):
 *  - Hanya thobe warna di `WEB_PO_COLORS` (Grey Indigo sejak 30 Des 2026), pada ukuran yang stok EFEKTIFNYA 0
 *    (stok efektif = stok induk + stok khusus series; lihat `samaqu_public_variant_stock`).
 *  - Hanya kain B-01 dan B-02. Kain C-01 tidak bisa PO walau warnanya sama (Surya, 28 Des 2026).
 *  - Estimasi customer 21 hari sejak pembayaran; target produksi internal 14 hari (tidak ditampilkan).
 *  - Harga PO = harga katalog. v1 hanya bayar LUNAS (tanpa COD, tanpa DP web).
 *  - Wajib persetujuan "PO tidak bisa dibatalkan" sebelum membuat pesanan.
 *
 * Kolom `color` varian thobe selalu "default"; nama warna ada di NAMA PRODUK ("Thobe Latte").
 * Jangan ubah kolom itu di database: dipakai sebagai kunci stok dan pesanan lama.
 */
import { PREORDER_CUSTOMER_DAYS, PREORDER_PRODUCTION_DAYS, addDaysToDate, variantKey } from "@/lib/preorder";

export const WEB_PO_COLORS = ["Superblack", "Broken White", "Latte", "Deep Maroon", "Grey Indigo"] as const;
export const WEB_PO_KAIN = ["B-01", "B-02"] as const;
export const WEB_PO_CATEGORY = "Thobe";
export const WEB_PO_ESTIMATE = `${PREORDER_CUSTOMER_DAYS} hari`;
export const WEB_PO_LABEL = `Pre-Order ${PREORDER_CUSTOMER_DAYS} hari`;
/** Batas jumlah per baris PO supaya satu pesanan tidak memborong antrean produksi. */
export const WEB_PO_MAX_QTY = 5;

export const WEB_PO_CONSENT_MESSAGE = "Centang persetujuan Pre-Order dulu: pesanan Pre-Order tidak bisa dibatalkan.";
export const WEB_PO_NO_COD_MESSAGE = "Pre-Order harus dibayar lunas di muka, jadi tidak bisa memakai COD. Pilih metode pembayaran lain.";
export const WEB_PO_IN_STOCK_MESSAGE =
  "Stok ukuran ini sedang tersedia, jadi tidak perlu Pre-Order. Muat ulang halaman lalu pilih ulang ukurannya.";

const norm = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();

/** Nama warna PO yang termuat di nama produk, atau null. Contoh: "Thobe Latte" → "Latte". */
export function webPreorderColor(productName: unknown): string | null {
  const name = norm(String(productName ?? ""));
  return WEB_PO_COLORS.find((color) => name.includes(norm(color))) ?? null;
}

/** Produk yang boleh PO web: kategori Thobe + salah satu warna PO + kain B-01/B-02. Kain tidak diketahui = tidak boleh. */
export function isWebPreorderProduct(product: { category?: unknown; name?: unknown; kain?: unknown } | null | undefined): boolean {
  if (!product) return false;
  const kain = norm(String(product.kain ?? "")).replace(/^kain /, "");
  return (
    norm(String(product.category ?? "")) === norm(WEB_PO_CATEGORY) &&
    webPreorderColor(product.name) !== null &&
    WEB_PO_KAIN.some((k) => norm(k) === kain)
  );
}

/** Satu ukuran boleh dipesan sebagai PO: produknya eligible dan stok efektifnya tepat 0. */
export function canWebPreorder(
  product: { category?: unknown; name?: unknown; kain?: unknown } | null | undefined,
  effectiveStock: number | null | undefined,
): boolean {
  return isWebPreorderProduct(product) && effectiveStock !== null && effectiveStock !== undefined && effectiveStock <= 0;
}

/** Tanggal (WIB) hari ini, "YYYY-MM-DD". */
export function wibDate(now: Date = new Date()): string {
  return new Date(now.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
}

/** Target produksi internal: tanggal pesan (WIB) + 14 hari. Dipakai antrean/pengingat PO di ops. */
export function webPreorderDeadline(now: Date = new Date()): string {
  return addDaysToDate(wibDate(now), PREORDER_PRODUCTION_DAYS);
}

/** Perkiraan siap untuk customer: tanggal bayar (atau hari ini) + 21 hari, "YYYY-MM-DD". */
export function webPreorderReadyDate(from: Date = new Date()): string {
  return addDaysToDate(wibDate(from), PREORDER_CUSTOMER_DAYS);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
/** "2027-01-12" → "12 Jan 2027". */
export function formatReadyDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : iso;
}

export type WebPreorderLine = { productId: string; name: string; color?: string | null; size?: string | null; quantity: number };
export type WebPreorderCheck = { ok: true } | { ok: false; status: number; code: string; error: string };

/**
 * Aturan server untuk baris PO dari checkout website. MURNI: stok efektif dan data produk diberikan
 * pemanggil (dibaca dari database), jadi bisa diuji tanpa database.
 *  - `stock`: peta kunci varian (`variantKey`) → stok efektif; kunci yang tidak ada = varian tidak ditemukan.
 *  - `productOf`: produk (nama + kategori + kain) dari database untuk id tertentu.
 */
export function validateWebPreorderLines(input: {
  lines: WebPreorderLine[];
  consent: unknown;
  paymentType: string;
  stock: Map<string, number>;
  productOf: (productId: string) => { name?: unknown; category?: unknown; kain?: unknown } | undefined;
}): WebPreorderCheck {
  const { lines, consent, paymentType, stock, productOf } = input;
  if (lines.length === 0) return { ok: true };
  if (consent !== true) return { ok: false, status: 400, code: "preorder_consent", error: WEB_PO_CONSENT_MESSAGE };
  if (paymentType === "cod") return { ok: false, status: 400, code: "preorder_no_cod", error: WEB_PO_NO_COD_MESSAGE };
  for (const line of lines) {
    if (!isWebPreorderProduct(productOf(line.productId))) {
      return { ok: false, status: 400, code: "preorder_not_allowed", error: `"${line.name}" tidak tersedia untuk Pre-Order.` };
    }
    if (!line.color || !line.size || line.color === "-") {
      return { ok: false, status: 400, code: "preorder_size", error: `Pilih ukuran untuk "${line.name}" dulu.` };
    }
    const key = variantKey({ product_id: line.productId, color: line.color, size: line.size });
    if (!stock.has(key)) {
      return { ok: false, status: 400, code: "preorder_variant_missing", error: `Ukuran "${line.size}" untuk "${line.name}" tidak ditemukan.` };
    }
    if ((stock.get(key) ?? 0) > 0) {
      return { ok: false, status: 409, code: "preorder_in_stock", error: WEB_PO_IN_STOCK_MESSAGE };
    }
    if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > WEB_PO_MAX_QTY) {
      return { ok: false, status: 400, code: "preorder_qty", error: `Pre-Order maksimal ${WEB_PO_MAX_QTY} pcs per item.` };
    }
  }
  return { ok: true };
}
