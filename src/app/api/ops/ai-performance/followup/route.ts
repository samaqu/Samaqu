import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { isOpsAdmin, unauthorized, opsActorEmail, opsIdentity } from "@/lib/ops-auth";
import { canManageAllLeads } from "@/lib/lead-guard";
import { progresTimHariIni } from "@/lib/followup-tim";
import { buildFollowupDraft } from "@/lib/followup-draft";
import { getFonnteConfigs, normalizeWhatsappTarget, sendFonnteMessage } from "@/lib/fonnte";
import { defaultFirstFollowup, isActiveTask, jakartaDayBounds, kunciCariKontak, normalizeKontak, ringkasLeadDitemukan, taskState } from "@/lib/ops-followup";

/**
 * Follow-up jalur Agent (lead ber-PIC "Agent") — tampil di AI Performance, TIDAK di Follow-up admin.
 *
 * GET  → daftar lead Agent yang masih aktif + draf terakhir dari Agent.
 * GET ?search= → cari di SEMUA lead. `items` = tugas Agent yang aktif, `lain` = sudah ditutup atau di jalur admin.
 * POST { leadId, action: "send", message } → kirim dari nomor toko dan catat siapa pengirimnya.
 * POST { leadId } → Agent menyusun DRAF pesan follow-up (tidak dikirim). Draf disimpan sebagai
 *                   baris `lead_activities` dengan action "agent_draft". Hasil follow-up dicatat
 *                   lewat /api/ops/followups (aksi "record") seperti biasa.
 */

const AGENT_PIC = "Agent";
const DRAFT_ACTION = "agent_draft";
// Kiriman dari panel dicatat sebagai "open_wa" (hasil otomatis tetap jalan) dengan catatan berawalan ini.
const SENT_PREFIX = "Terkirim lewat panel";
const wibDate = (ms = Date.now()) => new Date(ms + 7 * 3600000).toISOString().slice(0, 10);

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

/** Kiriman hari ini (WIB): per lead untuk kartu, per admin untuk ringkasan kepala staff. */
async function sentToday(admin: ReturnType<typeof getSupabaseAdmin>) {
  const since = new Date(`${wibDate()}T00:00:00+07:00`).toISOString();
  const { data: acts } = await admin
    .from("lead_activities")
    .select("lead_id, actor, note, created_at")
    .eq("action", "open_wa")
    .like("note", `${SENT_PREFIX}%`)
    .gte("created_at", since)
    .limit(500);
  const byLead = new Map<string, { by: string; at: string; edited: boolean }>();
  if (!acts?.length) return { byLead, summary: [] };

  const [{ data: staff }, { data: leads }] = await Promise.all([
    admin.from("admins").select("email, display_name"),
    admin.from("leads").select("id, kontak, status").in("id", acts.map((a) => a.lead_id)),
  ]);
  const names = new Map((staff || []).map((x: any) => [String(x.email || "").toLowerCase(), String(x.display_name || "")]));
  const leadById = new Map((leads || []).map((l: any) => [l.id, l]));
  const rows = new Map<string, { name: string; sent: number; replied: number; closing: number }>();
  for (const a of acts) {
    const name = names.get(String(a.actor).toLowerCase()) || String(a.actor).split("@")[0];
    byLead.set(a.lead_id, { by: name, at: a.created_at, edited: String(a.note).startsWith(`${SENT_PREFIX} (diedit)`) });
    const row = rows.get(name) || { name, sent: 0, replied: 0, closing: 0 };
    row.sent += 1;
    const lead: any = leadById.get(a.lead_id);
    if (lead?.status === "closing") row.closing += 1;
    const tail = normalizeKontak(lead?.kontak);
    if (tail) {
      const { count } = await admin.from("wa_inbox").select("id", { count: "exact", head: true }).eq("is_group", false).ilike("sender", `%${tail}`).gt("created_at", a.created_at);
      if (count) row.replied += 1;
    }
    rows.set(name, row);
  }
  return { byLead, summary: [...rows.values()] };
}

