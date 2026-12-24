import { isCustomCourier } from "@/lib/custom-courier";
import { isGosend } from "@/lib/gosend";
import { jntServiceCodeFromShippingMethod } from "@/lib/jnt/layanan";
import { orderStage, type StageSource } from "@/lib/order-flow";

/** Baris pesanan dari `GET /api/ops/transaksi` (hanya kolom yang dipakai di sini). */
export interface PesananResi extends StageSource {
  awb_no?: string | null;
  shipping_method?: string | null;
  preorder_waiting?: boolean;
  dp_pending?: boolean;
  shipping_pending?: boolean;
  extra_balance_due?: number | null;
}

/**
 * Kenapa pesanan di antrean "Belum di packing" tidak bisa ikut buat resi massal. "" = bisa.
 * `null` = bukan antrean packing sama sekali. Pesanan yang direfund penuh disaring pemanggil.
 */
export function alasanTidakMassal(order: PesananResi): string | null {
  if (order.status !== "diproses" || order.awb_no || orderStage(order) !== "belum_dipacking") return null;
  if (order.preorder_waiting) return "Pre-Order menunggu stok";
  if (order.dp_pending) return "Pre-Order belum lunas";
  if (order.shipping_pending) return "Ongkir belum diisi";
  if (Number(order.extra_balance_due) > 0) return "Masih kurang bayar";
  if (isGosend(order.shipping_method)) return "GoSend, tanpa resi";
  if (isCustomCourier(order.shipping_method)) return "Kurir lain, resi diisi manual";
  if (jntServiceCodeFromShippingMethod(order.shipping_method) === "HBO") return "J&T HBO, resi diisi manual";
  return "";
}

/** Hasil satu panggilan buat resi yang gagal: pasti gagal, atau belum pasti (resi mungkin sudah terbit di J&T). */
export function belumPasti(error: { status?: number; message?: string } | null | undefined): boolean {
  if (/terbit tapi gagal disimpan/i.test(String(error?.message || ""))) return true;
  return !error?.status || error.status >= 500;
}
