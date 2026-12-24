import type { DemandLine } from "@/lib/preorder";

/**
 * Panel "Barang datang" di menu Pre-Order: aturan murni (tanpa React, tanpa jaringan).
 *
 * Satu baris = satu KOLAM STOK (series yang berbagi stok digabung, stoknya dihitung sekali),
 * sama seperti tabel kebutuhan barang. Isian barang masuk memakai varian pertama di kolam itu;
 * RPC `samaqu_stock_in_batch` yang mengarahkannya ke produk induk.
 */

export type RestockRow = {
  pool: string;
  name: string;
  series: string[];
  color: string;
  size: string;
  /** Total qty yang dibutuhkan semua PO yang menunggu. */
  need: number;
  /** Stok efektif sekarang. */
  stock: number;
  /** Kurang berapa (0 = sudah cukup). */
  short: number;
  /** Varian yang dikirim ke barang masuk. */
  product_id: string;
};

export type RestockLine = DemandLine & { product_id?: string };

const SIZE_ORDER = ["XS", "S", "M", "L", "XL", "XXL", "3XL"];
export const sizeRank = (s: string) => SIZE_ORDER.indexOf(s) + 1 || SIZE_ORDER.length + 1;

export function restockRows(lines: RestockLine[]): RestockRow[] {
  const rows = new Map<string, RestockRow>();
  for (const line of lines || []) {
    const row = rows.get(line.pool);
    const need = Math.max(0, Math.round(Number(line.needed) || 0));
    if (row) {
      row.need += need;
      if (line.series && !row.series.includes(line.series)) row.series.push(line.series);
      continue;
    }
    rows.set(line.pool, {
      pool: line.pool,
      name: line.product_name,
      series: line.series ? [line.series] : [],
      color: line.color,
      size: String(line.size || "").toUpperCase(),
      need,
      stock: Math.max(0, Math.round(Number(line.stock) || 0)),
      short: 0,
      product_id: String(line.product_id || line.poolProduct || ""),
    });
  }
  const list = [...rows.values()].map((row) => ({ ...row, short: Math.max(0, row.need - row.stock) }));
  return list.sort(
    (a, b) => b.short - a.short || a.name.localeCompare(b.name) || a.color.localeCompare(b.color) || sizeRank(a.size) - sizeRank(b.size),
  );
}

/** Isian awal: persis sebesar kekurangan. */
export function defaultIncoming(rows: RestockRow[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const row of rows) out[row.pool] = row.short;
  return out;
}

export function clampQty(value: unknown): number {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(n, 9999);
}

/** Stok sesudah barang datang + sisa kurang. */
export function afterArrival(row: RestockRow, incoming: unknown) {
  const qty = clampQty(incoming);
  const stockAfter = row.stock + qty;
  return { qty, stockAfter, stillShort: Math.max(0, row.need - stockAfter) };
}

/** Baris barang masuk yang dikirim ke /api/ops/stock-in (qty 0 dilewati; total_price 0 = HPP tidak disentuh). */
export function stockInItems(rows: RestockRow[], incoming: Record<string, number>) {
  return rows
    .map((row) => ({ row, qty: clampQty(incoming[row.pool]) }))
    .filter(({ qty }) => qty > 0)
    .map(({ row, qty }) => ({
      product_id: row.product_id,
      variant_color: row.color || "default",
      variant_size: row.size,
      qty,
      total_price: 0,
    }));
}
