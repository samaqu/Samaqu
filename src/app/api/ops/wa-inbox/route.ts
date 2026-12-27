import { NextRequest, NextResponse } from "next/server";
import { isOpsAdmin, unauthorized } from "@/lib/ops-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { getFonnteConfigs, normalizeWhatsappTarget, sendFonnteMessage } from "@/lib/fonnte";
import { waMediaSignedUrl } from "@/lib/wa-media";
import { gabungBalasan, HISTORY_SCAN, mergeAdminReplies, pickHistory, type AdminReplyRow, type HistoryRow } from "@/lib/wa-history";
import { readBotMode } from "@/lib/wa-bot-mode";

/**
 * Kotak masuk WhatsApp untuk balasan manual/Claude (tabel `wa_inbox`).
 *
 * GET   ?limit=5        → klaim pesan `pending` (atomik per baris), ubah ke `processing`
 * POST  { target, message, inbox_id?, quote? } → kirim via device Fonnte jalur customer, tandai `sent`
 *       (`quote: true` + inbox_id: balasan mengutip pesan customer itu, lewat `inboxid` Fonnte)
 * PATCH { id, action: "skip"|"retry", note? }
 *
 * Mengirim memakai token yang SAMA dengan notifikasi customer (`getFonnteConfigs`) dan
 * fungsi kirim yang sudah ada (`sendFonnteMessage`) — tidak ada jalur token kedua.
 */

const MAX_ATTEMPTS = 3;
/** Lama bot menahan diri setelah customer meminta admin manusia. Eskalasi lain tetap 5 menit. */
const HUMAN_REQUEST_HOLD_MS = 30 * 60 * 1000;
const HUMAN_REQUEST_REASON = /admin\s+manusia|minta\s+admin|bicara\s+(dengan|sama)\s+admin/i;
const STALE_MS = 10 * 60 * 1000;

const ACADEMY_URL = (process.env.ACADEMY_SUPABASE_URL || "").replace(/\/+$/, "");
const ACADEMY_KEY = process.env.ACADEMY_SERVICE_ROLE_KEY || "";

/** Bot pemanggil dari header `x-bot-source` ("local" | "server"); kosong untuk admin manusia. */
function botSourceOf(req: NextRequest): "local" | "server" | "" {
  const header = (req.headers.get("x-bot-source") || "").toLowerCase();
  return header === "local" || header === "server" ? header : "";
}

/**
 * Catat bot mana yang mengklaim pesan (`local`/`server`) ke tabel `wa_handled`
 * di Academy. Best-effort: kalau gagal, klaim pesan tetap jalan.
 */
async function recordHandled(ids: string[], source: string) {
  if (!ACADEMY_URL || !ACADEMY_KEY || !ids.length) return;
  try {
    await fetch(`${ACADEMY_URL}/rest/v1/wa_handled?on_conflict=inbox_id`, {
      method: "POST",
      headers: {
        apikey: ACADEMY_KEY,
        Authorization: `Bearer ${ACADEMY_KEY}`,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates,return=minimal",
      },
      body: JSON.stringify(ids.map((id) => ({ inbox_id: id, source }))),
    });
  } catch (error) {
    console.error("[WA-HANDLED] gagal mencatat sumber klaim:", error);
  }
}

