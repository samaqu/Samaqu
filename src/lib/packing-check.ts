import { createHash } from "node:crypto";

/**
 * Sidik isi pesanan untuk tanda "Sudah dicek" (server saja). Memuat semua yang dicek admin sebelum resi dibuat: barang,
 * penerima, alamat, catatan, total. Kurir sengaja tidak ikut karena ditulis ulang sistem saat resi terbit.
 */
const teks = (v: unknown) => String(v ?? "").trim();

export function packingKey(order: Record<string, unknown>, items: Record<string, unknown>[]): string {
  const barang = (items || [])
    .map((i) => [teks(i.product_id), teks(i.series), teks(i.kain), teks(i.color) || "default", teks(i.size), Number(i.quantity) || 0].join("|"))
    .sort();
  const kepala = [
    "customer_name",
    "customer_whatsapp",
    "shipping_address",
    "shipping_kecamatan",
    "shipping_city",
    "shipping_province",
    "shipping_postal_code",
    "shipping_notes",
  ].map((k) => teks(order[k]));
  return createHash("sha1").update(JSON.stringify([kepala, Number(order.total) || 0, barang])).digest("hex");
}
