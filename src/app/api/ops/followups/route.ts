import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { isOpsAdmin, unauthorized, opsActorEmail, opsIdentity } from "@/lib/ops-auth";
import { canManageAllLeads, canModifyLead } from "@/lib/lead-guard";
import { progresTimHariIni } from "@/lib/followup-tim";
import { OUTCOMES, jakartaDayBounds, isActiveTask, kunciCariKontak, ringkasLeadDitemukan } from "@/lib/ops-followup";
import { buildFollowupDraft } from "@/lib/followup-draft";
import { linkLeadToOrderNumber } from "@/lib/ops-lead-sync";
import { NOTE_DRAF_APA_ADANYA, NOTE_DRAF_DIEDIT, bandingkanDraf, buildCoaching } from "@/lib/draft-coaching";

/**
 * Follow-up Center — API.
 *
 * GET  ?view=today|overdue|history  → daftar tugas + ringkasan + opsi filter
 * GET  ?view=cari&search=  → cari di SEMUA lead: `items` = tugas aktif, `lain` = sudah ditutup atau jalur Agent
 * POST { action, leadId, ... }      → catat aktivitas follow-up
 *
 * Semua validasi & aturan status dikerjakan di server (bukan hanya di UI).
 */

const OUTCOME_CODES = OUTCOMES.map((o) => o.code) as readonly string[];

/**
 * Draf terakhir per lead: yang disimpan admin (`draft_saved`) atau buatan AI (`draft_ai`), mana yang lebih baru.
 * Draf kosong = dihapus. Draf dianggap TERPAKAI (tidak ditampilkan lagi) kalau lead sudah dihubungi atau dicatat
 * hasilnya sesudah draf itu dibuat, supaya draf lama tidak nyasar ke follow-up berikutnya.
 */
async function muatDraf(admin: ReturnType<typeof getSupabaseAdmin>, leads: any[]) {
  const out = new Map<string, { text: string; at: string; saved: boolean }>();
  for (let i = 0; i < leads.length; i += 100) {
    const chunk = leads.slice(i, i + 100);
    const { data } = await admin
      .from("lead_activities")
      .select("lead_id, action, note, created_at")
      .in("action", ["draft_saved", "draft_ai"])
      .in("lead_id", chunk.map((l) => l.id))
      .order("created_at", { ascending: false })
      .limit(1000);
    const byId = new Map(chunk.map((l) => [l.id, l]));
    const seen = new Set<string>();
    for (const a of data || []) {
      if (seen.has(a.lead_id)) continue;
      seen.add(a.lead_id);
      const text = String(a.note || "");
      const lead = byId.get(a.lead_id);
      const terpakai = lead?.last_contact_at && new Date(lead.last_contact_at).getTime() >= new Date(a.created_at).getTime();
      if (!text.trim() || terpakai) continue;
      out.set(a.lead_id, { text, at: a.created_at, saved: a.action === "draft_saved" });
    }
  }
  return out;
}

function keTugas(l: any, draf: Awaited<ReturnType<typeof muatDraf>>) {
  return {
    draft: draf.get(l.id) || null,
    id: l.id,
    kontak: l.kontak,
    produk: l.produk,
    sumber: l.sumber,
    pic: l.pic,
    status: l.status,
    followupStatus: l.followup_status,
    outcome: l.outcome,
    note: l.note_followup,
    nominal: l.nominal,
    lastContactAt: l.last_contact_at,
    nextFollowupAt: l.next_followup_at,
    catatan: l.catatan,
    tanggal: l.tanggal,
  };
}

