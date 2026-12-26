import { NextRequest, NextResponse } from "next/server";
import { forbidden, opsIdentity, unauthorized } from "@/lib/ops-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { wibDay } from "@/lib/absensi";
import { coverageCounts, effectiveStartMs, loadEpisodes, loadLeadRows, loadSlaConfig, resolveRange } from "@/lib/performa-data";
import { bandingBulanLalu, dataBulanLalu, growth, hitungClosing, hitungOrderUlang, leadsBulan, orderTanpaLead, productsSold } from "@/lib/ai-closing-lead";
import { isOwnLead } from "@/lib/lead-guard";
import type { CatatanNilai, NilaiHari } from "@/lib/nilai-kerja";
import { jakartaMonthBounds } from "@/lib/ops-followup";
import { countBot, countMine, countTeam, countUnassigned } from "@/lib/lead-stats";
import { summarizeAdmin, summarizeBot, summarizeTeam, validateSlaInput, type Episode } from "@/lib/sla";

/**
 * Performa Admin (kecepatan respons chat WhatsApp + SLA). Rumus ada di `lib/sla.ts` (modul murni yang diuji),
 * pemuatan data di `lib/performa-data.ts` (dipakai juga PDF Bot vs Admin).
 *
 *  GET /api/ops/performa?from=YYYY-MM-DD&to=YYYY-MM-DD   (WIB, default hari ini, maksimal 62 hari)
 *    - SEMUA peran hanya menerima data DIRINYA SENDIRI (ditangani, rata-rata respons, terlambat, SLA, rincian per hari,
 *      chat yang menunggu). Data admin lain tidak pernah dikirim.
 *    - Owner/Leader tambahan: ringkasan GABUNGAN Bot vs Admin (tanpa nama per orang) untuk dibawa ke Ardo, dan
 *      `comparison.admins` = rincian PER ADMIN (hanya untuk layar Owner/Leader; PDF tetap tanpa nama).
 *  GET /api/ops/performa?month=YYYY-MM   → hanya `penjualan` sebulan: lead, closing, nominal, follow-up, dan
 *      produk terjual, nilai kerja harian, dan pesan bulanan per admin (penulisannya di `nilai/route.ts`). Admin biasa hanya menerima miliknya sendiri; Owner/Leader menerima semua admin aktif.
 *  PUT /api/ops/performa   → simpan pengaturan SLA (hanya Owner/Leader; divalidasi ketat).
 *
 * Hanya MEMBACA wa_inbox / wa_admin_replies / wa_chat_owner; satu-satunya tulisan adalah baris pengaturan wa_sla_config.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "no-store, private" };

type Db = ReturnType<typeof getSupabaseAdmin>;
type Orang = { userId: string; name: string; email: string };

/** "2026-12" → "2026-12-31" */
const akhirBulan = (bulan: string) => new Date(Date.UTC(Number(bulan.slice(0, 4)), Number(bulan.slice(5)), 0)).toISOString().slice(0, 10);

/** Admin manusia yang masih aktif. */
async function adminAktif(db: Db): Promise<Orang[]> {
  const { data, error } = await db.from("admins").select("user_id, display_name, email, active, is_bot");
  if (error) throw new Error(error.message);
  return (data || [])
    .filter((a) => a.is_bot !== true && a.active !== false)
    .map((a) => {
      const email = String(a.email || "");
      return { email, name: String(a.display_name || "").trim() || email.split("@")[0], userId: String(a.user_id) };
    });
}

/** Customer berbeda yang hasil follow-up-nya dicatat tiap admin (kunci = email huruf kecil). */
async function followupPerAdmin(db: Db, startIso: string, endIso: string): Promise<Map<string, Set<string>>> {
  const hasil = new Map<string, Set<string>>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from("lead_activities")
      .select("actor, lead_id")
      .eq("action", "result")
      .gte("created_at", startIso)
      .lt("created_at", endIso)
      .order("id")
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const r of data || []) {
      const key = String(r.actor || "").toLowerCase();
      if (!hasil.has(key)) hasil.set(key, new Set());
      hasil.get(key)!.add(String(r.lead_id));
    }
    if (!data || data.length < 1000) return hasil;
  }
}

