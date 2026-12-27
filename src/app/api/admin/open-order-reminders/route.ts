import { NextRequest, NextResponse } from "next/server";
import { isOpsAdmin, unauthorized } from "@/lib/ops-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

/** Jumlah pendaftar "Kabari saya" per status, untuk halaman admin Open Order. */
export async function GET(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();
  const admin = getSupabaseAdmin();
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
