import { NextRequest, NextResponse } from "next/server";
import { isOpsAdmin, opsActorEmail, unauthorized } from "@/lib/ops-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { cancelOrder } from "@/lib/jnt";
import { isCustomCourier } from "@/lib/custom-courier";

/**
 * Void RESI J&T saja — pesanan TIDAK dibatalkan, stok TIDAK dikembalikan, customer TIDAK dikabari.
 *
 * Untuk kasus resi terbuat padahal paketnya tidak dikirim (mis. customer ambil sendiri / admin
 * tidak sengaja menekan "Buat Resi"). Jalur "Batalkan" yang ada (`cancelOrderCompletely`) selalu ikut
 * membatalkan pesanan dan mengembalikan stok, jadi tidak cocok untuk kasus ini.
 *
 *   POST /api/ops/void-resi  { order_number, dry_run?: boolean, mark_done?: boolean, remark?: string }
 *
 *  - `dry_run: true`  → hanya memeriksa syarat, TIDAK memanggil J&T dan TIDAK menulis apa pun.
 *  - `mark_done: true` → setelah void BERHASIL, status pesanan jadi `selesai` (pesanan diambil sendiri).
 *
 * Syarat (semua harus terpenuhi, kalau tidak ditolak tanpa efek apa pun):
 *  - pesanan punya resi J&T dari API (`jnt_order_id` + `awb_no`), bukan resi manual/HBO/kurir lain;
 *  - resi belum di-void, pesanan belum dibatalkan/dikirim/selesai;
 *  - status pengiriman masih `menunggu_pickup` (belum ada scan kurir).
 * Urutan: void di J&T dulu; kalau J&T menolak, database tidak diubah. `awb_no` tidak dikosongkan
 * (jejak audit, sama seperti jalur batal); penandanya `jnt_void_status = "voided"`.
 */
export async function POST(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();

  try {
    const body = await req.json().catch(() => ({}));
    const orderNumber = String(body?.order_number || "").trim();
    const dryRun = body?.dry_run === true;
    const markDone = body?.mark_done === true;
    const remark = String(body?.remark || "Diambil sendiri, tidak dikirim").trim().slice(0, 30);
    if (!orderNumber) return NextResponse.json({ error: "Nomor pesanan wajib diisi" }, { status: 400 });

    const supabase = getSupabaseAdmin();
    const { data: order, error } = await supabase
      .from("orders")
      .select("id, order_number, status, shipping_status, awb_no, jnt_order_id, jnt_void_status, shipping_method")
      .eq("order_number", orderNumber)
      .maybeSingle();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    if (!order) return NextResponse.json({ error: "Pesanan tidak ditemukan" }, { status: 404 });

    const reject = (message: string) => NextResponse.json({ error: message }, { status: 400 });
    if (!order.awb_no || !order.jnt_order_id) return reject("Pesanan ini tidak punya resi J&T dari API (resi manual/HBO tidak bisa di-void di sini).");
    if (isCustomCourier(order.shipping_method)) return reject("Resi kurir lain tidak bisa di-void ke J&T.");
    if (order.jnt_void_status === "voided") return reject(`Resi ${order.awb_no} sudah di-void.`);
    if (["dibatalkan", "dikirim", "selesai"].includes(String(order.status || ""))) {
      return reject(`Status pesanan "${order.status}": resi tidak di-void dari sini.`);
    }
    if (String(order.shipping_status || "") !== "menunggu_pickup") {
      return reject(`Status pengiriman "${order.shipping_status || "-"}": hanya resi yang masih menunggu pickup yang boleh di-void.`);
    }

    if (dryRun) {
      return NextResponse.json({
        success: true,
        dry_run: true,
        order_number: order.order_number,
        awb_no: order.awb_no,
        will_mark_done: markDone,
      });
    }

    // 1. Void di J&T dulu. Kalau ditolak (mis. sudah dijemput/diproses), database tidak disentuh.
    const result = await cancelOrder({ orderId: order.jnt_order_id || order.awb_no, remark });
    if (!result.success) {
      const reason = result.raw?.detail?.[0]?.reason || result.raw?.desc || "Gagal membatalkan resi di J&T";
      console.error("[OPS] void-resi ditolak J&T:", order.order_number, result.raw);
      return NextResponse.json({ error: `J&T menolak void: ${reason}` }, { status: 400 });
    }

    // 2. Tandai resi mati. Status pesanan hanya berubah kalau diminta (`mark_done`).
    const now = new Date().toISOString();
    const payload: Record<string, unknown> = {
      jnt_void_status: "voided",
      jnt_voided_at: now,
      updated_at: now,
      ...(markDone ? { status: "selesai", shipping_status: "selesai" } : {}),
    };
    let { error: updError } = await supabase.from("orders").update(payload).eq("id", order.id);
    // Kolom penanda void datang dari SQL manual; kalau belum ada, ulangi tanpa kolom itu (void di J&T sudah terjadi).
    while (updError) {
      const missing = (["jnt_void_status", "jnt_voided_at"] as const).find((k) => updError!.message.includes(k));
      if (!missing || !(missing in payload)) break;
      delete payload[missing];
      ({ error: updError } = await supabase.from("orders").update(payload).eq("id", order.id));
    }
    if (updError) {
      console.error("[OPS] void-resi: J&T sudah di-void tapi gagal menulis database:", order.order_number, updError);
      return NextResponse.json(
        { error: "Resi sudah di-void di J&T, tapi gagal memperbarui data pesanan. Jangan ulangi; hubungi developer.", voided: true },
        { status: 500 },
      );
    }

    console.log("[OPS] void-resi:", order.order_number, order.awb_no, "oleh", await opsActorEmail(req), markDone ? "(selesai)" : "");
    return NextResponse.json({ success: true, order_number: order.order_number, awb_no: order.awb_no, status: markDone ? "selesai" : order.status });
  } catch (err) {
    console.error("[OPS] void-resi:", err);
    return NextResponse.json({ error: "Gagal void resi. Coba lagi." }, { status: 500 });
  }
}
