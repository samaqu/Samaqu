import { createHash } from "node:crypto";

const teks = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();

/** Sidik isi PDF produksi satu PO (server saja): barang PO, deadline, catatan. Dipakai untuk tahu apakah perlu cetak ulang. */
export function produksiKey(order: { preorder_deadline?: unknown; shipping_notes?: unknown }, items: Record<string, unknown>[]): string {
  const barang = (items || [])
    .filter((i) => i.is_preorder_item !== false)
    .map((i) => [teks(i.product_name), teks(i.series), teks(i.kain), teks(i.color) || "default", teks(i.size), Number(i.quantity) || 0].join("|"))
    .sort();
  return createHash("sha1").update(JSON.stringify([teks(order.preorder_deadline).slice(0, 10), teks(order.shipping_notes), barang])).digest("hex");
}
