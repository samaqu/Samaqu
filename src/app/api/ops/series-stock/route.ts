import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { opsIdentity, unauthorized } from "@/lib/ops-auth";

/**
 * Atur STOK KHUSUS series (kolom `product_variants.series_stock`).
 *
 * Series turunan (Imron, Bayati, Karim, Imalah) menumpang stok induknya. Kadang ada barang fisik yang
 * hanya boleh dijual satu series (mis. hasil tukar size). Angkanya disimpan di baris turunan dan dijual
 * bersama stok induk, tapi hanya oleh series itu.
 *
 * Semua perubahan lewat fungsi database `samaqu_adjust_series_stock`: alasan wajib, tidak boleh negatif,
 * hanya untuk baris turunan, dan tercatat di `stock_movements` (sebelum/sesudah + siapa).
 *
 * Body: { product_id, color, size, delta (bilangan bulat, boleh negatif), reason }
 */
export async function POST(req: NextRequest) {
  const identity = await opsIdentity(req);
  if (!identity) return unauthorized();

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Data tidak valid" }, { status: 400 });
  }

  const productId = String(body.product_id ?? "").trim();
  const color = String(body.color ?? "").trim();
  const size = String(body.size ?? "").trim();
  const reason = String(body.reason ?? "").trim();
  const delta = Number(body.delta);

  if (!productId || !size) {
    return NextResponse.json({ error: "Produk dan ukuran wajib diisi" }, { status: 400 });
  }
  if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 1000) {
    return NextResponse.json({ error: "Jumlah harus bilangan bulat, bukan 0" }, { status: 400 });
  }
  if (reason.length < 3) {
    return NextResponse.json({ error: "Alasan wajib diisi" }, { status: 400 });
  }

  const admin = getSupabaseAdmin();
  const { data, error } = await admin.rpc("samaqu_adjust_series_stock", {
    p_product_id: productId,
    p_color: color,
    p_size: size,
    p_delta: delta,
    p_reason: reason,
    p_actor: identity.name || identity.email,
  });

  if (error) {
    // Pesan dari fungsi database sudah berbahasa Indonesia (alasan kosong, negatif, bukan turunan, dst).
    return NextResponse.json({ error: error.message || "Gagal mengubah stok khusus" }, { status: 400 });
  }

  const result = (data ?? {}) as { before?: number; after?: number };
  return NextResponse.json({ before: Number(result.before) || 0, after: Number(result.after) || 0 });
}
