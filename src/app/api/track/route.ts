import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { CHECKOUT_EVENTS, type CheckoutEvent } from "@/lib/checkout-track";

/**
 * Penerima kejadian corong checkout (tabel `checkout_events`). Publik tapi ketat: hanya nama
 * kejadian yang dikenal, detail kecil dan bersih, bot dan host non-produksi dilewati, dan dibatasi
 * per IP. Selalu membalas 204 supaya pelacakan tidak pernah terlihat sebagai error di halaman.
 *
 * shortcut: pembatas laju ini di memori per instance (bukan tabel), cukup untuk menahan banjir
 * sederhana tanpa tambahan tulis database per kejadian; pindah ke tabel kalau ada penyalahgunaan.
 */
const HOSTS = new Set(["samaqu.id", "www.samaqu.id", "samaqu-flax.vercel.app"]);
const BOT_UA = /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|telegram|discord|headless|curl|wget|python-requests|axios|monitor|uptime|pingdom|lighthouse|pagespeed/i;
const SESI_OK = /^[A-Za-z0-9-]{8,64}$/;

const hits = new Map<string, number[]>();
function dalamBatas(ip: string): boolean {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  if (list.length >= 200) {
    hits.set(ip, list);
    return false;
  }
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return true;
}

function perangkat(ua: string): string {
  if (/ipad|tablet/i.test(ua)) return "tablet";
  if (/mobile|android|iphone/i.test(ua)) return "mobile";
  return "desktop";
}

/** Detail: maksimal 6 pasang, kunci pendek, nilai teks/angka/boolean saja. */
function bersihkan(detail: unknown): Record<string, string | number | boolean> | null {
  if (!detail || typeof detail !== "object" || Array.isArray(detail)) return null;
  const out: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(detail as Record<string, unknown>).slice(0, 6)) {
    if (!/^[a-z_]{1,20}$/.test(key)) continue;
    if (typeof value === "string") out[key] = value.slice(0, 60);
    else if (typeof value === "number" && Number.isFinite(value)) out[key] = value;
    else if (typeof value === "boolean") out[key] = value;
  }
  return Object.keys(out).length ? out : null;
}

export async function POST(req: NextRequest) {
  const diam = () => new NextResponse(null, { status: 204 });
  try {
    const host = (req.headers.get("host") || "").toLowerCase();
    const ua = req.headers.get("user-agent") || "";
    if (!HOSTS.has(host) || BOT_UA.test(ua)) return diam();

    const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "tanpa-ip";
    if (!dalamBatas(ip)) return diam();

    const teks = await req.text();
    if (teks.length > 2000) return diam();
    const body = JSON.parse(teks) as { sesi?: unknown; kejadian?: unknown; detail?: unknown };

    const kejadian = String(body.kejadian || "");
    if (!Object.prototype.hasOwnProperty.call(CHECKOUT_EVENTS, kejadian)) return diam();
    const sesi = String(body.sesi || "");
    if (!SESI_OK.test(sesi)) return diam();

    const { error } = await getSupabaseAdmin().from("checkout_events").insert({
      sesi,
      kejadian,
      langkah: CHECKOUT_EVENTS[kejadian as CheckoutEvent],
      perangkat: perangkat(ua),
      detail: bersihkan(body.detail),
    });
    if (error) console.warn("[TRACK] gagal simpan:", error.message);
  } catch {
    /* body rusak atau database sibuk: abaikan */
  }
  return diam();
}
