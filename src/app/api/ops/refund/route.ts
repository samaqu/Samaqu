import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { isOpsAdmin, opsActorEmail, unauthorized } from "@/lib/ops-auth";

/**
 * Refund uang saja (barang tidak kembali ke stok).
 *
 *   POST /api/ops/refund  { order_number, items: [{ order_item_id, qty }], refund_amount, notes? }
 *
 * Dicatat di tabel `returns` (type=return) langsung `selesai` + `refund_settled_at` = sekarang,
 * TANPA `samaqu_apply_return_stock`, jadi stok tidak bergerak. Laporan memotong omset di
 * tanggal refund. Untuk barang yang kembali ke stok, pakai menu Retur.
 */

const SALE_STATUSES = ["diproses", "dikirim", "selesai"];

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

function wibDateKey() {
  return new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10).replace(/-/g, "");
}

export async function POST(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();
  const admin = getSupabaseAdmin();

  try {
    const body = await req.json().catch(() => ({}));
    const orderNumber = String(body?.order_number || "").trim();
    const inputItems = Array.isArray(body?.items) ? body.items : [];
    const amount = Math.round(Number(body?.refund_amount) || 0);
    const notes = String(body?.notes || "").trim() || null;

    if (!orderNumber) return bad("Nomor pesanan wajib diisi");
    if (inputItems.length === 0) return bad("Pilih minimal satu barang yang direfund");
    if (amount <= 0) return bad("Nominal refund harus lebih dari 0");

    const { data: order, error: orderError } = await admin
      .from("orders")
      .select("id, order_number, customer_id, customer_name, customer_whatsapp, status, order_items(*)")
      .eq("order_number", orderNumber)
      .maybeSingle();
    if (orderError) return bad(orderError.message, 500);
    if (!order) return bad("Pesanan tidak ditemukan", 404);
    if (!SALE_STATUSES.includes(order.status)) return bad("Hanya pesanan yang sudah lunas yang bisa direfund");

    // Jumlah yang sudah direfund sebelumnya per item, supaya tidak dobel.
    const { data: prev } = await admin
      .from("returns")
      .select("return_items(order_item_id, qty)")
      .eq("type", "return")
      .eq("order_id", order.id)
      .not("refund_settled_at", "is", null)
      .not("status", "in", "(dibatalkan,ditolak)");
    const refunded = new Map<string, number>();
    for (const r of (prev || []) as any[]) {
      for (const it of r.return_items || []) {
        refunded.set(String(it.order_item_id), (refunded.get(String(it.order_item_id)) || 0) + (Number(it.qty) || 0));
      }
    }

    const orderItems = new Map((order.order_items || []).map((item: any) => [String(item.id), item]));
    const rows: Record<string, unknown>[] = [];
    let itemsTotal = 0;
    for (const raw of inputItems) {
      const item = orderItems.get(String(raw?.order_item_id || "")) as any;
      if (!item) return bad("Barang tidak cocok dengan pesanan ini");
      const left = (Number(item.quantity) || 0) - (refunded.get(String(item.id)) || 0);
      const qty = Math.max(1, Math.floor(Number(raw?.qty) || 1));
      if (qty > left) return bad(`${item.product_name} tinggal ${left} yang bisa direfund`);
      itemsTotal += (Number(item.price) || 0) * qty;
      rows.push({
        order_item_id: item.id,
        product_id: item.product_id,
        product_name: item.product_name,
        color: item.color || null,
        size: item.size || "-",
        qty,
        price: Number(item.price) || 0,
        condition: "sellable",
      });
    }
    if (amount > itemsTotal) {
      return bad(`Nominal refund tidak boleh lebih dari harga barang yang dipilih (Rp ${itemsTotal.toLocaleString("id-ID")})`);
    }

    const createdBy = await opsActorEmail(req);
    const prefix = `RFD-${wibDateKey()}-`;
    const now = new Date().toISOString();
    let record: any = null;
    let lastError: any = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const { data: last } = await admin
        .from("returns")
        .select("return_number")
        .like("return_number", `${prefix}%`)
        .order("return_number", { ascending: false })
        .limit(1);
      const seq = (Number(String(last?.[0]?.return_number || "").slice(prefix.length)) || 0) + 1;
      const { data, error } = await admin
        .from("returns")
        .insert({
          return_number: `${prefix}${String(seq).padStart(4, "0")}`,
          type: "return",
          status: "selesai",
          order_id: order.id,
          order_number: order.order_number,
          customer_id: order.customer_id || null,
          customer_name: order.customer_name || "-",
          customer_whatsapp: order.customer_whatsapp || null,
          reason: "Refund (barang tidak kembali ke stok)",
          notes,
          refund_amount: amount,
          refund_method: "Refund",
          refund_status: "selesai",
          refund_settled_at: now,
          completed_at: now,
          created_by: createdBy,
        })
        .select("*")
        .single();
      if (!error) {
        record = data;
        break;
      }
      lastError = error;
      if (error.code !== "23505") break;
    }
    if (!record) return bad(lastError?.message || "Gagal menyimpan refund", 500);

    const { error: itemError } = await admin.from("return_items").insert(rows.map((row) => ({ ...row, return_id: record.id })));
    if (itemError) {
      await admin.from("returns").delete().eq("id", record.id);
      return bad(itemError.message, 500);
    }

    return NextResponse.json({ item: record }, { status: 201 });
  } catch (error) {
    console.error("[OPS] refund POST:", error);
    return bad("Gagal mencatat refund", 500);
  }
}
