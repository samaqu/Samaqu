import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { isOpsAdmin, opsIdentity, unauthorized } from "@/lib/ops-auth";
import { isPreorderDpPending, parseEditedPreorderDp, preorderBalanceDue, preorderDemand, variantKey } from "@/lib/preorder";
import { notifyCustomerPreorderDpUpdated } from "@/lib/fonnte";
import {
  isServiceLine,
  loadWaitingPreorders,
  markPreorderReady,
  planWaitingPreorders,
  type WaitingPreorder,
} from "@/lib/preorder-server";

/**
 * Menu "Pre-Order": ringkasan antrean PO dan tombol "stok sudah ready".
 *
 * - GET  : PO yang menunggu stok, kebutuhan per produk/warna/ukuran vs stok saat ini, dan rencana
 *          alokasi urut siapa transfer duluan (FIFO).
 * - POST : `{ action: "ready", order_number }` satu PO, atau `{ action: "ready_all" }` semua PO yang
 *          stoknya cukup, urut siapa transfer duluan. PO yang stoknya belum cukup DILEWATI tanpa
 *          menghalangi PO lain. Satu PO diproses seluruhnya (semua item dikirim bersamaan) atau tidak sama sekali.
 *
 * Tidak ada WA di sini: customer sudah dikabari saat PO dicatat. Resi tetap dibuat manual lewat alur reguler.
 */

const bad = (message: string, status = 400) => NextResponse.json({ error: message }, { status });

