import { NextRequest, NextResponse } from "next/server";
import { notifyCustomerOpenOrder } from "@/lib/fonnte";
import { closingLabel, inReminderHours, maxSaving } from "@/lib/open-order-reminder";
import { readOpenOrderWindow } from "@/lib/open-order-settings";
import { resolveOpenOrderState } from "@/lib/open-order-window";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Dikirim bertahap dengan jeda, supaya nomor toko tidak terlihat seperti pengirim spam. */
const BATCH = 12;
const GAP_MS = 2500;
const MAX_ATTEMPTS = 3;
/** Klaim baru dimulai selama masih ada waktu sebelum `maxDuration`. */
const TIME_BUDGET_MS = 42_000;

/**
 * Kabar "Open Order sudah dibuka" ke pendaftar. Dipanggil jadwal Supabase `kabari-open-order` tiap 5 menit
 * (migrasi 20261228_open_order_reminders.sql). Di luar jendela Open Order atau jam 08.00-22.00 WIB tidak mengirim.
 */
export async function GET(req: NextRequest) {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const admin = getSupabaseAdmin();
  const { data: allowed } = token ? await admin.rpc("samaqu_cek_token_open_order", { p_token: token }) : { data: false };
  if (allowed !== true) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const window = await readOpenOrderWindow(admin);
  // Tanpa tanggal mulai, "dibuka" hanya berarti jadwalnya belum diatur: jangan mengabari siapa pun.
  if (!window.open_order_start_date || resolveOpenOrderState(window) !== "open") {
    return NextResponse.json({ ok: true, skipped: "Open Order tidak sedang dibuka" });
  }
  if (!inReminderHours()) return NextResponse.json({ ok: true, skipped: "di luar jam kirim" });

  const { data: rows, error } = await admin
    .from("open_order_reminders")
    .select("id, phone, attempts")
    .eq("status", "menunggu")
    .order("created_at")
    .limit(BATCH);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!rows?.length) return NextResponse.json({ ok: true, sent: 0 });

  const { data: products } = await admin
    .from("products")
    .select("price, open_order_price, open_order_minimum_price, open_order_cyp_enabled")
    .eq("is_published", true)
    .eq("open_order_enabled", true);
  const saving = maxSaving(products ?? []);
  const closing = closingLabel(window.open_order_end_date, window.open_order_end_time);

  const startedAt = Date.now();
  let sent = 0;
  let failed = 0;
  for (const row of rows) {
    if (Date.now() - startedAt > TIME_BUDGET_MS) break;
    // Klaim dulu baru kirim: dua jadwal yang tumpang tindih tidak mengirim ke nomor yang sama.
    const { data: claimed } = await admin
      .from("open_order_reminders")
      .update({ status: "dikabari", notified_at: new Date().toISOString() })
      .eq("id", row.id)
      .eq("status", "menunggu")
      .select("id")
      .maybeSingle();
    if (!claimed) continue;

    if (await notifyCustomerOpenOrder(row.phone, saving, closing)) {
      sent++;
    } else {
      failed++;
      const attempts = row.attempts + 1;
      await admin
        .from("open_order_reminders")
        .update({ status: attempts >= MAX_ATTEMPTS ? "gagal" : "menunggu", attempts, notified_at: null })
        .eq("id", row.id);
    }
    await new Promise((resolve) => setTimeout(resolve, GAP_MS));
  }
  return NextResponse.json({ ok: true, sent, failed });
}
