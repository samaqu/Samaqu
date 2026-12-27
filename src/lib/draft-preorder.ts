/**
 * Pre-Order di draft Perlu Review. `payload` memakai kolom yang sama dengan POST /api/ops/transaksi, ditambah
 * `preorder_nominal` (yang benar-benar ditransfer) supaya DP/lunas ikut menyesuaikan saat draft diedit.
 * Murni, diuji di scripts/test-draft-preorder.mts.
 */
import { variantKey } from "@/lib/preorder";

export const isDraftPreorder = (payload: any) => payload?.is_preorder === true;

const totalDraft = (payload: any) =>
  (Array.isArray(payload?.items) ? payload.items : []).reduce((n: number, i: any) => n + (Number(i?.price) || 0) * (Number(i?.quantity) || 0), 0) +
  (Number(payload?.shipping_cost) || 0) -
  (Number(payload?.discount) || 0);

/**
 * Hitung ulang baris PO dan DP dari isi draft terbaru. Baris tetap PO hanya kalau memang bertanda PO DAN stoknya masih kurang;
 * baris ready yang mendadak habis tidak diam-diam jadi PO (gagal saat disetujui dengan pesan stok). Draft biasa tidak disentuh.
 */
export function segarkanPreorder(payload: any, stok: Map<string, number>): { payload: any } | { error: string } {
  if (!isDraftPreorder(payload)) return { payload };
  const items = (payload.items || []).map((i: any) => ({
    ...i,
    is_preorder_item:
      i?.is_preorder_item === true && (i.product_id === "jasa-potong-panjang" || (stok.get(variantKey(i)) ?? 0) < (Number(i.quantity) || 1)),
  }));
  if (!items.some((i: any) => i.is_preorder_item && i.product_id !== "jasa-potong-panjang")) {
    return { error: "Tidak ada lagi barang Pre-Order di draft ini (semua ada stoknya). Tolak draft ini lalu input sebagai transaksi biasa." };
  }
  const next = { ...payload, items };
  delete next.preorder_dp;
  delete next.preorder_dp_amount;
  const nominal = Math.round(Number(payload.preorder_nominal) || 0);
  if (nominal > 0 && nominal < totalDraft(next)) Object.assign(next, { preorder_dp: true, preorder_dp_amount: nominal });
  return { payload: next };
}

/** Ringkasan bayar untuk layar review. */
export function bayarPreorder(payload: any): { dp: number; sisa: number; nominal: number; lebih: number } {
  const total = totalDraft(payload);
  const dp = Math.round(Number(payload?.preorder_dp_amount) || 0);
  const nominal = Math.round(Number(payload?.preorder_nominal) || 0);
  return { dp, sisa: dp ? Math.max(0, total - dp) : 0, nominal, lebih: Math.max(0, nominal - total) };
}