export async function GET(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();

  const source = botSourceOf(req);

  const limit = Math.min(
    Math.max(parseInt(new URL(req.url).searchParams.get("limit") || "5", 10) || 5, 1),
    20,
  );
  const admin = getSupabaseAdmin();
  const now = new Date();
  const staleBefore = new Date(now.getTime() - STALE_MS).toISOString();

  await admin
    .from("wa_inbox")
    .update({ status: "pending", updated_at: now.toISOString() })
    .eq("status", "processing")
    .lt("claimed_at", staleBefore)
    .lt("attempts", MAX_ATTEMPTS);

  const { data: rows, error } = await admin
    .from("wa_inbox")
    .select("*")
    .eq("status", "pending")
    .eq("is_group", false)
    .order("created_at", { ascending: true })
    .limit(limit);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // Antrean kosong (kasus paling sering, bot memanggil terus-menerus): tidak ada yang perlu dihitung lagi.
  if (!rows || rows.length === 0) return NextResponse.json({ items: [], claimed: 0 });

  // Nomor yang baru di-escalate ditahan 5 menit supaya admin sempat ambil alih.
  // Lewat 5 menit bot mengambil alih lagi agar balasan tidak menggantung; nomor
  // lain tidak terpengaruh sama sekali.
  // Pengecualian: customer yang MINTA admin manusia ditahan lebih lama (30 menit) supaya tidak dibalas bot lagi
  // sebelum admin sempat mengambil alih. Alasannya diisi bot saat `teruskan_admin` ("customer minta admin manusia").
  const holdSince = new Date(now.getTime() - 5 * 60 * 1000).toISOString();
  const humanHoldSince = new Date(now.getTime() - HUMAN_REQUEST_HOLD_MS).toISOString();
  const { data: escalations } = await admin
    .from("wa_escalations")
    .select("sender, created_at, reason")
    .in("status", ["open", "claimed"])
    .gte("created_at", humanHoldSince);
  const blockedSenders = new Set(
    (escalations || [])
      .filter((item) => String(item.created_at) >= holdSince || HUMAN_REQUEST_REASON.test(String(item.reason || "")))
      .map((item) => String(item.sender)),
  );

  const claimed: Record<string, unknown>[] = [];
  for (const row of rows || []) {
    if (blockedSenders.has(String(row.sender))) continue;
    const { data: updated } = await admin
      .from("wa_inbox")
      .update({
        status: "processing",
        claimed_at: now.toISOString(),
        updated_at: now.toISOString(),
        attempts: (Number(row.attempts) || 0) + 1,
      })
      .eq("id", row.id)
      .eq("status", "pending")
      .select()
      .maybeSingle();
    if (updated) claimed.push(updated);
  }

  // Trace: satu ID per pesan (`wa_inbox.id`) dipakai dari webhook sampai balasan.
  if (claimed.length) {
    console.log(
      `[WA-TRACE] claim ${claimed
        .map((row) => String(row.id))
        .join(",")}`,
    );
    if (source) {
      await recordHandled(
        claimed.map((row) => String(row.id)),
        source,
      );
    }
  }

  // Semua pesan tertahan eskalasi / sudah diklaim lawan: tidak ada yang perlu dilengkapi riwayat dan instruksinya.
  if (claimed.length === 0) return NextResponse.json({ items: [], claimed: 0 });

  // Sertakan riwayat percakapan dengan pengirim yang sama, supaya balasan
  // nyambung dengan pesan sebelumnya (mis. customer menjawab "yg ini" saja).
  const { data: learnings } = await admin
    .from("wa_learnings")
    .select("scope, sender, topic, instruction")
    .eq("status", "published")
    .limit(1000);

  const withHistory: Record<string, unknown>[] = [];
  for (const row of claimed) {
    const { data: recent } = await admin
      .from("wa_inbox")
      // `id` ikut dikirim supaya bot bisa merujuk pesan bukti transfer yang dikirim customer SEBELUMNYA
      // (inbox_id untuk catat_closing). Hanya menambah kolom; pemakai lama mengabaikannya.
      .select("id, created_at, message, reply_text, reply_media_url, media_key")
      .eq("sender", row.sender)
      .neq("id", row.id)
      .order("created_at", { ascending: false })
      .limit(HISTORY_SCAN);
    // Balasan admin dari Academy WA Inbox tersimpan di `wa_admin_replies`, bukan di `wa_inbox.reply_text`. Tanpa ini bot
    // tidak tahu apa yang dijawab admin saat ambil alih, lalu menjawab ulang atau bertentangan setelah dikembalikan.
    // Gagal baca = riwayat seperti biasa.
    let merged = (recent || []) as HistoryRow[];
    try {
      const { data: adminReplies } = await admin
        .from("wa_admin_replies")
        .select("id, message, media_url, created_at")
        .eq("sender", row.sender)
        .order("created_at", { ascending: false })
        .limit(20);
      merged = mergeAdminReplies(merged, (adminReplies || []) as AdminReplyRow[], HISTORY_SCAN);
    } catch {
      // abaikan: riwayat bot tetap jalan tanpa balasan admin
    }
    const history = pickHistory(merged);
    const instruksi = (learnings || [])
      .filter((item) => item.scope === "global" || String(item.sender || "") === String(row.sender))
      .map((item) => ({ topic: item.topic, instruction: item.instruction, scope: item.scope }));
    withHistory.push({
      ...row,
      media_url: waMediaSignedUrl(row.media_key as string | null) || row.media_url,
      riwayat: history.map((item) => ({
        ...item,
        media_url: waMediaSignedUrl(item.media_key as string | null),
      })),
      instruksi,
    });
  }

  return NextResponse.json({ items: withHistory, claimed: withHistory.length });
}

