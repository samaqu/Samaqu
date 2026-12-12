import { NextRequest, NextResponse } from "next/server";
import { isOpsAdmin, opsActorEmail, unauthorized } from "@/lib/ops-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { notifyCustomerRestock } from "@/lib/fonnte";
import { barangRestock, restockMessage, stockFor, waitlistRest, type WaitRow } from "@/lib/restock-waitlist";
import { seriesByProductId } from "@/lib/restock-series";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SIZES = new Set(["XS", "S", "M", "L", "XL", "XXL", "ALL SIZE"]);

async function stockMap(): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  const { data } = await getSupabaseAdmin().rpc("samaqu_effective_stock_map");
  for (const r of (data ?? []) as { product_id: string; color: string | null; size: string | null; effective_stock: number | null }[]) {
    map.set(`${String(r.product_id).trim().toLowerCase()}|${String(r.color ?? "").trim().toLowerCase()}|${String(r.size ?? "").trim().toLowerCase()}`, Number(r.effective_stock) || 0);
  }
  return map;
}

/** GET: daftar tunggu + stok sekarang per baris (untuk penanda "Stok sudah ada"). */
export async function GET(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();
  const res = await waitlistRest("?select=*&order=created_at.desc&limit=500");
  if (!res.ok) return NextResponse.json({ error: res.json?.message || "Gagal membaca daftar tunggu" }, { status: 500 });
  const stock = await stockMap();
  const list = res.json as WaitRow[];
  // Series dibaca dari master produk lewat product_id (bot sudah menyimpan id lengkap per series); kolom Barang = "Thobe Superblack (Karim)".
  const series = await seriesByProductId(list.map((r) => r.product_id));
  const rows = list.map((r) => {
    const { barang, seriesBelumTercatat } = barangRestock(r, series.get(r.product_id));
    return { ...r, stok: r.status === "menunggu" ? stockFor(r, stock) : null, barang, series_belum_tercatat: seriesBelumTercatat };
  });
  return NextResponse.json({ rows });
}

/** POST: admin menambah manual (nama opsional, nomor, barang, ukuran). */
export async function POST(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();
  const body = await req.json().catch(() => null);
  const digits = String(body?.nomor ?? "").replace(/\D/g, "");
  const nomor = digits.startsWith("62") ? `0${digits.slice(2)}` : digits.startsWith("0") ? digits : digits ? `0${digits}` : "";
  const productId = String(body?.product_id ?? "").trim();
  const size = String(body?.size ?? "").trim().toUpperCase();
  if (nomor.length < 9) return NextResponse.json({ error: "Nomor telepon belum benar" }, { status: 400 });
  if (!productId) return NextResponse.json({ error: "Pilih barangnya dulu" }, { status: 400 });
  if (!SIZES.has(size)) return NextResponse.json({ error: "Pilih ukurannya" }, { status: 400 });
  const entry = {
    nomor,
    nama: String(body?.nama ?? "").trim().slice(0, 60) || null,
    product_id: productId,
    produk: String(body?.produk ?? "").trim() || productId,
    warna: String(body?.warna ?? "").trim() || null,
    size,
    sumber: "admin",
    dibuat_oleh: await opsActorEmail(req),
  };
  const res = await waitlistRest("", { method: "POST", body: JSON.stringify(entry) });
  if (!res.ok) {
    if (res.json?.code === "23505") return NextResponse.json({ error: "Customer ini sudah menunggu barang dan ukuran yang sama" }, { status: 409 });
    return NextResponse.json({ error: res.json?.message || "Gagal menyimpan" }, { status: 500 });
  }
  return NextResponse.json({ ok: true, row: res.json?.[0] ?? null });
}

/** PATCH: batalkan, atau "kabari sekarang" (kirim WA lalu tandai dikabari). */
export async function PATCH(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();
  const body = await req.json().catch(() => null);
  const id = String(body?.id ?? "").trim();
  const action = String(body?.action ?? "");
  if (!id || !["batal", "kabari"].includes(action)) return NextResponse.json({ error: "Permintaan tidak valid" }, { status: 400 });
  const cur = await waitlistRest(`?id=eq.${encodeURIComponent(id)}&select=*`);
  const row = (cur.json as WaitRow[] | null)?.[0];
  if (!row) return NextResponse.json({ error: "Data tidak ditemukan" }, { status: 404 });
  if (row.status !== "menunggu") return NextResponse.json({ error: "Data ini sudah tidak menunggu" }, { status: 409 });
  if (action === "batal") {
    await waitlistRest(`?id=eq.${encodeURIComponent(id)}&status=eq.menunggu`, { method: "PATCH", body: JSON.stringify({ status: "batal" }) });
    return NextResponse.json({ ok: true });
  }
  // Tandai dulu (hanya satu proses yang menang), baru kirim; gagal kirim = kembalikan ke menunggu.
  const claim = await waitlistRest(`?id=eq.${encodeURIComponent(id)}&status=eq.menunggu`, {
    method: "PATCH",
    body: JSON.stringify({ status: "dikabari", notified_at: new Date().toISOString() }),
  });
  if (!claim.ok || !claim.json?.length) return NextResponse.json({ error: "Data sedang diproses" }, { status: 409 });
  const series = (await seriesByProductId([row.product_id])).get(row.product_id);
  const sent = await notifyCustomerRestock(row.nomor, restockMessage(row, series));
  if (!sent) {
    await waitlistRest(`?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ status: "menunggu", notified_at: null }) });
    return NextResponse.json({ error: "Pesan WhatsApp gagal terkirim, coba lagi" }, { status: 502 });
  }
  return NextResponse.json({ ok: true });
}
