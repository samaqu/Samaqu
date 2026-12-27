import { revalidatePath } from "next/cache";
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export const dynamic = "force-dynamic";

/**
 * Dipanggil trigger database saat produk, foto, jenis kain, atau pengaturan toko berubah
 * (migrasi 20261228_segarkan_toko.sql). Token-nya sama dengan pengirim kabar Open Order (Vault).
 */
export async function POST(req: NextRequest) {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: allowed } = token
    ? await getSupabaseAdmin().rpc("samaqu_cek_token_open_order", { p_token: token })
    : { data: false };
  if (allowed !== true) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await req.json().catch(() => null)) as { tabel?: string } | null;
  revalidatePath(body?.tabel === "store_settings" ? "/api/toko/setting" : "/api/toko/katalog");
  return NextResponse.json({ ok: true });
}
