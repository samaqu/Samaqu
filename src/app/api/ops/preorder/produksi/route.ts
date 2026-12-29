import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { isOpsAdmin, opsIdentity, unauthorized } from "@/lib/ops-auth";
import { buildPreorderProductionPdf, productionPdfFileName } from "@/lib/preorder-production-pdf";
import { loadReportFonts } from "@/lib/leads-report-pdf";
import { produksiKey } from "@/lib/produksi-key";

/**
 * PDF produksi pre-order (cetak satuan dari detail pesanan & cetak massal di menu Pre-Order).
 *  - POST  { order_numbers, ringkas? } → satu PDF: tiap PO mulai di halaman baru, atau versi ringkas (urut deadline). Hanya membaca data.
 *  - PATCH { orders: [{order_number, key}], printed } → simpan/cabut tanda "Dicetak". Tidak menyentuh stok, status, atau pembayaran.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAKS = 100;
const salah = (error: string, status = 400) => NextResponse.json({ error }, { status });
const nomorUnik = (daftar: unknown): string[] =>
  Array.isArray(daftar) ? [...new Set(daftar.map((n) => String(n ?? "").trim()).filter(Boolean))] : [];

export async function POST(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();
  const body = await req.json().catch(() => null);
  const nomor = nomorUnik(body?.order_numbers);
  if (nomor.length === 0) return salah("Pilih pre-order yang mau dicetak dulu.");
  if (nomor.length > MAKS) return salah(`Maksimal ${MAKS} pre-order sekali cetak.`);

  try {
    const { data, error } = await getSupabaseAdmin()
      .from("orders")
      .select(
        "order_number, customer_name, created_at, status, is_preorder, preorder_deadline, shipping_notes, order_items(product_name, series, kain, color, size, quantity, is_preorder_item)",
      )
      .in("order_number", nomor);
    if (error) throw new Error(error.message);

    const ketemu = new Map((data || []).map((order: any) => [order.order_number, order]));
    // Satu saja bermasalah = tidak ada PDF, supaya tidak ada PO yang diam-diam hilang dari cetakan.
    for (const n of nomor) {
      const order = ketemu.get(n);
      if (!order) return salah(`Pesanan ${n} tidak ditemukan.`, 404);
      if (order.is_preorder !== true) return salah(`Pesanan ${n} bukan pre-order.`);
      if (order.status === "dibatalkan") return salah(`Pre-order ${n} sudah dibatalkan. Muat ulang daftarnya.`);
      if (!order.preorder_deadline) return salah(`Pre-order ${n} belum punya tanggal deadline. Isi dulu lewat tombol "Ubah".`);
    }
    const orders = nomor.map((n) => ketemu.get(n));
    const report = await buildPreorderProductionPdf(
      orders.map((order) => ({ ...order, notes: order.shipping_notes, items: order.order_items || [] })),
      { fonts: loadReportFonts(), ringkas: body?.ringkas === true },
    );

    return new NextResponse(Buffer.from(report.bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${productionPdfFileName(nomor)}"`,
        "Cache-Control": "no-store, private, max-age=0",
        "X-Produksi-Keys": JSON.stringify(orders.map((order) => ({ order_number: order.order_number, key: produksiKey(order, order.order_items || []) }))),
      },
    });
  } catch (err: unknown) {
    console.error("[OPS] Gagal membuat PDF produksi pre-order:", err);
    return salah("Gagal membuat PDF produksi. Coba lagi sebentar.", 500);
  }
}

export async function PATCH(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();
  const body = await req.json().catch(() => null);
  const daftar: { order_number?: unknown; key?: unknown }[] = Array.isArray(body?.orders) ? body.orders : [];
  if (daftar.length === 0 || daftar.length > MAKS) return salah("Pilih pre-order yang mau ditandai dulu.");
  if (typeof body?.printed !== "boolean") return salah("Aksi tidak dikenal.");
  if (daftar.some((o) => !String(o?.order_number ?? "").trim() || (body.printed && !/^[0-9a-f]{40}$/.test(String(o?.key))))) return salah("Data pre-order tidak lengkap. Muat ulang daftarnya.");

  const admin = getSupabaseAdmin();
  const at = new Date().toISOString();
  const by = body.printed ? (await opsIdentity(req))?.name || "Admin" : null;
  const hasil = await Promise.all(
    daftar.map((o) =>
      admin
        .from("orders")
        .update({ produksi_printed_at: body.printed ? at : null, produksi_printed_by: by, produksi_printed_key: body.printed ? String(o.key) : null })
        .eq("order_number", String(o.order_number).trim())
        .eq("is_preorder", true),
    ),
  );
  const gagal = hasil.find((h) => h.error)?.error;
  if (gagal) {
    console.error("[OPS] tanda cetak produksi gagal disimpan:", gagal.message);
    return salah("Sebagian tanda cetak gagal disimpan. Coba lagi.", 500);
  }
  return NextResponse.json({ ok: true });
}
