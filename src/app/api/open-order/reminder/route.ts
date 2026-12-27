import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/rate-limit";
import { maskReminderPhone, normalizeReminderPhone } from "@/lib/open-order-reminder";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

/**
 * POST { phone, productId? } — "Kabari saya" di halaman Open Order.
 * Dikirim oleh /api/cron/open-order-notify saat Open Order dibuka.
 */
export async function POST(req: NextRequest) {
  const limit = await checkRateLimit(req, "open-order-reminder", 10, 60 * 60 * 1000);
  if (!limit.ok) {
    return NextResponse.json({ error: "Terlalu banyak percobaan. Coba lagi satu jam lagi ya." }, { status: 429 });
  }

  const body = await req.json().catch(() => ({}));
  const phone = normalizeReminderPhone(String(body?.phone ?? "").slice(0, 40));
  if (!phone) {
    return NextResponse.json({ error: "Nomornya belum benar. Contoh: 081234567890" }, { status: 400 });
  }
  const productId = String(body?.productId ?? "").trim().slice(0, 120) || null;

  const { error } = await getSupabaseAdmin().from("open_order_reminders").insert({ phone, product_id: productId });
  // 23505 = nomor ini sudah menunggu. Bagi orangnya hasilnya sama: nomornya tersimpan.
  if (error && error.code !== "23505") {
    console.error("[OPEN-ORDER] Gagal menyimpan pengingat:", error.message);
    return NextResponse.json({ error: "Nomor belum tersimpan. Coba sekali lagi ya." }, { status: 500 });
  }
  return NextResponse.json({ ok: true, phone: maskReminderPhone(phone) });
}