export async function GET(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();
  const admin = getSupabaseAdmin();

  // Satu query + limit memotong kelompok paling akhir: lead terlambat (395) memenuhi 300 baris sehingga lead
  // "hari ini" tidak pernah masuk daftar (21 Des 2026). Jadi diambil per kelompok, lalu digabung.
  const { startIso, endIso } = jakartaDayBounds();
  const kelompok = () =>
    admin
      .from("leads")
      .select("*")
      .eq("pic", AGENT_PIC)
      .eq("do_not_contact", false)
      .in("followup_status", ["baru", "dijadwalkan"])
      .order("next_followup_at", { ascending: true, nullsFirst: false });
  const search = (new URL(req.url).searchParams.get("search") || "").trim();
  const kunci = kunciCariKontak(search);
  if (search && !kunci) return NextResponse.json({ items: [], lain: [] });
  const hasil = await Promise.all(
    search
      ? [admin.from("leads").select("*").ilike("kontak", `%${kunci}%`).order("created_at", { ascending: false }).limit(100)]
      : [
          kelompok().lt("next_followup_at", startIso).limit(200),
          kelompok().gte("next_followup_at", startIso).lt("next_followup_at", endIso).limit(100),
          kelompok().or(`next_followup_at.gte.${endIso},next_followup_at.is.null`).limit(100),
        ],
  );
  const error = hasil.find((h) => h.error)?.error;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const data = hasil.flatMap((h) => h.data || []);

  const leads = data.filter((l) => l.pic === AGENT_PIC && isActiveTask(l));
  await syncAutoResults(admin, leads).catch((e) => console.error("[AGENT-FOLLOWUP] sync:", e));
  const ids = leads.map((l) => l.id);
  const drafts = new Map<string, { text: string; at: string }>();
  if (ids.length) {
    const { data: acts } = await admin
      .from("lead_activities")
      .select("lead_id, note, created_at")
      .in("action", [DRAFT_ACTION, "draft_saved"])
      .in("lead_id", ids)
      .order("created_at", { ascending: false });
    // Draf terbaru menang: buatan Agent atau simpanan admin (draf simpanan kosong = admin menghapus draf).
    for (const a of acts || []) if (!drafts.has(a.lead_id)) drafts.set(a.lead_id, { text: a.note || "", at: a.created_at });
    for (const [id, d] of [...drafts]) if (!d.text.trim()) drafts.delete(id);
  }

  // Urutan antrean: terlambat > hari ini > mendatang; di dalam satu kelompok yang pernah membalas/berminat
  // dulu (paling panas), lalu yang paling lama tidak disentuh (belum pernah dihubungi = paling lama).
  const RANK: Record<string, number> = { terlambat: 0, hari_ini: 1 };
  const warm = (l: any) => (["replied", "interested"].includes(l.outcome) ? 0 : 1);
  const touched = (l: any) => (l.last_contact_at ? new Date(l.last_contact_at).getTime() : 0);
  const sorted = [...leads].sort(
    (a, b) =>
      (RANK[taskState(a)] ?? 2) - (RANK[taskState(b)] ?? 2) ||
      warm(a) - warm(b) ||
      touched(a) - touched(b) ||
      new Date(a.next_followup_at || 0).getTime() - new Date(b.next_followup_at || 0).getTime(),
  );

  const sent = await sentToday(admin);
  const items = sorted.map((l) => ({
    sent: sent.byLead.get(l.id) || null,
    id: l.id,
    kontak: l.kontak,
    produk: l.produk,
    catatan: l.note_followup || l.catatan || null,
    nextFollowupAt: l.next_followup_at,
    state: taskState(l),
    draft: drafts.get(l.id) || null,
  }));
  if (search) {
    const tampil = new Set(ids);
    return NextResponse.json({ items, lain: data.filter((l) => !tampil.has(l.id)).map((l) => ringkasLeadDitemukan(l)) });
  }

  // Daftar di atas dipotong 300 baris, jadi angka ringkasan dihitung terpisah dari SEMUA lead Agent yang aktif
  // (aturan sama dengan `isActiveTask`/`taskState`). Kalau hitungan gagal, jatuh ke angka dari daftar.
  const aktif = () =>
    admin
      .from("leads")
      .select("id", { count: "exact", head: true })
      .eq("pic", AGENT_PIC)
      .eq("do_not_contact", false)
      .in("followup_status", ["baru", "dijadwalkan"])
      .or("outcome.is.null,outcome.not.in.(buy,not_interested,stop)");
  const [cTotal, cLate, cToday] = await Promise.all([
    aktif(),
    aktif().lt("next_followup_at", startIso),
    aktif().gte("next_followup_at", startIso).lt("next_followup_at", endIso),
  ]);
  const hitungOk = !cTotal.error && !cLate.error && !cToday.error;
  // Kemajuan akun yang login: lead Agent berbeda yang hasilnya dicatat hari ini. Gagal baca = 0.
  let selesaiSaya = 0;
  try {
    const me = await opsActorEmail(req);
    if (me) {
      const { data: done } = await admin
        .from("lead_activities")
        .select("lead_id, leads(pic)")
        .eq("action", "result")
        .eq("actor", me)
        .gte("created_at", startIso)
        .lt("created_at", endIso)
        .limit(2000);
      selesaiSaya = new Set((done || []).filter((r: any) => r.leads?.pic === AGENT_PIC).map((r: any) => r.lead_id)).size;
    }
  } catch {
    selesaiSaya = 0;
  }
  const stats = {
    total: hitungOk ? cTotal.count ?? items.length : items.length,
    terlambat: hitungOk ? cLate.count ?? 0 : items.filter((i) => i.state === "terlambat").length,
    hariIni: hitungOk ? cToday.count ?? 0 : items.filter((i) => i.state === "hari_ini").length,
    adaDraf: items.filter((i) => i.draft).length,
    selesaiSaya,
    // Hanya untuk Owner/Leader (penanggung jawab): progres tiap admin hari ini di jalur Agent.
    tim: undefined as undefined | Awaited<ReturnType<typeof progresTimHariIni>>,
  };
  try {
    const siapa = await opsIdentity(req);
    if (siapa && canManageAllLeads({ name: siapa.name, email: siapa.email, role: siapa.role, isBot: siapa.isBot })) {
      stats.tim = await progresTimHariIni(admin, startIso, endIso, "agent");
    }
  } catch {
    stats.tim = undefined;
  }
  return NextResponse.json({ items, stats, sentSummary: sent.summary });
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

  // Kirim satu pesan ke satu lead dari nomor toko; maksimal sekali per hari per lead.
  if (body?.action === "send") {
    const message = String(body?.message || "").trim();
    const digits = String(lead.kontak || "").replace(/\D/g, "");
    if (!message || message.length > 2000) return NextResponse.json({ error: "Isi pesan kosong atau terlalu panjang" }, { status: 400 });
    if (digits.length < 9 || /[a-z]/i.test(String(lead.kontak))) return NextResponse.json({ error: "Kontak lead ini bukan nomor WhatsApp" }, { status: 400 });
    if (lead.do_not_contact) return NextResponse.json({ error: "Customer ini minta tidak dihubungi" }, { status: 400 });
    const { customer } = await getFonnteConfigs();
    if (!customer.enabled || !customer.token) return NextResponse.json({ error: "Fonnte customer belum aktif atau token kosong" }, { status: 503 });

    const { data: last } = await admin.from("lead_activities").select("note").eq("lead_id", leadId).eq("action", DRAFT_ACTION).order("created_at", { ascending: false }).limit(1).maybeSingle();
    const edited = Boolean(last?.note) && String(last?.note).trim() !== message;
    // Dicatat SEBELUM kirim: request_id unik per lead per hari mencegah dua orang mengirim bersamaan.
    const requestId = `kirim-${leadId}-${wibDate()}`;
    const { error: logError } = await admin.from("lead_activities").insert({
      lead_id: leadId,
      actor,
      action: "open_wa",
      note: `${SENT_PREFIX}${edited ? " (diedit)" : ""}: ${message}`,
      source: "office",
      request_id: requestId,
    });
    if (logError) {
      const dobel = logError.code === "23505";
      return NextResponse.json({ error: dobel ? "Lead ini sudah dikirimi hari ini" : logError.message }, { status: dobel ? 409 : 500 });
    }
    if (!(await sendFonnteMessage(customer.token, normalizeWhatsappTarget(lead.kontak), message))) {
      await admin.from("lead_activities").delete().eq("request_id", requestId);
      return NextResponse.json({ error: "Gagal terkirim lewat Fonnte. Tidak dicatat." }, { status: 502 });
    }
    await admin.from("leads").update({ last_contact_at: new Date().toISOString() }).eq("id", leadId);
    return NextResponse.json({ ok: true, edited });
  }

  const draft = await buildFollowupDraft(admin, lead, { withReasons: false });
  if (!draft.ok) return NextResponse.json({ error: draft.error }, { status: draft.status });
  const text = draft.text;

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
