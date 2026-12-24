import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { isValidSaleOrder } from "@/lib/best-sellers";

/**
 * Urutan produk terlaris untuk pilihan "Terpopuler" di katalog: pcs terjual 90 hari terakhir dari pesanan
 * sah, semua series digabung (sama seperti kartu katalog). Route publik, jadi yang dikirim HANYA urutannya,
 * tanpa angka penjualan. Cover & Hanger tidak dihitung karena kebanyakan keluar sebagai bonus gratis.
 */

export const dynamic = "force-dynamic";

const HARI = 90;
const HALAMAN = 1000;

type Baris = { product_id: string | null; quantity: number | null; orders: { status: string | null } | { status: string | null }[] | null };

export async function GET() {
  try {
    const admin = getSupabaseAdmin();
    const sejak = new Date(Date.now() - HARI * 86_400_000).toISOString();
    const terjual = new Map<string, number>();
    for (let dari = 0; ; dari += HALAMAN) {
      const { data, error } = await admin
        .from("order_items")
        .select("product_id, quantity, orders!inner(status, created_at)")
        .gte("orders.created_at", sejak)
        .order("id")
        .range(dari, dari + HALAMAN - 1);
      if (error) throw new Error(error.message);
      const rows = (data ?? []) as unknown as Baris[];
      for (const r of rows) {
        const order = Array.isArray(r.orders) ? r.orders[0] : r.orders;
        if (!r.product_id || !isValidSaleOrder(order?.status)) continue;
        terjual.set(r.product_id, (terjual.get(r.product_id) ?? 0) + (Number(r.quantity) || 0));
      }
      if (rows.length < HALAMAN) break;
    }

    const { data: produk, error } = await admin.from("products").select("id, name, category").eq("is_published", true);
    if (error) throw new Error(error.message);
    const perKartu = new Map<string, number>();
    for (const p of produk ?? []) {
      if (p.category === "Cover & Hanger") continue;
      const kunci = `${p.category}::${p.name}`;
      perKartu.set(kunci, (perKartu.get(kunci) ?? 0) + (terjual.get(p.id) ?? 0));
    }
    const urutan = [...perKartu].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([kunci]) => kunci);
    return NextResponse.json({ urutan }, { headers: { "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400" } });
  } catch (e) {
    console.error("[products/popular]", e);
    return NextResponse.json({ error: "Gagal memuat produk terpopuler" }, { status: 500 });
  }
}
