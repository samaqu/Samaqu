import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { isOpsAdmin, unauthorized } from "@/lib/ops-auth";
import { loadBotSchedule } from "@/lib/wa-bot-schedule-store";
import { adminMessageWindows, DEFAULT_SCHEDULE } from "@/lib/wa-bot-schedule";
import { diLuarJamAdmin, pilihBelumDijawab, type PesanMenunggu } from "@/lib/bot-belum-dijawab";

export const dynamic = "force-dynamic";

/** Sehari penuh, supaya yang nyangkut tengah malam masih terlihat saat admin buka panel pagi. */
const LOOKBACK_MS = 24 * 60 * 60 * 1000;
/** Kasus yang baru diteruskan sudah dikirim ke WA admin, jadi tidak ditampilkan dua kali. */
const DITERUSKAN_MS = 30 * 60 * 1000;

/** Nomor yang chatnya sedang dipegang admin. Gagal dibaca = anggap belum dipegang, lebih baik tampil daripada hilang. */
async function dipegangAdmin(senders: string[]): Promise<string[]> {
  const url = (process.env.ACADEMY_SUPABASE_URL || "").replace(/\/+$/, "");
  const key = process.env.ACADEMY_SERVICE_ROLE_KEY || "";
  if (!url || !key) return [];
  try {
    const res = await fetch(`${url}/rest/v1/wa_handover?select=sender&active=eq.true&sender=in.(${senders.map(encodeURIComponent).join(",")})`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(5_000),
      cache: "no-store",
    });
    if (!res.ok) return [];
    return ((await res.json()) as Array<{ sender: string }>).map((row) => String(row.sender));
  } catch {
    return [];
  }
}

/** Customer yang belum dijawab bot, untuk lonceng panel admin. Hanya membaca, tidak menyentuh antrean bot. */
export async function GET(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();

  const db = getSupabaseAdmin();
  const now = Date.now();
  const since = new Date(now - LOOKBACK_MS).toISOString();
  const [antre, schedule] = await Promise.all([
    db
      .from("wa_inbox")
      .select("sender, sender_name, message, created_at")
      .in("status", ["pending", "processing", "failed"])
      .eq("is_group", false)
      .gte("created_at", since)
      .order("created_at", { ascending: true })
      .limit(500),
    loadBotSchedule(db),
  ]);
  if (antre.error) return NextResponse.json({ error: "Antrean chat gagal dibaca" }, { status: 500 });

  const rows = diLuarJamAdmin((antre.data || []) as PesanMenunggu[], adminMessageWindows(now, schedule || DEFAULT_SCHEDULE));
  const senders = [...new Set(rows.map((row) => row.sender))];
  if (!senders.length) return NextResponse.json({ items: [] });

  const [admin, bot, kasus, dipegang] = await Promise.all([
    db.from("wa_admin_replies").select("sender, created_at").in("sender", senders).gte("created_at", since).order("created_at", { ascending: false }).limit(1000),
    db.from("wa_inbox").select("sender, created_at").in("sender", senders).eq("status", "sent").gte("created_at", since).order("created_at", { ascending: false }).limit(1000),
    db.from("wa_escalations").select("sender").in("sender", senders).in("status", ["open", "claimed"]).gte("created_at", new Date(now - DITERUSKAN_MS).toISOString()),
    dipegangAdmin(senders),
  ]);
  if (admin.error || bot.error || kasus.error) return NextResponse.json({ error: "Riwayat balasan gagal dibaca" }, { status: 500 });

  const ditangani = new Set([...dipegang, ...(kasus.data || []).map((row) => String(row.sender))]);
  return NextResponse.json({ items: pilihBelumDijawab(rows, [...(admin.data || []), ...(bot.data || [])], ditangani, now) });
}
