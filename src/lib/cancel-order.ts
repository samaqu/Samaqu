import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { cancelOrder } from "@/lib/jnt";
import { notifyAdminOrderCancelled, notifyCustomerOrderCancelled } from "@/lib/fonnte";
import { claimOrderNotification } from "@/lib/order-notify";
import { syncCommissionStatus } from "@/lib/affiliate/commission";
import { claimResellerNotification, notifyResellerOrderCancelled } from "@/lib/reseller/notify";
import { refundResellerOnCancel } from "@/lib/reseller/refund";
import { revertLeadOnOrderCancelled } from "@/lib/ops-lead-sync";
import { isPotongPanjangLine } from "@/lib/layanan";
import { PREORDER_CANCEL_NEEDS_REASON_MESSAGE, isPreorderCancelRemark } from "@/lib/preorder";
import { isCustomCourier } from "@/lib/custom-courier";

/**
 * Satu jalur pembatalan pesanan untuk semua pemanggil: customer (`/api/orders/cancel`),
 * admin (tombol "Batalkan di J&T" dan chip status `dibatalkan` di `/api/admin/orders`),
 * serta cron auto-cancel (`/api/cron/auto-cancel`).
 *
 * Urutannya sengaja begini: resi di-void dulu di J&T, baru status pesanan jadi `dibatalkan`.
 * Kalau J&T menolak, status tidak diubah supaya resi aktif tidak tertinggal di belakang
 * pesanan yang sudah dianggap batal.
 */

export interface CancelableOrder {
  id: string;
  order_number: string;
  status: string;
  awb_no: string | null;
  jnt_order_id: string | null;
  /** Kolom `orders.stock_reserved` — true kalau pesanan ini sudah memotong stok. */
  stock_reserved?: boolean | null;
  /**
   * Kolom `orders.promo_bonus_given` — true kalau pesanan ini mendapat bonus Cover Hanger.
   * Pembatalan mengembalikan kuota promo +1 (kolom ini juga yang mencegah pengembalian dobel).
   */
  promo_bonus_given?: boolean | null;
  /** Dipakai notifikasi pembatalan (WhatsApp customer + admin). */
  customer_name?: string | null;
  customer_whatsapp?: string | null;
  /**
   * Pesanan reseller (dropship). Kalau tidak diisi pemanggil, nilainya
   * dibaca dari database — perilaku pesanan non-reseller tidak berubah.
   */
  reseller_id?: string | null;
  /** Potongan saldo yang harus dikembalikan saat pesanan reseller dibatalkan. */
  reseller_balance_deduction?: number | null;
  /**
   * Penanda pre-order. Kalau tidak diisi pemanggil, dibaca dari database. PO hanya boleh dibatalkan
   * dengan alasan dari `parsePreorderCancelReason`, dan customer TIDAK dikirimi WA "pesanan dibatalkan"
   * otomatis (PO memang tidak dibatalkan ke customer; alasan internal seperti "data uji" tidak untuk customer).
   */
  is_preorder?: boolean | null;
  /**
   * Kolom `orders.preorder_ready_at`. Kalau tidak diisi pemanggil, dibaca dari database bersamaan
   * dengan `is_preorder` (lihat di bawah). Dipakai memutuskan baris mana yang stoknya SUDAH
   * dipotong pada pesanan CAMPURAN (ready + PO): selama NULL (PO masih menunggu), hanya baris
   * ready (`order_items.is_preorder_item = false`) yang stoknya dikembalikan; begitu terisi
   * (PO sudah ready), semua baris sudah kepotong jadi semuanya ikut dikembalikan seperti biasa.
   */
  preorder_ready_at?: string | null;
  /**
   * Teks `orders.shipping_method`. Kalau tidak diisi pemanggil, dibaca dari database hanya bila perlu
   * (ada resi tanpa `jnt_order_id`): resi KURIR LAIN diinput manual dan J&T tidak mengenalnya, jadi
   * tidak boleh di-void ke J&T (pembatalan pasti ditolak).
   */
  shipping_method?: string | null;
}

export type CancelOrderResult =
  | { success: true; voidedJnt: boolean; packagingWarning?: boolean }
  | { success: false; stage: "jnt" | "status"; message: string };

