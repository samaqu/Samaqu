import { NextRequest, NextResponse } from "next/server";
import { isOpsAdmin, unauthorized } from "@/lib/ops-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

/**
 * Jumlah pendaftar "Kabari saya" per status, untuk halaman admin Open Order dan beranda panel.
 * `?daftar=1` = nomornya (500 terbaru).
 */
export async function GET(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();
  const admin = getSupabaseAdmin();
  if (new URL(req.url).searchParams.get("daftar") === "1") {
    const { data, error } = await admin
      .from("open_order_reminders")
      .select("id, phone, status, created_at")
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) {
      console.error("[OPEN-ORDER] Gagal membaca nomor pendaftar:", error.message);
      return NextResponse.json({ error: "Gagal membaca pendaftar." }, { status: 500 });
    }
    return NextResponse.json({ items: data }, { headers: { "Cache-Control": "no-store, private" } });
  }
  const count = async (status: string) => {
    const { count: total, error } = await admin
      .from("open_order_reminders")
      .select("id", { count: "exact", head: true })
      .eq("status", status);
    if (error) throw new Error(error.message);
    return total ?? 0;
  };
  try {
    const [menunggu, dikabari, gagal] = await Promise.all(["menunggu", "dikabari", "gagal"].map(count));
    return NextResponse.json({ menunggu, dikabari, gagal });
  } catch (error) {
    console.error("[OPEN-ORDER] Gagal menghitung pendaftar:", error);
    return NextResponse.json({ error: "Gagal membaca pendaftar." }, { status: 500 });
  }
}