export async function GET(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();
  try {
    const admin = getSupabaseAdmin();
    const { waiting, stock, plan } = await planWaitingPreorders(admin);

    const readyIds = new Set(plan.ready.map((order) => order.id));
    const shortById = new Map(plan.skipped.map((entry) => [entry.order.id, entry.short]));

    const demand = preorderDemand(waiting, isServiceLine);
    const productIds = [...new Set(demand.map((row) => row.product_id))];
    const { data: products } = productIds.length
      ? await admin.from("products").select("id, name, series").in("id", productIds)
      : { data: [] as any[] };
    const nameOf = new Map((products || []).map((p: any) => [String(p.id), { name: String(p.name || ""), series: p.series ?? null }]));

    // Kolam stok tiap varian: series tertentu meminjam stok series dasar.
    const { data: poolRows, error: poolError } = productIds.length
      ? await admin.from("product_variant_stock").select("product_id, color, size, base_product_id, base_size").in("product_id", productIds)
      : { data: [] as any[], error: null };
    if (poolError) throw new Error(poolError.message);
    const poolOf = new Map((poolRows || []).map((v: any) => [variantKey(v), v]));

    return NextResponse.json({
      waiting_count: waiting.length,
      ready_now_count: plan.ready.length,
      orders: waiting.map((order) => ({
        id: order.id,
        order_number: order.order_number,
        created_at: order.created_at,
        customer_name: order.customer_name,
        preorder_estimate: order.preorder_estimate,
        can_ready: readyIds.has(order.id),
        short: (shortById.get(order.id) || []).map((entry) => ({ ...entry })),
      })),
      demand: demand.map((row) => ({
        ...row,
        product_name: nameOf.get(row.product_id)?.name || row.product_id,
        series: nameOf.get(row.product_id)?.series ?? null,
        stock: stock.get(variantKey(row)) ?? 0,
        poolProduct: poolOf.get(variantKey(row))?.base_product_id || row.product_id,
        pool: variantKey({
          product_id: poolOf.get(variantKey(row))?.base_product_id || row.product_id,
          color: row.color,
          size: poolOf.get(variantKey(row))?.base_size || row.size,
        }),
      })),
    });
  } catch (e) {
    console.error("[OPS] preorder GET:", e);
    return NextResponse.json({ error: "Gagal memuat antrean pre-order" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();
  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || "").trim();
    const admin = getSupabaseAdmin();
    const actor = String((await opsIdentity(req))?.email || "ops");

    if (action === "ready") {
      const orderNumber = String(body?.order_number || "").trim();
      if (!orderNumber) return bad("Nomor pesanan wajib diisi");
      const waiting = await loadWaitingPreorders(admin);
      const order = waiting.find((entry) => entry.order_number === orderNumber);
      if (!order) return bad("Pre-order ini tidak sedang menunggu stok (sudah ready, dibatalkan, atau bukan pre-order).");
      const result = await markPreorderReady(admin, order);
      if (!result.ok) return bad(result.message);
      console.log("[PREORDER] ready:", orderNumber, "oleh", actor);
      return NextResponse.json({ ok: true, order_number: orderNumber });
    }

    // Catat pelunasan sisa DP: tidak ada uang yang diproses sistem, hanya mencatat bahwa sisanya sudah
    // dibayar (diterima admin di luar sistem). Sesudah ini resi/kirim dibuka. Aman terhadap dobel
    // klik: penulisan bersyarat (`preorder_settled_at is null`).
    if (action === "settle") {
      const orderNumber = String(body?.order_number || "").trim();
      if (!orderNumber) return bad("Nomor pesanan wajib diisi");
      const { data: order, error: readError } = await admin
        .from("orders")
        .select("id, order_number, status, total, is_preorder, preorder_dp_amount, preorder_settled_at")
        .eq("order_number", orderNumber)
        .maybeSingle();
      if (readError) return bad("Gagal membaca pesanan", 500);
      if (!order) return bad("Pesanan tidak ditemukan", 404);
      if (!isPreorderDpPending(order as any)) {
        return bad("Pre-order ini tidak punya sisa DP yang menunggu pelunasan (sudah lunas, dibatalkan, atau bukan pre-order ber-DP).");
      }
      // Sisa dihitung SEBELUM menulis: itulah nominal yang dicatat sebagai sudah dibayar.
      const balance = preorderBalanceDue(order as any);
      const now = new Date().toISOString();
      const { data: updated, error: writeError } = await admin
        .from("orders")
        .update({ preorder_settled_at: now, updated_at: now })
        .eq("id", (order as any).id)
        .eq("is_preorder", true)
        .is("preorder_settled_at", null)
        .neq("status", "dibatalkan")
        .select("id");
      if (writeError) {
        console.error("[PREORDER] settle gagal:", orderNumber, writeError.message);
        return bad("Gagal mencatat pelunasan. Coba lagi.", 500);
      }
      if (!updated || updated.length === 0) return bad("Pelunasan pre-order ini sudah dicatat sebelumnya.");
      console.log("[PREORDER] settle:", orderNumber, "sisa", balance, "oleh", actor);
      return NextResponse.json({ ok: true, order_number: orderNumber, balance_paid: balance });
    }

    // Koreksi nominal DP (salah ketik saat dicatat). Hanya PO ber-DP yang sisanya belum lunas; penulisan
    // bersyarat supaya tidak menimpa PO yang barusan dilunasi/dibatalkan. Uang tidak diurus sistem.
    if (action === "set_dp") {
      const orderNumber = String(body?.order_number || "").trim();
      if (!orderNumber) return bad("Nomor pesanan wajib diisi");
      const { data: order, error: readError } = await admin
        .from("orders")
        .select("id, order_number, status, total, is_preorder, preorder_dp_amount, preorder_settled_at")
        .eq("order_number", orderNumber)
        .maybeSingle();
      if (readError) return bad("Gagal membaca pesanan", 500);
      if (!order) return bad("Pesanan tidak ditemukan", 404);
      if (!isPreorderDpPending(order as any)) {
        return bad("DP hanya bisa diubah selama sisanya belum dilunasi (PO ber-DP yang belum lunas dan belum dibatalkan).");
      }
      const parsed = parseEditedPreorderDp(body?.dp_amount, (order as any).total, (order as any).preorder_dp_amount);
      if (!parsed.ok) return bad(parsed.error);
      const { data: updated, error: writeError } = await admin
        .from("orders")
        .update({ preorder_dp_amount: parsed.value, updated_at: new Date().toISOString() })
        .eq("id", (order as any).id)
        .eq("is_preorder", true)
        .is("preorder_settled_at", null)
        .neq("status", "dibatalkan")
        .select("id");
      if (writeError) {
        console.error("[PREORDER] set_dp gagal:", orderNumber, writeError.message);
        return bad("Gagal menyimpan DP. Coba lagi.", 500);
      }
      if (!updated || updated.length === 0) return bad("Pesanan ini baru saja berubah (lunas atau dibatalkan). Muat ulang halaman.");
      const balance = Math.max(0, Math.round(Number((order as any).total) || 0) - parsed.value);
      console.log("[PREORDER] set_dp:", orderNumber, "dari", (order as any).preorder_dp_amount, "ke", parsed.value, "oleh", actor);
      return NextResponse.json({ ok: true, order_number: orderNumber, dp_amount: parsed.value, balance_due: balance });
    }

    // Kirim WA "DP diperbarui" ke pembeli. Selalu memakai nominal terbaru dari database, bukan dari layar.
    if (action === "notify_dp") {
      const orderNumber = String(body?.order_number || "").trim();
      if (!orderNumber) return bad("Nomor pesanan wajib diisi");
      const { data: order, error: readError } = await admin
        .from("orders")
        .select("id, order_number, status, total, is_preorder, preorder_dp_amount, preorder_settled_at, customer_name, customer_whatsapp")
        .eq("order_number", orderNumber)
        .maybeSingle();
      if (readError) return bad("Gagal membaca pesanan", 500);
      if (!order) return bad("Pesanan tidak ditemukan", 404);
      if (!isPreorderDpPending(order as any)) return bad("WA DP hanya untuk PO ber-DP yang sisanya belum lunas.");
      if (!(order as any).customer_whatsapp) return bad("Pesanan ini tidak punya nomor WhatsApp pembeli.");
      const total = Math.round(Number((order as any).total) || 0);
      const dp = Math.round(Number((order as any).preorder_dp_amount) || 0);
      const sent = await notifyCustomerPreorderDpUpdated({
        customerName: (order as any).customer_name,
        customerWhatsapp: (order as any).customer_whatsapp,
        orderNumber,
        total,
        dp,
        balance: Math.max(0, total - dp),
      });
      console.log("[PREORDER] notify_dp:", orderNumber, sent ? "terkirim" : "GAGAL", "oleh", actor);
      if (!sent) return bad("WA gagal terkirim. Cek pengaturan WhatsApp pembeli atau kirim manual lewat tombol Ingatkan Pelunasan.", 502);
      return NextResponse.json({ ok: true, order_number: orderNumber });
    }

    if (action === "ready_all") {
      const { plan } = await planWaitingPreorders(admin);
      const readied: string[] = [];
      const failed: { order_number: string; message: string }[] = [];
      for (const planned of plan.ready) {
        const order = planned as WaitingPreorder;
        const result = await markPreorderReady(admin, order);
        if (result.ok) readied.push(order.order_number);
        else failed.push({ order_number: order.order_number, message: result.message });
      }
      console.log("[PREORDER] ready_all:", readied.length, "siap,", failed.length, "gagal, oleh", actor);
      return NextResponse.json({
        ok: true,
        readied,
        failed,
        skipped: plan.skipped.map((entry) => ({
          order_number: entry.order.order_number,
          short: entry.short,
        })),
      });
    }

    return bad("Aksi tidak dikenal");
  } catch (e) {
    console.error("[OPS] preorder POST:", e);
    return NextResponse.json({ error: "Gagal memproses pre-order" }, { status: 500 });
  }
}