/** Nilai kerja harian (tanggal terbaru dulu) dan pesan bulan itu, hanya untuk admin yang diminta. */
async function nilaiPerAdmin(db: Db, bulan: string, userIds: string[]) {
  const [nilai, pesan] = await Promise.all([
    db.from("admin_nilai_harian").select("user_id, tanggal, catatan, bagus").in("user_id", userIds).gte("tanggal", `${bulan}-01`).lte("tanggal", akhirBulan(bulan)).order("tanggal", { ascending: false }),
    db.from("admin_pesan_bulanan").select("user_id, pesan, dari").in("user_id", userIds).eq("bulan", bulan),
  ]);
  const error = nilai.error || pesan.error;
  if (error) throw new Error(error.message);
  return (userId: string) => {
    const p = (pesan.data || []).find((r) => r.user_id === userId);
    return {
      hari: (nilai.data || [])
        .filter((r) => r.user_id === userId)
        .map((r): NilaiHari => ({ tanggal: String(r.tanggal), catatan: r.catatan as CatatanNilai[], bagus: String(r.bagus) })),
      pesan: p?.pesan ? { isi: String(p.pesan), dari: String(p.dari) } : null,
    };
  };
}

/** Hasil jualan per admin sebulan. Rumus closing dan nominal sama dengan AI Performance (`lib/ai-closing-lead.ts`). */
async function penjualanBulan(db: Db, value: string | null, orang: Orang[]) {
  const month = jakartaMonthBounds(value);
  const banding = bandingBulanLalu(month.value);
  const [rows, orders, { rows: lalu, orders: ordersLalu, penuh }, followup, nilai] = await Promise.all([
    leadsBulan(db, month),
    orderTanpaLead(db, month),
    dataBulanLalu(db, banding),
    followupPerAdmin(db, month.startIso, month.endIso),
    nilaiPerAdmin(db, month.value, orang.map((o) => o.userId)),
  ]);
  const admins = await Promise.all(
    orang.map(async (o) => {
      const milik = (pic: string | null) => isOwnLead({ name: o.name, email: o.email, role: "admin" }, pic);
      const kini = hitungClosing(rows, milik);
      const dulu = hitungClosing(lalu, milik);
      const ulang = hitungOrderUlang(rows, orders, milik);
      const nominal = kini.nominal + ulang.nominal;
      const ulangLalu = hitungOrderUlang(lalu, ordersLalu, milik);
      const nominalLalu = dulu.nominal + ulangLalu.nominal;
      const tanpaOrder = hitungClosing(rows.filter((r) => !r.order_number), milik);
      return {
        userId: o.userId,
        name: o.name,
        leads: rows.filter((r) => milik(r.pic)).length,
        closing: kini.count,
        nominal,
        ulang: { count: ulang.count, nominal: ulang.nominal },
        tanpaOrder: { closing: tanpaOrder.count, nominal: tanpaOrder.nominal },
        /** Bulan sebelumnya di rentang pembanding; `penuh` = penjualan bulan lalu sebulan penuh. */
        lalu: { penuh: hitungClosing(penuh.rows, milik).nominal + hitungOrderUlang(penuh.rows, penuh.orders, milik).nominal, leads: lalu.filter((r) => milik(r.pic)).length, closing: dulu.count, nominal: nominalLalu, ulang: { count: ulangLalu.count, nominal: ulangLalu.nominal } },
        growth: { closing: growth(kini.count, dulu.count), nominal: growth(nominal, nominalLalu) },
        nilai: nilai(o.userId),
        followup: followup.get(o.email.toLowerCase())?.size || 0,
        // Daftar produk gagal dimuat = bagian itu kosong, angka lain tetap tampil.
        produk: await productsSold(db, [...kini.orderNumbers, ...ulang.orderNumbers], true).catch((error) => {
          console.error("[PERFORMA] Gagal menghitung produk terjual:", error instanceof Error ? error.message : error);
          return null;
        }),
      };
    }),
  );
  return { bulan: month.value, label: month.label, labelLalu: banding.label, namaPenuh: banding.berjalan ? banding.namaPenuh : null, totalLeads: rows.length, admins: admins.sort((a, b) => b.nominal - a.nominal || a.name.localeCompare(b.name)) };
}