function validDateOrNull(v: unknown): string | null {
  if (!v || typeof v !== "string") return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export async function GET(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();

  const sp = new URL(req.url).searchParams;
  const view = (sp.get("view") || "today").toLowerCase();
  const search = kunciCariKontak(sp.get("search") || "");
  const pic = sp.get("pic") || "";
  const sumber = sp.get("sumber") || "";
  const limit = Math.min(Math.max(parseInt(sp.get("limit") || "200", 10) || 200, 1), 500);

  const admin = getSupabaseAdmin();
  const { startIso, endIso } = jakartaDayBounds();

  // ── Coaching: pemakaian draf per admin (30 hari). Hanya Owner dan Leader. ──
  if (view === "coaching") {
    const me = await opsIdentity(req);
    if (!me || !canManageAllLeads({ name: me.name, email: me.email, role: me.role, isBot: me.isBot })) {
      return NextResponse.json({ error: "Hanya untuk Owner dan Leader" }, { status: 403 });
    }
    const since = new Date(Date.now() - 30 * 86400000).toISOString();
    const cols = "lead_id, actor, action, note, outcome, created_at";
    const { data: drafts, error: dErr } = await admin
      .from("lead_activities")
      .select(cols)
      .eq("action", "draft_ai")
      .gte("created_at", since)
      .limit(5000);
    if (dErr) return NextResponse.json({ error: dErr.message }, { status: 500 });

    const leadIds = Array.from(new Set((drafts || []).map((d) => d.lead_id)));
    const acts: any[] = [];
    const status = new Map<string, string | null>();
    for (let i = 0; i < leadIds.length; i += 150) {
      const chunk = leadIds.slice(i, i + 150);
      const [{ data: a }, { data: l }] = await Promise.all([
        admin.from("lead_activities").select(cols).in("lead_id", chunk).in("action", ["open_wa", "draft_copy", "draft_saved", "result", "auto_result"]).gte("created_at", since),
        admin.from("leads").select("id, status").in("id", chunk),
      ]);
      acts.push(...(a || []));
      for (const row of l || []) status.set(row.id, row.status);
    }

    const { data: staff } = await admin.from("admins").select("email, display_name");
    const names = new Map((staff || []).map((s: any) => [String(s.email || "").toLowerCase(), s.display_name as string]));
    const nameOf = (actor: string) => names.get(actor.toLowerCase()) || actor.split("@")[0];

    return NextResponse.json({ view, rows: buildCoaching(drafts || [], acts, status, nameOf), days: 30 });
  }

  // ── Ringkasan tugas (dihitung dari database, bukan angka statis) ──
  //   noReply     : lead aktif yang belum membalas (status, boleh punya jadwal)
  //   unscheduled : lead aktif yang belum punya jadwal → antrean "Perlu Dijadwalkan"
  //   today/overdue: tugas terjadwal yang jatuh tempo hari ini / sudah lewat (batas hari WIB)
  const nonTerminalOutcome = "outcome.is.null,outcome.eq.no_reply,outcome.eq.replied,outcome.eq.interested";
  // Lead jalur Agent (PIC "Agent") diurus di AI Performance, disembunyikan total dari halaman admin ini.
  const notAgent = "pic.is.null,pic.neq.Agent";
  const [overdueQ, todayQ, noReplyQ, unscheduledQ] = await Promise.all([
    admin
      .from("leads")
      .select("id", { count: "exact", head: true })
      .eq("followup_status", "dijadwalkan")
      .eq("do_not_contact", false)
      .or(notAgent)
      .not("next_followup_at", "is", null)
      .lt("next_followup_at", startIso),
    admin
      .from("leads")
      .select("id", { count: "exact", head: true })
      .eq("followup_status", "dijadwalkan")
      .eq("do_not_contact", false)
      .or(notAgent)
      .gte("next_followup_at", startIso)
      .lt("next_followup_at", endIso),
    admin
      .from("leads")
      .select("id", { count: "exact", head: true })
      .eq("do_not_contact", false)
      .or(notAgent)
      .in("followup_status", ["baru", "dijadwalkan"])
      .or("outcome.is.null,outcome.eq.no_reply"),
    admin
      .from("leads")
      .select("id", { count: "exact", head: true })
      .eq("do_not_contact", false)
      .or(notAgent)
      .in("followup_status", ["baru", "dijadwalkan"])
      .is("next_followup_at", null)
      .or(nonTerminalOutcome),
  ]);

  // Kemajuan akun yang login: lead berbeda (bukan jalur Agent) yang hasilnya dicatat HARI INI. Gagal baca = 0.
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
      selesaiSaya = new Set((done || []).filter((r: any) => r.leads?.pic !== "Agent").map((r: any) => r.lead_id)).size;
    }
  } catch {
    selesaiSaya = 0;
  }

  const stats = {
    overdue: overdueQ.count || 0,
    today: todayQ.count || 0,
    noReply: noReplyQ.count || 0,
    unscheduled: unscheduledQ.count || 0,
    selesaiSaya,
    // Hanya untuk Owner/Leader (penanggung jawab): progres tiap admin hari ini.
    tim: undefined as undefined | Awaited<ReturnType<typeof progresTimHariIni>>,
  };
  try {
    const siapa = await opsIdentity(req);
    if (siapa && canManageAllLeads({ name: siapa.name, email: siapa.email, role: siapa.role, isBot: siapa.isBot })) {
      stats.tim = await progresTimHariIni(admin, startIso, endIso, "biasa");
    }
  } catch {
    stats.tim = undefined;
  }

  // ── Opsi filter (PIC & sumber) dari data yang ada ──
  const { data: optRows } = await admin.from("leads").select("pic, sumber").limit(2000);
  const pics = Array.from(new Set((optRows || []).map((r) => r.pic).filter((p) => p && p !== "Agent"))) as string[];
  const sumbers = Array.from(new Set((optRows || []).map((r) => r.sumber).filter(Boolean))) as string[];

  // ── Riwayat satu lead (dipakai drawer Catat Hasil) ──
  if (view === "lead") {
    const leadId = sp.get("leadId") || "";
    if (!leadId) return NextResponse.json({ error: "leadId wajib" }, { status: 400 });
    const { data, error } = await admin
      .from("lead_activities")
      .select("id, action, outcome, note, actor, prev_schedule, next_schedule, created_at")
      .eq("lead_id", leadId)
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({
      view,
      items: (data || []).map((a: any) => ({
        id: a.id,
        action: a.action,
        outcome: a.outcome,
        note: a.note,
        actor: a.actor,
        prevSchedule: a.prev_schedule,
        nextSchedule: a.next_schedule,
        createdAt: a.created_at,
      })),
      stats,
      options: { pics, sumbers },
    });
  }

  // ── Riwayat aktivitas ──
  if (view === "history") {
    // ?actions=result,open_wa: hanya jenis aktivitas itu, supaya jatah baris tidak habis oleh aktivitas lain.
    const actions = (sp.get("actions") || "").split(",").map((s) => s.trim()).filter(Boolean);
    let histQuery = admin
      .from("lead_activities")
      .select(
        `id, lead_id, actor, action, outcome, note, prev_schedule, next_schedule, created_at, leads${search ? "!inner" : ""}(id, kontak, produk, sumber, pic, nominal)`,
      )
      .order("created_at", { ascending: false });
    if (actions.length) histQuery = histQuery.in("action", actions);
    if (search) histQuery = histQuery.ilike("leads.kontak", `%${search}%`);
    const { data, error } = await histQuery.limit(limit);

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    let items = (data || []).map((a: any) => ({
      id: a.id,
      leadId: a.lead_id,
      actor: a.actor,
      action: a.action,
      outcome: a.outcome,
      note: a.note,
      prevSchedule: a.prev_schedule,
      nextSchedule: a.next_schedule,
      createdAt: a.created_at,
      kontak: a.leads?.kontak || "",
      produk: a.leads?.produk || null,
      sumber: a.leads?.sumber || null,
      pic: a.leads?.pic || null,
    }));

    // Laporan kerja admin meminta ?agent=1 supaya hasil follow-up di lead jalur Agent ikut terhitung.
    if (sp.get("agent") !== "1") items = items.filter((i) => i.pic !== "Agent");
    if (pic) items = items.filter((i) => i.pic === pic);
    if (sumber) items = items.filter((i) => i.sumber === sumber);

    return NextResponse.json({ view, items, stats, options: { pics, sumbers } });
  }

  // ── Pencarian: semua lead, tanpa saringan status atau jalur ──
  if (view === "cari") {
    if (!search) return NextResponse.json({ view, items: [], lain: [], stats, options: { pics, sumbers } });
    let q = admin.from("leads").select("*").ilike("kontak", `%${search}%`).order("created_at", { ascending: false }).limit(100);
    if (pic) q = q.eq("pic", pic);
    if (sumber) q = q.eq("sumber", sumber);
    const { data, error } = await q;
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    const tugas = (data || []).filter((l) => l.pic !== "Agent" && isActiveTask(l));
    const draf = await muatDraf(admin, tugas);
    return NextResponse.json({
      view,
      items: tugas.map((l) => keTugas(l, draf)),
      lain: (data || []).filter((l) => !tugas.includes(l)).map((l) => ringkasLeadDitemukan(l)),
      stats,
      options: { pics, sumbers },
    });
  }

  // ── Belum punya jadwal (antrean utama supaya lead tidak "menggantung") ──
  if (view === "unscheduled") {
    let q = admin
      .from("leads")
      .select("*")
      .eq("do_not_contact", false)
      .or(notAgent)
      .in("followup_status", ["baru", "dijadwalkan"])
      .is("next_followup_at", null)
      .or(nonTerminalOutcome)
      .order("created_at", { ascending: true })
      .limit(limit);
    if (search) q = q.ilike("kontak", `%${search}%`);
    if (pic) q = q.eq("pic", pic);
    if (sumber) q = q.eq("sumber", sumber);

    const { data, error } = await q;
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    const drafBelum = await muatDraf(admin, data || []);
    return NextResponse.json({
      view,
      items: (data || []).map((l) => keTugas(l, drafBelum)),
      stats,
      options: { pics, sumbers },
    });
  }

  // ── Tugas aktif (hari ini / terlambat) ──
  let query = admin
    .from("leads")
    .select("*")
    .eq("followup_status", "dijadwalkan")
    .eq("do_not_contact", false)
    .or(notAgent)
    .not("next_followup_at", "is", null)
    .order("next_followup_at", { ascending: true })
    .limit(limit);

  query = view === "overdue"
    ? query.lt("next_followup_at", startIso)
    : query.gte("next_followup_at", startIso).lt("next_followup_at", endIso);

  if (search) query = query.ilike("kontak", `%${search}%`);
  if (pic) query = query.eq("pic", pic);
  if (sumber) query = query.eq("sumber", sumber);

  const { data, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const barisAktif = (data || []).filter((l) => isActiveTask(l));
  const drafAktif = await muatDraf(admin, barisAktif);
  const items = barisAktif.map((l) => keTugas(l, drafAktif));

  return NextResponse.json({ view, items, stats, options: { pics, sumbers } });
}

