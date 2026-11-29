import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { isOpsAdmin, unauthorized, opsActorEmail } from "@/lib/ops-auth";
import { getAdminProfile } from "@/lib/ai/config";
import { fetchWithRetry } from "@/lib/ai/provider";
import { defaultFirstFollowup, isActiveTask, normalizeKontak, taskState } from "@/lib/ops-followup";

/**
 * Follow-up jalur Agent (lead ber-PIC "Agent") — tampil di AI Performance, TIDAK di Follow-up admin.
 *
 * GET  → daftar lead Agent yang masih aktif + draf terakhir dari Agent.
 * POST { leadId } → Agent menyusun DRAF pesan follow-up (tidak dikirim). Draf disimpan sebagai
 *                   baris `lead_activities` dengan action "agent_draft". Hasil follow-up dicatat
 *                   lewat /api/ops/followups (aksi "record") seperti biasa.
 */

const AGENT_PIC = "Agent";
const DRAFT_ACTION = "agent_draft";
const DRAFT_MODEL = "deepseek/deepseek-v4.1-flash";

const SYSTEM = `Kamu Agent penjualan SAMAQU (busana muslim pria: thobe, kandora, dll). Tugasmu menulis SATU pesan follow-up WhatsApp ke calon pembeli yang belum closing.
Ini pesan PEMBUKA yang kita kirim duluan setelah customer berhenti membalas. Bukan balasan.
Aturan:
- Bahasa Indonesia santai tapi sopan, sapa "Ka", maksimal 3 kalimat pendek.
- JANGAN mulai dengan salam balasan ("Wa'alaikumussalam", "Waalaikumsalam"). Mulai dengan "Halo Ka" atau "Hai Ka".
- Lanjutkan dari titik TERAKHIR percakapan: kalau pertanyaan terakhir kita belum dijawab, tanyakan lagi dengan kalimat baru. Jangan mengulang hal yang sudah dibahas atau dijawab.
- Produk: pakai yang benar-benar dibahas di chat terakhir. Catatan lead hanyalah asal lead, jangan disebut ("iklan", "cara order") kecuali itu topik terakhir.
- Akhiri dengan satu pertanyaan ringan.
- JANGAN mengarang harga, diskon, stok, ukuran, alamat, kode pos, atau janji apa pun yang tidak tertulis di data di bawah.
- Kalau data kurang, tulis sapaan hangat yang menanyakan apakah masih berminat.
- Keluarkan hanya teks pesannya, tanpa tanda kutip dan tanpa penjelasan.`;

const NO_REPLY_AFTER_MS = 2 * 86400000;

/**
 * Catat hasil otomatis untuk lead Agent yang sudah di-follow-up admin (ada aktivitas `open_wa`) tapi belum
 * dicatat hasilnya: ada chat masuk setelahnya -> "Pelanggan membalas"; 2 hari tanpa chat masuk -> "Belum ada
 * balasan" + jadwal maju 2 hari. Hanya menyentuh lead yang punya `open_wa`; jalur manual (/api/ops/followups)
 * tidak berubah. Idempotent: setelah tercatat (`auto_result`/`result`) lead dilewati.
 */
async function syncAutoResults(admin: ReturnType<typeof getSupabaseAdmin>, leads: any[]) {
  if (!leads.length) return;
  const { data: acts } = await admin
    .from("lead_activities")
    .select("lead_id, action, created_at")
    .in("lead_id", leads.map((l) => l.id))
    .in("action", ["open_wa", "result", "auto_result"])
    .order("created_at", { ascending: false });

  const lastOpen = new Map<string, number>();
  const lastResult = new Map<string, number>();
  for (const a of acts || []) {
    const t = new Date(a.created_at).getTime();
    const map = a.action === "open_wa" ? lastOpen : lastResult;
    if (!map.has(a.lead_id)) map.set(a.lead_id, t);
  }

  const now = Date.now();
  for (const lead of leads) {
    const openAt = lastOpen.get(lead.id);
    if (!openAt || (lastResult.get(lead.id) || 0) > openAt) continue;
    const tail = normalizeKontak(lead.kontak);
    if (!tail || !/^\d+$/.test(tail)) continue;

    const { count } = await admin
      .from("wa_inbox")
      .select("id", { count: "exact", head: true })
      .eq("is_group", false)
      .ilike("sender", `%${tail}`)
      .gt("created_at", new Date(openAt).toISOString());

    let patch: Record<string, unknown> | null = null;
    let outcome = "";
    if ((count || 0) > 0) {
      outcome = "replied";
      patch = { outcome, last_contact_at: new Date(now).toISOString() };
    } else if (now - openAt >= NO_REPLY_AFTER_MS) {
      outcome = "no_reply";
      patch = { outcome, followup_status: "dijadwalkan", next_followup_at: defaultFirstFollowup(new Date(now), 2) };
    }
    if (!patch) continue;

    const { error } = await admin.from("leads").update(patch).eq("id", lead.id);
    if (error) continue;
    await admin.from("lead_activities").insert({
      lead_id: lead.id,
      actor: "Sistem",
      action: "auto_result",
      outcome,
      note: outcome === "replied" ? "Customer membalas setelah follow-up (otomatis)" : "Tidak ada balasan 2 hari setelah follow-up (otomatis)",
      prev_schedule: lead.next_followup_at || null,
      next_schedule: (patch.next_followup_at as string) ?? lead.next_followup_at ?? null,
      source: "auto",
    });
    Object.assign(lead, patch);
  }
}

