import type { SupabaseClient } from "@supabase/supabase-js";
import { activationLinkIfPending } from "@/lib/customer-activation";
import { notifyCustomerAccountVideo, notifyCustomerOrderPaid, notifyCustomerPreorderPaid, type OrderPaidNotification } from "@/lib/fonnte";
import { normalizePreorderEstimate } from "@/lib/preorder";

/** Hanya untuk pembeli yang belum pernah membuat password. Gagal = dicatat saja, WA pembayaran tetap dianggap terkirim. */
async function kirimVideoAkun(whatsapp: string, preorder: boolean): Promise<void> {
  try {
    const url = await activationLinkIfPending(whatsapp);
    if (url && !(await notifyCustomerAccountVideo(whatsapp, url, preorder))) console.error("[PEMBAYARAN] video akun tidak terkirim");
  } catch (error) {
    console.error("[PEMBAYARAN] video akun gagal:", error instanceof Error ? error.message : error);
  }
}

/**
 * Satu pintu WA "pembayaran diterima" (verifikasi admin dan webhook pembayaran): Pre-Order mendapat pesan sendiri yang
 * menyebut barang dan estimasi, pesanan biasa memakai pesan lama. Data PO gagal dibaca = pesan lama, WA tetap terkirim.
 */
export async function kabariPembayaranDiterima(admin: SupabaseClient, orderId: string, dasar: OrderPaidNotification): Promise<boolean> {
  const { data, error } = await admin
    .from("orders")
    .select("is_preorder, preorder_estimate, order_items(product_name, series, kain, color, size, quantity, price)")
    .eq("id", orderId)
    .maybeSingle();
  if (error) console.error("[PEMBAYARAN] data pre-order gagal dibaca, memakai pesan biasa:", dasar.orderNumber, error.message);
  const terkirim = !data?.is_preorder ? await notifyCustomerOrderPaid(dasar) : await notifyCustomerPreorderPaid({
    ...dasar,
    items: (data.order_items || []).map((item) => ({
      name: item.product_name,
      series: item.series,
      kain: item.kain,
      color: item.color,
      size: item.size,
      quantity: item.quantity,
      price: item.price,
    })),
    estimate: normalizePreorderEstimate(data.preorder_estimate),
  });
  if (terkirim) await kirimVideoAkun(dasar.customerWhatsapp, data?.is_preorder === true);
  return terkirim;
}
