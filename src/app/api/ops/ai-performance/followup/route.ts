import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { isOpsAdmin, unauthorized, opsActorEmail } from "@/lib/ops-auth";
import { buildFollowupDraft } from "@/lib/followup-draft";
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

  const items = sorted.map((l) => ({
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
