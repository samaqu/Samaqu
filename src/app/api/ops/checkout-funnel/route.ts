import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { isOpsAdmin, unauthorized } from "@/lib/ops-auth";
import { CHECKOUT_EVENTS } from "@/lib/checkout-track";

/**
 * Corong checkout dari tabel `checkout_events` (diisi `/api/track`). Satu sesi dihitung sekali per
 * kejadian. Data per tab browser, bukan per orang: pembeli yang membuka dua kali dihitung dua sesi.
 *
 * shortcut: baris dibaca per 1.000 lalu dihitung di sini (tanpa fungsi SQL); cukup untuk volume
 * checkout saat ini, pindah ke fungsi agregasi SQL kalau bacaannya mulai lambat.
 */
const STEPS = (Object.entries(CHECKOUT_EVENTS) as Array<[string, number | null]>)
  .filter(([, langkah]) => langkah !== null)
  .sort((a, b) => (a[1] as number) - (b[1] as number))
  .map(([kejadian]) => kejadian);

export async function GET(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();

  const days = Math.min(Math.max(Number(new URL(req.url).searchParams.get("days")) || 7, 1), 90);
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const admin = getSupabaseAdmin();

  const sesiPerKejadian = new Map<string, Set<string>>();
  const alasan = new Map<string, number>();
  const tamu = { ya: new Set<string>(), tidak: new Set<string>() };

  for (let page = 0; page < 60; page++) {
    const { data, error } = await admin
      .from("checkout_events")
      .select("sesi, kejadian, detail")
      .gte("created_at", since)
      .order("id", { ascending: true })
      .range(page * 1000, page * 1000 + 999);
    if (error) {
      const belumAda = /does not exist|schema cache/i.test(error.message);
      return NextResponse.json(
        { error: belumAda ? "Tabel checkout_events belum ada. Jalankan supabase/migrations/20261219_checkout_events.sql." : error.message },
        { status: belumAda ? 503 : 500 },
      );
    }
    for (const row of data || []) {
      const set = sesiPerKejadian.get(row.kejadian) ?? new Set<string>();
      set.add(row.sesi);
      sesiPerKejadian.set(row.kejadian, set);
      const detail = (row.detail || {}) as Record<string, unknown>;
      if (row.kejadian === "gagal_buat_pesanan") {
        const kunci = [detail.alasan, detail.field || detail.pesan].filter(Boolean).join(": ") || "tidak diketahui";
        alasan.set(kunci, (alasan.get(kunci) || 0) + 1);
      }
      if (row.kejadian === "lihat_checkout") (detail.tamu ? tamu.ya : tamu.tidak).add(row.sesi);
    }
    if (!data || data.length < 1000) break;
  }

  const count = (kejadian: string) => sesiPerKejadian.get(kejadian)?.size ?? 0;
  return NextResponse.json({
    days,
    langkah: STEPS.map((kejadian) => ({ kejadian, sesi: count(kejadian) })),
    cover: { on: count("cover_on"), off: count("cover_off") },
    loginKlik: count("login_klik"),
    tamu: { ya: tamu.ya.size, tidak: tamu.tidak.size },
    gagal: Array.from(alasan.entries())
      .map(([alasanTeks, jumlah]) => ({ alasan: alasanTeks, jumlah }))
      .sort((a, b) => b.jumlah - a.jumlah)
      .slice(0, 6),
  });
}
