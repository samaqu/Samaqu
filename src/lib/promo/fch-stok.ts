/** Stok per ukuran di halaman promo Free Cover Hanger. `null` = tidak diketahui (tidak diblokir; server tetap memeriksa). */
import { openOrderVariantFor, type OpenOrderProduct } from "@/lib/open-order-offering";

interface Baris { key?: number; productId: string; color: string; series: string; size: string; quantity: number }

export function stokUkuran(product: OpenOrderProduct | undefined, color: string, series: string | null, size: string): number | null {
  const stok = product ? openOrderVariantFor(product, color, series || null)?.sizeStock?.[size] : undefined;
  return typeof stok === "number" ? stok : null;
}

/** Jumlah yang masih boleh untuk satu baris: stok dikurangi baris lain yang variannya sama. */
export function batasJumlah(lines: Baris[], baris: Omit<Baris, "quantity">, stok: number | null): number {
  if (stok === null) return 99;
  const lain = lines
    .filter((l) => l.key !== baris.key && l.productId === baris.productId && l.color === baris.color && l.series === baris.series && l.size === baris.size)
    .reduce((n, l) => n + l.quantity, 0);
  return Math.max(0, stok - lain);
}