/**
 * Stok dikembalikan hanya untuk pesanan yang MEMANG memotong stok. Penandanya kolom
 * `orders.stock_reserved` — diisi `true` saat checkout website maupun Open Order membuat
 * pesanannya. Dulu penandanya cuma awalan nomor pesanan (`SMQ-`), dan itu tidak lagi cukup
 * sekarang Open Order (`CYO-`) juga memotong stok: pesanan CYO LAMA (dibuat sebelum perubahan
 * ini) tidak pernah memotong stok, jadi kalau dibatalkan stoknya jangan sampai bertambah.
 */
const hasStockReservation = (order: CancelableOrder) => order.stock_reserved === true;

/** Awal teks alasan batal otomatis cron untuk pesanan belum dibayar 24 jam (lihat api/cron/auto-cancel). */
export const UNPAID_AUTO_CANCEL_REMARK_PREFIX = "Dibatalkan otomatis (belum dibayar";

export async function cancelOrderCompletely(
  order: CancelableOrder,
  remark: string
): Promise<CancelOrderResult> {
  const supabase = getSupabaseAdmin();
  let cancelId = order.jnt_order_id || order.awb_no;
  if (cancelId && !order.jnt_order_id) {
    let method = order.shipping_method;
    if (method === undefined) {
      try {
        const { data: row } = await supabase.from("orders").select("shipping_method").eq("id", order.id).maybeSingle();
        method = (row as { shipping_method?: string | null } | null)?.shipping_method ?? null;
      } catch {
        // Gagal dibaca: perilaku lama (anggap resi J&T) — kalau ternyata bukan, J&T menolak dengan aman.
        method = null;
      }
    }
    if (isCustomCourier(method)) cancelId = null;
  }

  // Pre-order: penjaga pusat. Pemanggil yang tidak menyebut penandanya dicek ke database; kalau
  // gagal dibaca dianggap bukan PO (perilaku pesanan reguler tidak berubah).
  let isPreorderOrder = order.is_preorder === true;
  let preorderReadyAt = order.preorder_ready_at ?? null;
  if (order.is_preorder === undefined || order.preorder_ready_at === undefined) {
    try {
      const { data: flag } = await supabase
        .from("orders")
        .select("is_preorder, preorder_ready_at")
        .eq("id", order.id)
        .maybeSingle();
      const row = flag as { is_preorder?: boolean | null; preorder_ready_at?: string | null } | null;
      if (order.is_preorder === undefined) isPreorderOrder = row?.is_preorder === true;
      if (order.preorder_ready_at === undefined) preorderReadyAt = row?.preorder_ready_at ?? null;
    } catch {
      if (order.is_preorder === undefined) isPreorderOrder = false;
      if (order.preorder_ready_at === undefined) preorderReadyAt = null;
    }
  }
  // Pengecualian: cron auto-cancel hanya memproses pesanan yang BELUM DIBAYAR 24 jam, jadi PO web yang
  // tidak pernah dibayar boleh batal otomatis tanpa alasan dari admin (tidak ada uang customer di sana).
  const isUnpaidAutoCancel = String(remark ?? "").startsWith(UNPAID_AUTO_CANCEL_REMARK_PREFIX);
  if (isPreorderOrder && !isPreorderCancelRemark(remark) && !isUnpaidAutoCancel) {
    return { success: false, stage: "status", message: PREORDER_CANCEL_NEEDS_REASON_MESSAGE };
  }

  if (cancelId) {
    const result = await cancelOrder({ orderId: cancelId, remark });
    // Resi manual (HBO / diinput tangan) hanya menyimpan nomor resi, TANPA `jnt_order_id`: J&T tidak
    // punya "orderid" dari sistem ini, jadi API void pasti menjawab "Orderid tidak ada". Pembatalan
    // pesanan tetap boleh lanjut (stok kembali); resinya harus dibatalkan manual di aplikasi/agen J&T.
    const reason = String(result.raw?.detail?.[0]?.reason || result.raw?.desc || "");
    if (!result.success && !order.jnt_order_id && /orderid\s*tidak\s*ada/i.test(reason)) {
      console.warn("[CANCEL] Resi manual tidak dikenal API J&T, lanjut batalkan pesanan tanpa void:", order.order_number, cancelId);
      cancelId = null;
    } else if (!result.success) {
      console.error("[CANCEL] J&T void failed:", order.order_number, result.raw);
      // `desc` J&T cuma berbunyi "Request berhasil" walau ditolaknya di `detail[].reason`,
      // jadi alasan aslinya yang dipakai sebagai pesan error.
      return {
        success: false,
        stage: "jnt",
        message:
          result.raw?.detail?.[0]?.reason ||
          result.raw?.desc ||
          "Gagal membatalkan pengiriman di J&T",
      };
    }
    if (cancelId) console.log("[CANCEL] J&T voided:", order.order_number, cancelId);
  }

  if (hasStockReservation(order)) {
    const { data: items } = await supabase
      .from("order_items")
      .select("product_id, product_name, color, size, quantity, is_preorder_item")
      .eq("order_id", order.id);

    // PO masih menunggu (preorder_ready_at null): baris PO (`is_preorder_item = true`) BELUM
    // pernah dipotong stoknya (lihat alur create di transaksi/route.ts), jadi tidak boleh ikut
    // "dikembalikan" — hanya baris ready yang stoknya benar-benar sudah dipotong. Begitu PO sudah
    // ready, semua baris sudah kepotong sehingga semuanya ikut dikembalikan seperti biasa.
    const restored = (items ?? []).filter(
      (item) =>
        item.product_id &&
        item.color &&
        item.size &&
        Number(item.quantity) > 0 &&
        // Baris layanan tidak punya stok, jadi tidak ikut dikembalikan.
        !isPotongPanjangLine(item) &&
        (item.is_preorder_item !== true || preorderReadyAt != null)
    );

    for (const item of restored) {
      // `ref_id = order.id` supaya komponen (box kabak) ikut dikembalikan sebesar yang
      // benar-benar dulu terpotong untuk order ini. Order lama tanpa baris komponen → 0.
      const { error: restoreError } = await supabase.rpc("samaqu_restore_stock", {
        p_product_id: item.product_id,
        p_color: item.color,
        p_size: item.size,
        p_qty: item.quantity,
        p_ref_type: "component",
        p_ref_id: order.id,
      });
      if (restoreError) {
        console.error("[CANCEL] Rollback stok gagal:", { orderId: order.id, item, message: restoreError.message });
      }
    }

    // Pengembalian stok DICATAT sebagai baris "Barang Masuk" (menu Produk → tab Barang Masuk)
    // supaya pergerakan stok terlihat, bukan cuma berubah diam-diam. `source = "batal"`
    // membedakannya dari penerimaan produksi/manual dan `notes` menyebut nomor pesanannya.
    // Kalau pencatatan gagal, pembatalan TETAP dianggap sukses (stok sudah kembali) — hanya
    // dicatat di log server, tidak menggagalkan aksi yang sudah tersimpan.
    if (restored.length > 0) {
      const ids = [...new Set(restored.map((r) => String(r.product_id)))];
      const { data: products } = await supabase.from("products").select("id, name, sku").in("id", ids);
      const byId = new Map((products ?? []).map((p) => [String(p.id), p]));
      // Tanggal WIB (bukan UTC) supaya barisnya tidak jatuh ke tanggal sebelumnya.
      const tanggalWib = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
      const { error: stockInError } = await supabase.from("stock_in").insert(
        restored.map((r) => ({
          date: tanggalWib,
          product_id: r.product_id,
          product_name: byId.get(String(r.product_id))?.name || r.product_name || "",
          sku: byId.get(String(r.product_id))?.sku || "",
          variant_color: r.color,
          variant_size: r.size,
          qty: Number(r.quantity),
          cost_per_unit: 0,
          notes: `Pengembalian stok — pesanan ${order.order_number} dibatalkan`,
          source: "batal",
        }))
      );
      if (stockInError) console.error("[CANCEL] gagal mencatat barang masuk:", order.order_number, stockInError);
    }
  }

  // ── Kuota bonus promo Free Cover Hanger ──
  // Stok bonus sudah dikembalikan lewat `samaqu_restore_stock` di atas (baris bonus ikut
  // tercatat di `order_items`). Yang belum: kuota promo. `orders.promo_bonus_given` memastikan
  // kuota hanya dikembalikan SEKALI untuk pesanan yang memang pernah mendapat bonus.
  if (order.promo_bonus_given === true) {
    const { error: quotaError } = await supabase.rpc("samaqu_restore_promo_quota");
    if (quotaError) {
      // Sama seperti pencatatan stok: pembatalan tetap dianggap sukses, cukup dicatat di log.
      console.error("[CANCEL] gagal mengembalikan kuota promo:", order.order_number, quotaError);
    }
  }

  // Packaging hanya dikembalikan kalau pesanan belum dikirim. Setelah dikirim,
  // kemasan dianggap sudah terpakai dan tidak ada retur otomatis.
  let packagingWarning = false;
  if (order.status !== "dikirim" && order.status !== "selesai") {
    try {
      await supabase.rpc("production_return_order_packaging", {
        p_order_id: order.id,
        p_reason: remark,
        p_actor: "cancel-order",
      });
    } catch (e) {
      packagingWarning = true;
      console.error("[CANCEL] Gagal retur packaging:", order.order_number, e);
    }
  }

  // Tabel `orders` tidak punya trigger yang mengisi jam pembatalan, jadi jamnya ditulis sendiri:
  // linimasa "Pesanan dibatalkan" (strukSteps) membacanya. Dua kolom ditulis — `cancelled_at`
  // (jam batal yang sebenarnya, akurat) dan `updated_at` (dipakai baris lama, lihat `waktuBatal`
  // di src/lib/akun-format.ts).
  //
  // Kolom `cancelled_at` datang dari `supabase/migrations/20261011_order_cancelled_at.sql` yang
  // dijalankan manual di SQL Editor Supabase. Selama SQL itu belum dijalankan, update diulang
  // tanpa kolom tersebut supaya pembatalan tetap jalan — jam batalnya jatuh ke `updated_at`.
  const cancelledAt = new Date().toISOString();
  // Penanda void hanya ditulis kalau resi benar-benar di-void (`cancelId` ada). `awb_no` sengaja
  // TIDAK dikosongkan: nomornya tetap jejak audit, dan yang membedakan resi mati dari resi aktif
  // adalah kolom ini (dipakai guard label di /admin/label/<no-pesanan>).
  type CancelUpdate = {
    status: string;
    updated_at: string;
    cancelled_at?: string;
    /** Alasan batal — disimpan supaya riwayat pelanggan bisa menjelaskan sebabnya. */
    cancel_reason?: string | null;
    jnt_void_status?: string;
    jnt_voided_at?: string;
  };
  const payload: CancelUpdate = {
    status: "dibatalkan",
    updated_at: cancelledAt,
    cancelled_at: cancelledAt,
    cancel_reason: String(remark || "").trim() || null,
    ...(cancelId ? { jnt_void_status: "voided", jnt_voided_at: cancelledAt } : {}),
  };

  let { error } = await supabase.from("orders").update(payload).eq("id", order.id);

  // Kolom-kolom baru datang dari SQL yang dijalankan manual di Supabase. Selama belum ada,
  // PostgREST menolak SELURUH update — buang kolom yang disebut pesannya lalu ulangi, supaya
  // pembatalan tetap jalan dan hanya penandanya yang belum tersimpan.
  while (error) {
    const missing = (["jnt_void_status", "jnt_voided_at", "cancelled_at", "cancel_reason"] as const).find((k) =>
      error!.message.includes(k)
    );
    if (!missing) break;
    console.warn(
      `[CANCEL] orders.${missing} belum ada (SQL-nya belum dijalankan), mengulang tanpa kolom itu:`,
      error.message
    );
    delete payload[missing];
    ({ error } = await supabase.from("orders").update(payload).eq("id", order.id));
  }

  if (error) {
    console.error("[CANCEL] Status update error:", order.order_number, error);
    return { success: false, stage: "status", message: "Gagal memperbarui status pesanan" };
  }

  console.log("[CANCEL] Order cancelled:", order.order_number);

  // Lead yang closing karena pesanan ini dikembalikan ke Belum Closing (nominal dikosongkan).
  // Hanya menyentuh lead yang `order_id`-nya pesanan ini DAN masih `closing`; lead yang sudah
  // diubah manual tidak diganggu. Gagal di sini tidak membatalkan pembatalan.
  try {
    await revertLeadOnOrderCancelled(supabase, order.id);
  } catch (e) {
    console.error("[CANCEL] Gagal mengembalikan lead:", e);
  }

  // Komisi affiliate: pesanan batal → komisi dibatalkan/reversal (audit trail tetap tersimpan).
  // Status pesanan tidak diubah oleh modul ini — hanya baris komisi yang diselaraskan.
  try {
    await syncCommissionStatus(supabase, order.id, { actor: "cancel-order" });
  } catch (e) {
    console.error("[CANCEL] Gagal menyelaraskan komisi affiliate:", e);
  }

  // ── Pesanan reseller: saldo kembali + notif ke RESELLER (bukan customer akhir) ──
  // Pemanggil tidak selalu men-select kolom reseller; baca sekali dari database
  // supaya perilaku pemanggil lama tidak perlu diubah.
  let resellerId = order.reseller_id ?? null;
  let resellerDeduction = Math.round(Number(order.reseller_balance_deduction) || 0);
  if (order.reseller_id === undefined) {
    const { data: resellerOrder } = await supabase
      .from("orders")
      .select("reseller_id, reseller_balance_deduction")
      .eq("id", order.id)
      .maybeSingle();
    resellerId = (resellerOrder?.reseller_id as string | null) ?? null;
    resellerDeduction = Math.round(Number(resellerOrder?.reseller_balance_deduction) || 0);
  }

  if (resellerId) {
    // Yang dikembalikan bukan cuma potongan saldo: kalau sebagian atau seluruh pesanan
    // dibayar lewat "bayar kekurangan" (transfer) dan sudah lunas, uang itu juga harus
    // kembali. Satu baris ledger `order_refund` per pesanan; UNIQUE(type, reference)
    // membuatnya idempoten walau pembatalan dipanggil berulang dari jalur berbeda.
    // Refund dilakukan SETELAH status tersimpan.
    await refundResellerOnCancel(supabase, {
      resellerId,
      orderId: order.id,
      orderNumber: order.order_number,
      balanceDeduction: resellerDeduction,
      actor: "cancel-order",
    });

    // Klaim admin memakai kolom lama (`cancelled_notified_at`); klaim reseller
    // memakai tabel reseller_notifications — dua pesan berbeda, dua klaim.
    const [adminClaimed, resellerClaimed] = await Promise.all([
      claimOrderNotification(order.id, "cancelled"),
      claimResellerNotification("order_cancelled", order.id),
    ]);
    await Promise.allSettled([
      ...(resellerClaimed
        ? [notifyResellerOrderCancelled(resellerId, order.order_number, remark)]
        : []),
      ...(adminClaimed
        ? [
            notifyAdminOrderCancelled({
              orderNumber: order.order_number,
              customerName: order.customer_name ?? null,
              reason: remark,
            }),
          ]
        : []),
    ]);
  } else if (isPreorderOrder) {
    // PO: hanya admin yang dikabari. Customer tidak dikirimi WA "pesanan dibatalkan" otomatis.
    if (await claimOrderNotification(order.id, "cancelled")) {
      await Promise.allSettled([
        notifyAdminOrderCancelled({
          orderNumber: order.order_number,
          customerName: order.customer_name ?? null,
          reason: remark,
        }),
      ]);
    }
  } else if (await claimOrderNotification(order.id, "cancelled")) {
    // Jalur lama (customer + admin) — perilaku tidak berubah untuk non-reseller.
    await Promise.allSettled([
      notifyCustomerOrderCancelled({
        orderNumber: order.order_number,
        customerName: order.customer_name || "",
        customerWhatsapp: order.customer_whatsapp || "",
        reason: remark,
      }),
      notifyAdminOrderCancelled({
        orderNumber: order.order_number,
        customerName: order.customer_name ?? null,
        reason: remark,
      }),
    ]);
  }

  return { success: true, voidedJnt: !!cancelId, packagingWarning };
}