export async function GET(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();
  const admin = getSupabaseAdmin();

  const { data, error } = await admin
    .from("leads")
    .select("*")
    .eq("pic", AGENT_PIC)
    .eq("do_not_contact", false)
    .in("followup_status", ["baru", "dijadwalkan"])
    .order("next_followup_at", { ascending: true, nullsFirst: false })
    .limit(300);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const leads = (data || []).filter((l) => isActiveTask(l));
  await syncAutoResults(admin, leads).catch((e) => console.error("[AGENT-FOLLOWUP] sync:", e));
  const ids = leads.map((l) => l.id);
  const drafts = new Map<string, { text: string; at: string }>();
  if (ids.length) {
    const { data: acts } = await admin
      .from("lead_activities")
      .select("lead_id, note, created_at")
      .eq("action", DRAFT_ACTION)
      .in("lead_id", ids)
      .order("created_at", { ascending: false });
    for (const a of acts || []) if (!drafts.has(a.lead_id)) drafts.set(a.lead_id, { text: a.note || "", at: a.created_at });
  }

  const items = leads.map((l) => ({
    id: l.id,
    kontak: l.kontak,
    produk: l.produk,
    catatan: l.note_followup || l.catatan || null,
    nextFollowupAt: l.next_followup_at,
    state: taskState(l),
    draft: drafts.get(l.id) || null,
  }));
  const stats = {
    total: items.length,
    terlambat: items.filter((i) => i.state === "terlambat").length,
    hariIni: items.filter((i) => i.state === "hari_ini").length,
    adaDraf: items.filter((i) => i.draft).length,
  };
  return NextResponse.json({ items, stats });
}

export async function POST(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();
  const admin = getSupabaseAdmin();
  const actor = await opsActorEmail(req);

  const body = await req.json().catch(() => ({}));
  const leadId = String(body?.leadId || "");
  if (!leadId) return NextResponse.json({ error: "leadId wajib" }, { status: 400 });

  const { data: lead } = await admin.from("leads").select("*").eq("id", leadId).maybeSingle();
  if (!lead || lead.pic !== AGENT_PIC) return NextResponse.json({ error: "Lead jalur Agent tidak ditemukan" }, { status: 404 });
  if (!isActiveTask(lead)) return NextResponse.json({ error: "Lead ini sudah tidak aktif di follow-up" }, { status: 400 });

  const profile = await getAdminProfile();
  if (!profile.enabled) return NextResponse.json({ error: "Kredensial AI belum tersedia." }, { status: 503 });

  // Riwayat chat WhatsApp lead ini (nomor dicocokkan lewat angka belakang, format 08xx/62xx sama saja).
  const tail = normalizeKontak(lead.kontak);
  let chat = "";
  if (tail && /^\d+$/.test(tail)) {
    const { data: msgs } = await admin
      .from("wa_inbox")
      .select("message, reply_text, created_at")
      .eq("is_group", false)
      .ilike("sender", `%${tail}`)
      .order("created_at", { ascending: false })
      .limit(12);
    const rows = (msgs || []).slice().reverse();
    const wib = (iso: string) => new Date(new Date(iso).getTime() + 7 * 3600000).toISOString().slice(5, 16).replace("T", " ");
    chat = rows
      .flatMap((m) => {
        const t = wib(m.created_at);
        return [
          m.message ? `[${t}] Customer: ${String(m.message).slice(0, 300)}` : "",
          m.reply_text ? `[${t}] Agent: ${String(m.reply_text).slice(0, 300)}` : "",
        ];
      })
      .filter(Boolean)
      .join("\n");
    const last = rows[rows.length - 1];
    if (last) {
      const hari = Math.floor((Date.now() - new Date(last.created_at).getTime()) / 86400000);
      chat += `\n\nPercakapan terakhir ${hari <= 0 ? "hari ini" : `${hari} hari lalu`}; yang bicara terakhir: ${last.reply_text ? "Agent (customer belum menjawab)" : "Customer"}.`;
    }
  }

  const userPrompt = [
    `Produk di data lead: ${lead.produk || "(belum tercatat, simpulkan dari chat)"}`,
    `Asal lead (jangan disebut di pesan): ${lead.note_followup || lead.catatan || "(kosong)"}`,
    `Riwayat chat terakhir (urut dari lama ke baru):\n${chat || "(tidak ada riwayat chat)"}`,
  ].join("\n");

  // DeepSeek lewat Command Code (kredensial sama dengan chat). `reasoning_effort: "off"` mematikan
  // token berpikir (hasil uji model); `chat_template_kwargs` milik provider.ts tidak berpengaruh di sini.
  const res = await fetchWithRetry(
    `${profile.baseUrl.replace(/\/+$/, "")}/chat/completions`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${profile.apiKey}` },
      body: JSON.stringify({
        model: DRAFT_MODEL,
        messages: [
          { role: "system", content: SYSTEM },
          { role: "user", content: userPrompt },
        ],
        temperature: 0.5,
        max_tokens: 300,
        reasoning_effort: "off",
      }),
      signal: AbortSignal.timeout(45_000),
    },
    2,
  );
  if (!res.ok) {
    console.error("[AGENT-FOLLOWUP] provider:", res.status, (await res.text().catch(() => "")).slice(0, 200));
    return NextResponse.json({ error: "Agent sedang tidak bisa menyusun draf. Coba lagi." }, { status: 502 });
  }
  const json = await res.json().catch(() => null);
  const content = String(json?.choices?.[0]?.message?.content || "");
  const text = content.trim().replace(/^["“]|["”]$/g, "").slice(0, 1000);
  if (!text) return NextResponse.json({ error: "Draf kosong. Coba lagi." }, { status: 502 });

  const { error } = await admin.from("lead_activities").insert({
    lead_id: leadId,
    actor,
    action: DRAFT_ACTION,
    note: text,
    source: "agent",
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ ok: true, draft: { text, at: new Date().toISOString() } });
}