export async function POST(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();

  const body = await req.json().catch(() => null);
  const target = normalizeWhatsappTarget(String(body?.target ?? ""));
  const message = String(body?.message ?? "").trim();
  const inboxId = body?.inbox_id ? String(body.inbox_id) : null;
  // Bubble tambahan bot (tanpa inbox_id): pesan customer yang sedang dibalas, hanya untuk pencatatan riwayat.
  const catatKe = !inboxId && body?.bubble_of ? String(body.bubble_of) : null;
  const mediaUrl = String(body?.url ?? "").trim();
  const mediaFilename = String(body?.filename ?? "").trim().slice(0, 120);

  // Pesan teks wajib; kalau ada lampiran, keterangan boleh kosong (foto saja dari inbox Academy).
  if (!target || (!message && !mediaUrl)) {
    return NextResponse.json({ error: "target dan message wajib" }, { status: 400 });
  }

  if (mediaUrl) {
    const base = (process.env.R2_PUBLIC_BASE_URL || "").replace(/\/+$/, "");
    const privateHost = String(process.env.R2_PRIVATE_ACCOUNT_ID || "").trim();
    const allowed =
      /^https:\/\/res\.cloudinary\.com\//.test(mediaUrl) ||
      /^https:\/\/samaqu-media\.samaqu\.workers\.dev\//.test(mediaUrl) ||
      // Media Product Knowledge Academy (bucket series-videos) — sumber foto/video bot WA.
      /^https:\/\/rbjxjdgqtcwwbvuwtlpg\.supabase\.co\/storage\/v1\/object\/public\/series-videos\//.test(
        mediaUrl,
      ) ||
      // Foto yang dikirim admin dari inbox Academy (bucket wa-outgoing, publik).
      /^https:\/\/rbjxjdgqtcwwbvuwtlpg\.supabase\.co\/storage\/v1\/object\/public\/wa-outgoing\//.test(
        mediaUrl,
      ) ||
      (Boolean(base) && mediaUrl.startsWith(`${base}/`)) ||
      // Bukti transfer: URL R2 private yang sudah ditandatangani (ada X-Amz-Signature).
      (Boolean(privateHost) &&
        mediaUrl.startsWith(`https://${privateHost}.r2.cloudflarestorage.com/`) &&
        /[?&]X-Amz-Signature=/.test(mediaUrl));
    if (!allowed) {
      return NextResponse.json(
        { error: "URL attachment harus dari R2/Cloudinary SAMAQU" },
        { status: 400 },
      );
    }
  }

  const { customer } = await getFonnteConfigs();
  if (!customer.enabled || !customer.token) {
    return NextResponse.json(
      { error: "Device Fonnte jalur customer belum aktif atau tokennya kosong" },
      { status: 503 },
    );
  }

  const admin = getSupabaseAdmin();

  let balasanLama = "";
  // Id pesan di Fonnte untuk fitur kutip. Hanya terisi kalau pemanggil meminta `quote: true`.
  let quoteInboxid = "";

  // Anti-dobel level server: satu pesan masuk hanya boleh dibalas sekali.
  // Kalau run lain (atau Claude yang sama) mencoba mengirim lagi dengan inbox_id
  // yang sudah `sent`, permintaannya ditolak sebelum menyentuh Fonnte.
  if (inboxId) {
    const { data: existing } = await admin
      .from("wa_inbox")
      .select("status, replied_at, inboxid, reply_text")
      .eq("id", inboxId)
      .maybeSingle();
    if (!existing) {
      return NextResponse.json({ error: "Pesan masuk tidak ditemukan" }, { status: 404 });
    }
    balasanLama = String(existing.reply_text ?? "");
    if (body?.quote === true && existing.inboxid) quoteInboxid = String(existing.inboxid);
    if (existing.status === "sent") {
      return NextResponse.json(
        { error: "Pesan ini sudah dibalas sebelumnya. Tidak dikirim ulang." },
        { status: 409 },
      );
    }
    // Admin sudah ambil alih / pesan sudah ditutup: bot yang telanjur klaim tidak boleh kirim.
    if (existing.status === "skipped" || existing.status === "failed") {
      return NextResponse.json(
        { error: "Pesan ini sudah ditutup atau diambil alih admin. Bot tidak mengirim." },
        { status: 409 },
      );
    }
  }

  // Pengaman anti-banned: hanya jeda antar pesan. Batas per jam/per hari dihapus
  // supaya balasan tidak tertahan saat chat ramai; jeda tetap dipakai agar nomor
  // tidak dianggap spam oleh WhatsApp.
  const gapSeconds = Number(process.env.WA_SEND_MIN_GAP_SEC || 8);
  const nowMs = Date.now();

  const { data: lastSent } = await admin
    .from("wa_inbox")
    .select("replied_at")
    .not("replied_at", "is", null)
    .order("replied_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const sinceLast = lastSent?.replied_at
    ? nowMs - new Date(lastSent.replied_at).getTime()
    : Number.POSITIVE_INFINITY;

  const releaseClaim = async () => {
    if (!inboxId) return;
    await admin
      .from("wa_inbox")
      .update({ status: "pending", claimed_at: null, updated_at: new Date().toISOString() })
      .eq("id", inboxId);
  };

  // Kill switch di titik kirim: bot (lokal/server, bertanda `x-bot-source`) tidak boleh membalas customer
  // saat mode "off", walau run-nya sudah jalan sebelum tombol ditekan. Mode tak terbaca juga menahan.
  // Admin manusia (tanpa `x-bot-source`) dan kabar ke admin (tanpa inbox_id) tidak terkena.
  if (inboxId && botSourceOf(req)) {
    const mode = await readBotMode();
    if (mode === null || mode === "off") {
      await releaseClaim();
      return NextResponse.json(
        {
          error:
            mode === "off"
              ? "Bot WhatsApp sedang Mati total. Balasan tidak dikirim."
              : "Mode bot tidak terbaca. Balasan ditahan.",
          bot_mode: mode ?? "unknown",
        },
        { status: mode === "off" ? 409 : 503 },
      );
    }
  }

  if (sinceLast < gapSeconds * 1000) {
    await releaseClaim();
    const wait = Math.ceil((gapSeconds * 1000 - sinceLast) / 1000);
    return NextResponse.json(
      { error: `Terlalu cepat. Tunggu ${wait} detik sebelum kirim pesan berikutnya.`, retry_after: wait },
      { status: 429 },
    );
  }

  let sent = await sendFonnteMessage(customer.token, target, message, {
    url: mediaUrl || undefined,
    filename: mediaFilename || undefined,
    inboxid: quoteInboxid || undefined,
  });
  // Kutipan hanya pemanis: kalau Fonnte menolak karena inboxid, kirim ulang tanpa kutipan supaya balasan tidak hilang.
  if (!sent && quoteInboxid) {
    console.error("[WA-QUOTE] Fonnte menolak kutipan, kirim ulang tanpa kutipan:", inboxId);
    sent = await sendFonnteMessage(customer.token, target, message, {
      url: mediaUrl || undefined,
      filename: mediaFilename || undefined,
    });
  }
  const now = new Date().toISOString();

  if (!sent) {
    if (inboxId) {
      const { data: row } = await admin
        .from("wa_inbox")
        .select("attempts")
        .eq("id", inboxId)
        .maybeSingle();
      const attempts = Number(row?.attempts) || 0;
      await admin
        .from("wa_inbox")
        .update({
          status: attempts >= MAX_ATTEMPTS ? "failed" : "pending",
          error: "Fonnte menolak pesan",
          updated_at: now,
        })
        .eq("id", inboxId);
    }
    return NextResponse.json({ error: "Fonnte menolak pesan (cek device/token)" }, { status: 502 });
  }

  if (inboxId) {
    await admin
      .from("wa_inbox")
      .update({
        status: "sent",
        reply_text: gabungBalasan(balasanLama, message, Boolean(mediaUrl && balasanLama)),
        replied_at: now,
        error: null,
        updated_at: now,
        // Simpan lampiran balasan (foto/video) supaya inbox Academy bisa menampilkannya.
        // Hanya ikut kalau memang ada lampiran, jadi pengiriman teks biasa tidak berubah.
        ...(mediaUrl ? { reply_media_url: mediaUrl } : {}),
      })
      .eq("id", inboxId);
  } else if (catatKe) {
    // Hanya riwayat: status tidak disentuh, dan gagal mencatat tidak menggagalkan pesan yang sudah terkirim.
    const { data: row } = await admin
      .from("wa_inbox")
      .select("sender, reply_text")
      .eq("id", catatKe)
      .maybeSingle();
    if (row && normalizeWhatsappTarget(String(row.sender ?? "")) === target) {
      const { error } = await admin
        .from("wa_inbox")
        .update({
          reply_text: gabungBalasan(row.reply_text, message, Boolean(mediaUrl)),
          ...(mediaUrl ? { reply_media_url: mediaUrl } : {}),
        })
        .eq("id", catatKe);
      if (error) console.error("[WA-INBOX] gagal mencatat bubble tambahan:", error.message);
    }
  }

  return NextResponse.json({ sent: true, target });
}

export async function PATCH(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();

  const body = await req.json().catch(() => null);
  const id = String(body?.id ?? "");
  const action = String(body?.action ?? "");
  if (!id || (action !== "skip" && action !== "retry")) {
    return NextResponse.json({ error: "id dan action (skip|retry) wajib" }, { status: 400 });
  }

  const now = new Date().toISOString();
  const patch =
    action === "skip"
      ? { status: "skipped", error: body?.note ? String(body.note) : "dilewati", updated_at: now }
      : { status: "pending", claimed_at: null, updated_at: now };

  const { data, error } = await getSupabaseAdmin()
    .from("wa_inbox")
    .update(patch)
    .eq("id", id)
    .select()
    .maybeSingle();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ item: data });
}