export async function POST(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();

  const admin = getSupabaseAdmin();
  const actor = await opsActorEmail(req);

  try {
    const body = await req.json();
    const action = String(body?.action || "");
    const leadId = String(body?.leadId || "");
    const requestId = body?.requestId ? String(body.requestId) : null;
    if (!leadId) return NextResponse.json({ error: "leadId wajib" }, { status: 400 });

    const { data: lead } = await admin.from("leads").select("*").eq("id", leadId).maybeSingle();
    if (!lead) return NextResponse.json({ error: "Lead tidak ditemukan" }, { status: 404 });

    const nowIso = new Date().toISOString();
    const prevSchedule = lead.next_followup_at || null;

    // ── Buka WhatsApp: catat percobaan kontak (bukan klaim pesan terkirim) ──
    if (action === "open_wa") {
      await admin.from("leads").update({ last_contact_at: nowIso }).eq("id", leadId);
      // Dibuka dengan teks dari lembar draf: catat apa adanya atau diedit (bahan coaching).
      let note = "Membuka WhatsApp untuk follow-up";
      const draftText = typeof body.draftText === "string" ? body.draftText : "";
      if (draftText.trim()) {
        const { data: asli } = await admin
          .from("lead_activities")
          .select("note")
          .eq("lead_id", leadId)
          .eq("action", "draft_ai")
          .eq("actor", actor)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (asli?.note) note = bandingkanDraf(draftText, asli.note) === "apa_adanya" ? NOTE_DRAF_APA_ADANYA : NOTE_DRAF_DIEDIT;
      }
      const { error } = await admin.from("lead_activities").insert({
        lead_id: leadId,
        actor,
        action: "open_wa",
        note,
        source: "office",
        request_id: requestId,
      });
      if (error && error.code !== "23505") return NextResponse.json({ error: error.message }, { status: 500 });
      return NextResponse.json({ ok: true, duplicate: error?.code === "23505" });
    }

    // ── Admin menyalin draf (bahan coaching) ──
    if (action === "copy_draft") {
      await admin.from("lead_activities").insert({ lead_id: leadId, actor, action: "draft_copy", note: "Menyalin draf", source: "office" });
      return NextResponse.json({ ok: true });
    }

    // ── Draf pesan follow-up + "Kenapa begini" (admin belajar closing). Tidak mengirim apa pun. ──
    if (action === "draft") {
      if (!isActiveTask(lead)) return NextResponse.json({ error: "Lead ini sudah tidak aktif di follow-up" }, { status: 400 });
      const draft = await buildFollowupDraft(admin, lead, { withReasons: true });
      if (!draft.ok) return NextResponse.json({ error: draft.error }, { status: draft.status });
      await admin.from("lead_activities").insert({
        lead_id: leadId,
        actor,
        action: "draft_ai",
        note: draft.text,
        source: "office",
      });
      return NextResponse.json({ ok: true, draft: { text: draft.text, reasons: draft.reasons, chatRows: draft.chatRows } });
    }

    // ── Simpan draf pesan (hasil editan admin; kosong = hapus draf) ──
    if (action === "save_draft") {
      const text = String(body?.text ?? "").slice(0, 4000);
      const { error: dErr } = await admin.from("lead_activities").insert({
        lead_id: leadId,
        actor,
        action: "draft_saved",
        note: text,
        source: "office",
      });
      if (dErr) return NextResponse.json({ error: dErr.message }, { status: 500 });
      return NextResponse.json({ ok: true, at: nowIso, empty: !text.trim() });
    }

    // ── Jadwalkan ulang ──
    if (action === "schedule") {
      const next = validDateOrNull(body.nextSchedule);
      if (!next) return NextResponse.json({ error: "Jadwal tidak valid" }, { status: 400 });
      const { error } = await admin
        .from("leads")
        .update({ next_followup_at: next, followup_status: "dijadwalkan" })
        .eq("id", leadId);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      await admin.from("lead_activities").insert({
        lead_id: leadId,
        actor,
        action: "schedule",
        prev_schedule: prevSchedule,
        next_schedule: next,
        source: "office",
        request_id: requestId,
      });
      return NextResponse.json({ ok: true, nextSchedule: next });
    }

    // ── Tautkan lead ke order lewat nomor order (mis. lead IG yang tidak bisa dicocokkan lewat nomor HP) ──
    if (action === "link_order") {
      const me = await opsIdentity(req);
      if (!me) return unauthorized();
      const access = canModifyLead({ name: me.name, email: me.email, role: me.role, isBot: me.isBot }, lead.pic);
      if (!access.ok) return NextResponse.json({ error: access.message, code: "lead_read_only" }, { status: 403 });
      const result = await linkLeadToOrderNumber(admin, { leadId, orderNumber: String(body?.orderNumber || ""), actor });
      if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
      return NextResponse.json({ ok: true, nominal: result.nominal, orderNumber: result.orderNumber });
    }

    // ── Set PIC ──
    if (action === "set_pic") {
      // Memindahkan PIC mengubah kepemilikan lead, jadi aturannya sama dengan ubah lead: hanya pemilik, Owner, dan Leader.
      const me = await opsIdentity(req);
      if (!me) return unauthorized();
      const access = canModifyLead({ name: me.name, email: me.email, role: me.role, isBot: me.isBot }, lead.pic);
      if (!access.ok) return NextResponse.json({ error: access.message, code: "lead_read_only" }, { status: 403 });
      const pic = body.pic ? String(body.pic).trim() : null;
      const { error } = await admin.from("leads").update({ pic }).eq("id", leadId);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      await admin.from("lead_activities").insert({
        lead_id: leadId,
        actor,
        action: "set_pic",
        note: pic ? `PIC: ${pic}` : "PIC dikosongkan",
        source: "office",
        request_id: requestId,
      });
      return NextResponse.json({ ok: true, pic });
    }

    // ── Catat hasil follow-up ──
    if (action === "record") {
      const outcome = String(body?.outcome || "");
      if (!OUTCOME_CODES.includes(outcome)) {
        return NextResponse.json({ error: "Hasil follow-up tidak valid" }, { status: 400 });
      }
      const note = body?.note ? String(body.note).trim() : null;
      const nextSchedule = validDateOrNull(body?.nextSchedule);
      const lostReason = body?.lostReason ? String(body.lostReason).trim() : null;

      const patch: Record<string, unknown> = {
        outcome,
        note_followup: note,
        last_contact_at: nowIso,
      };

      if (outcome === "no_reply" || outcome === "replied" || outcome === "interested") {
        patch.followup_status = nextSchedule ? "dijadwalkan" : "baru";
        patch.next_followup_at = nextSchedule;
      } else if (outcome === "buy") {
        // Lead yang sudah membeli tidak boleh jadi tugas aktif lagi (brief: hindari tugas palsu).
        patch.followup_status = "selesai";
        patch.next_followup_at = null;
      } else if (outcome === "not_interested") {
        if (!lostReason) return NextResponse.json({ error: "Alasan tidak berminat wajib diisi" }, { status: 400 });
        patch.followup_status = "lost";
        patch.lost_reason = lostReason;
        patch.next_followup_at = null;
      } else if (outcome === "stop") {
        patch.followup_status = "dnd";
        patch.do_not_contact = true;
        patch.next_followup_at = null;
      }

      const { error: upErr } = await admin.from("leads").update(patch).eq("id", leadId);
      if (upErr) return NextResponse.json({ error: upErr.message }, { status: 500 });

      const { error: actErr } = await admin.from("lead_activities").insert({
        lead_id: leadId,
        actor,
        action: "result",
        outcome,
        note,
        prev_schedule: prevSchedule,
        next_schedule: (patch.next_followup_at as string) ?? null,
        source: "office",
        request_id: requestId,
      });

      // Anti duplikat: kalau requestId sudah pernah tersimpan, jangan gagal — cukup tandai
      if (actErr && actErr.code !== "23505") {
        return NextResponse.json({ error: actErr.message }, { status: 500 });
      }
      if (outcome === "stop") {
        // pastikan tidak ada tugas aktif tersisa untuk lead ini
        await admin.from("leads").update({ next_followup_at: null }).eq("id", leadId);
      }

      return NextResponse.json({ ok: true, duplicate: actErr?.code === "23505", lead: { ...lead, ...patch } });
    }

    return NextResponse.json({ error: "Aksi tidak dikenal" }, { status: 400 });
  } catch (e) {
    console.error("[OPS] followups POST:", e);
    return NextResponse.json({ error: "Gagal menyimpan hasil follow-up" }, { status: 500 });
  }
}