export async function GET(req: NextRequest) {
  const me = await opsIdentity(req);
  if (!me) return unauthorized();

  const nowMs = Date.now();
  const params = new URL(req.url).searchParams;
  const canManage = me.role === "owner" || me.role === "leader";
  const db = getSupabaseAdmin();
  const identity = { email: me.email, name: me.name || me.email.split("@")[0], userId: me.userId };

  if (params.has("month")) {
    try {
      const penjualan = await penjualanBulan(db, params.get("month"), canManage ? await adminAktif(db) : [identity]);
      return NextResponse.json({ penjualan, canManage }, { headers: noStore });
    } catch (error) {
      console.error("[PERFORMA] Gagal menghitung penjualan admin:", error instanceof Error ? error.message : error);
      return NextResponse.json({ error: "Gagal memuat penjualan admin. Coba muat ulang." }, { status: 500, headers: noStore });
    }
  }

  const range = resolveRange(params, nowMs);
  const cfg = await loadSlaConfig(db);

  const loaded = await loadEpisodes(db, range, cfg, nowMs);
  if ("error" in loaded) return NextResponse.json({ error: loaded.error }, { status: 500, headers: noStore });
  const allEpisodes = loaded.episodes;
  // ATURAN BARU berlaku mulai `effectiveFrom`: statistik ADMIN hanya dari chat yang mulai sejak tanggal itu. Statistik
  // BOT tetap memakai seluruh periode (bot sudah berjalan sebelum aturan ini).
  const effectiveMs = effectiveStartMs(cfg);
  const episodes = allEpisodes.filter((e) => e.startAt >= effectiveMs);

  // PIC chat: hanya milik pemanggil yang dibaca (data PIC orang lain tidak dibutuhkan).
  const { data: ownRows } = await db.from("wa_chat_owner").select("sender").eq("owner_user_id", me.userId).limit(5000);
  const mine = new Set((ownRows || []).map((r) => String(r.sender)));
  const picOf = (sender: string) => (mine.has(sender) ? me.userId : null);

  const perf = summarizeAdmin(episodes, cfg, identity, picOf);

  // Lead yang dicatat (PIC = pemanggil) dan yang jadi closing. Gagal membaca lead tidak boleh menjatuhkan halaman (leads = null).
  const leadLoad = await loadLeadRows(db, range);
  const leadRows = "rows" in leadLoad ? leadLoad.rows : null;
  const leads = leadRows ? countMine(leadRows, { name: identity.name, email: me.email, role: me.role, isBot: me.isBot }, cfg.effectiveFrom) : null;

  // Rincian per hari (hari mulai episode, WIB), terbaru di atas.
  const byDay = new Map<string, Episode[]>();
  for (const e of episodes) {
    const k = wibDay(e.startAt);
    const list = byDay.get(k);
    if (list) list.push(e);
    else byDay.set(k, [e]);
  }
  const daily = [...byDay.entries()]
    .map(([day, list]) => ({ day, perf: summarizeAdmin(list, cfg, identity, picOf) }))
    .filter((d) => d.perf.handled > 0)
    .sort((a, b) => (a.day < b.day ? 1 : -1));

  // Chat yang sedang menunggu dan PIC-nya pemanggil. Nomor dan nama pelanggan ditampilkan LENGKAP: ini daftar kerja
  // milik admin itu sendiri (bukan data orang lain), dan ia perlu tahu siapa yang harus dibalas.
  const waitingEps = episodes
    .filter((e) => e.responder.kind === "none" && !e.stale && picOf(e.sender) === me.userId)
    .sort((a, b) => b.bizMin - a.bizMin)
    .slice(0, 20);
  const names = new Map<string, string>();
  if (waitingEps.length > 0) {
    const { data: nameRows } = await db
      .from("wa_inbox")
      .select("sender, sender_name")
      .in("sender", waitingEps.map((e) => e.sender))
      .order("created_at", { ascending: false })
      .limit(600);
    for (const r of nameRows || []) {
      const s = String(r.sender);
      const n = String(r.sender_name || "").trim();
      if (n && !names.has(s)) names.set(s, n);
    }
  }
  const waiting = waitingEps
    .map((e) => ({
      sender: e.sender,
      name: names.get(e.sender) || "",
      startAt: new Date(e.startAt).toISOString(),
      waitMin: Math.round(e.bizMin * 10) / 10,
      inHours: e.startedInHours,
      level: !e.startedInHours ? "luar-jam" : e.bizMin > cfg.lateMin ? "late" : e.bizMin > cfg.warningMin ? "warning" : "ok",
    }));

  // Rincian PER ADMIN: hanya Owner/Leader (penanggung jawab tim). Memakai rumus yang sama dengan ringkasan diri sendiri
  // (summarizeAdmin) dan hitungan lead yang sama (countMine), jadi angkanya identik dengan yang dilihat admin itu sendiri.
  let perAdmin: { userId: string; name: string; perf: ReturnType<typeof summarizeAdmin>; leads: ReturnType<typeof countMine> | null }[] | null = null;
  if (canManage) {
    const ownerOf = new Map<string, string>();
    for (let from = 0; ; from += 1000) {
      const { data: page } = await db.from("wa_chat_owner").select("sender, owner_user_id").range(from, from + 999);
      for (const r of page || []) ownerOf.set(String(r.sender), String(r.owner_user_id));
      if (!page || page.length < 1000) break;
    }
    perAdmin = (await adminAktif(db))
      .map((who) => {
        const { email, name, userId } = who;
        return {
          userId,
          name,
          perf: summarizeAdmin(episodes, cfg, who, (sender) => (ownerOf.get(sender) === userId ? userId : null)),
          leads: leadRows ? countMine(leadRows, { name, email, role: "admin" }, cfg.effectiveFrom) : null,
        };
      })
      .sort((x, y) => y.perf.handled - x.perf.handled || x.name.localeCompare(y.name));
  }

  const comparison = canManage
    ? {
        admins: perAdmin,
        bot: summarizeBot(allEpisodes),
        team: summarizeTeam(episodes, cfg),
        episodes: allEpisodes.length,
        unanswered: episodes.filter((e) => e.responder.kind === "none" && !e.stale).length,
        counts: coverageCounts(allEpisodes, effectiveMs),
        leads: leadRows ? { bot: countBot(leadRows), team: countTeam(leadRows, cfg.effectiveFrom), unassigned: countUnassigned(leadRows) } : null,
      }
    : null;

  return NextResponse.json(
    {
      range: { from: range.from, to: range.to },
      config: cfg,
      canManage,
      me: { name: identity.name, email: me.email },
      perf,
      leads,
      daily,
      waiting,
      comparison,
      generatedAt: new Date(nowMs).toISOString(),
    },
    { headers: noStore },
  );
}

export async function PUT(req: NextRequest) {
  const me = await opsIdentity(req);
  if (!me) return unauthorized();
  if (me.role !== "owner" && me.role !== "leader") return forbidden("Hanya Owner dan Leader yang dapat mengubah pengaturan SLA.");

  const body = await req.json().catch(() => null);
  const parsed = validateSlaInput(body);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400, headers: noStore });

  const db = getSupabaseAdmin();
  const { error } = await db
    .from("wa_sla_config")
    .update({ ...parsed.value, updated_by: me.userId, updated_at: new Date().toISOString() })
    .eq("id", 1);
  if (error) return NextResponse.json({ error: "Gagal menyimpan pengaturan SLA." }, { status: 500, headers: noStore });

  return NextResponse.json({ ok: true, config: await loadSlaConfig(db) }, { headers: noStore });
}
