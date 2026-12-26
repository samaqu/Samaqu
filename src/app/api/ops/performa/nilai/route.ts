import { NextRequest, NextResponse } from "next/server";
import { forbidden, opsIdentity, unauthorized } from "@/lib/ops-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { wibDay } from "@/lib/absensi";
import { periksaNilai } from "@/lib/nilai-kerja";

/**
 * Nilai kerja admin: hanya Owner/Leader yang menulis. Membacanya lewat GET /api/ops/performa?month=.
 *  PUT { userId, tanggal, catatan, bagus }  → simpan nilai satu hari
 *  PUT { userId, bulan, pesan }             → simpan pesan bulanan
 *  DELETE ?userId=&tanggal=                 → hari itu kembali "belum dinilai"
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "no-store, private" };
const jawab = (body: object, status = 200) => NextResponse.json(body, { status, headers: noStore });
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

async function penilai(req: NextRequest) {
  const me = await opsIdentity(req);
  if (!me) return { tolak: unauthorized() };
  if (me.role !== "owner" && me.role !== "leader") return { tolak: forbidden("Hanya Owner dan Leader yang dapat mengisi nilai kerja.") };
  return { me };
}

export async function PUT(req: NextRequest) {
  const { me, tolak } = await penilai(req);
  if (!me) return tolak;

  const body = await req.json().catch(() => null);
  const userId = String(body?.userId ?? "");
  if (!UUID.test(userId)) return jawab({ error: "Admin tidak valid." }, 400);
  const db = getSupabaseAdmin();
  const { data: admin, error: gagalBaca } = await db.from("admins").select("user_id").eq("user_id", userId).limit(1);
  if (gagalBaca) return jawab({ error: "Gagal menyimpan. Coba lagi." }, 500);
  if (!admin?.length) return jawab({ error: "Admin tidak ditemukan." }, 404);
  const updated_at = new Date().toISOString();

  if (typeof body.pesan === "string") {
    const bulan = String(body.bulan ?? "");
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(bulan)) return jawab({ error: "Bulan tidak valid." }, 400);
    const { error } = await db
      .from("admin_pesan_bulanan")
      .upsert({ user_id: userId, bulan, pesan: body.pesan.trim().slice(0, 1000), dari: me.name || "Leader", updated_at });
    return error ? jawab({ error: "Gagal menyimpan pesan. Coba lagi." }, 500) : jawab({ ok: true });
  }

  const isi = periksaNilai(body, wibDay(Date.now()));
  if (!isi.ok) return jawab({ error: isi.error }, 400);
  const { error } = await db.from("admin_nilai_harian").upsert({ user_id: userId, ...isi.value, updated_by: me.userId, updated_at });
  return error ? jawab({ error: "Gagal menyimpan nilai. Coba lagi." }, 500) : jawab({ ok: true });
}

export async function DELETE(req: NextRequest) {
  const { me, tolak } = await penilai(req);
  if (!me) return tolak;
  const params = new URL(req.url).searchParams;
  const userId = params.get("userId") || "";
  const tanggal = params.get("tanggal") || "";
  if (!UUID.test(userId) || !/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) return jawab({ error: "Data tidak valid." }, 400);
  const { error } = await getSupabaseAdmin().from("admin_nilai_harian").delete().eq("user_id", userId).eq("tanggal", tanggal);
  return error ? jawab({ error: "Gagal menghapus nilai. Coba lagi." }, 500) : jawab({ ok: true });
}
