import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { isOpsAdmin, unauthorized } from "@/lib/ops-auth";
import {
  isOptionalLine,
  buildOpnameLines,
  nextOpnameCode,
  normalizeOpnameStatus,
  type OpnameLine,
} from "@/lib/stock-opname";

/**
 * Stok Opname — API untuk panel Admin Operasional & dashboard /admin.
 *
 * Sumber stok TETAP `product_variants` (aturan stok sharing di src/lib/ops-stock.ts).
 * Hitungan fisik tidak menyentuh stok sampai sesi disetujui; penyesuaian dihitung dari
 * stok TERKINI saat menyetujui (bukan snapshot) supaya transaksi yang masuk selama
 * proses hitung tidak tertimpa. Setiap penyesuaian dicatat di `stock_movements`.
 */

type Actor = { id: string | null; name: string };

async function currentActor(req: NextRequest): Promise<Actor> {
  try {
    const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
    if (!token) return { id: null, name: "" };
    const { data } = await getSupabaseAdmin().auth.getUser(token);
    const user = data?.user;
    const meta = (user?.user_metadata || {}) as Record<string, unknown>;
    const name =
      String(meta.full_name || meta.name || "").trim() || String(user?.email || "").split("@")[0] || "";
    return { id: user?.id || null, name };
  } catch {
    return { id: null, name: "" };
  }
}

async function readStockSource() {
  const admin = getSupabaseAdmin();
  const [{ data: products }, { data: variants }] = await Promise.all([
    admin.from("products").select("id, name, series, price, hpp, category, jenis_kain(name)"),
    admin.from("product_variants").select("product_id, color, size, stock, sku, base_product_id, base_size, track_stock, series_stock"),
  ]);
  return buildOpnameLines((products || []) as any[], (variants || []) as any[]);
}

/**
 * Sesi draft membekukan daftar barisnya saat dibuat. Ukuran/produk yang ditambahkan sesudahnya (kasus XXL, 22 Des 2026)
 * disisipkan saat sesi dibuka; baris yang sudah ada tidak disentuh (kunci unik session+produk+warna+ukuran).
 * Gagal = sesi tetap dibuka dengan baris lama.
 */
async function tambahBarisBaru(admin: ReturnType<typeof getSupabaseAdmin>, sessionId: string) {
  try {
    const { data: session } = await admin.from("stock_opname_sessions").select("status").eq("id", sessionId).maybeSingle();
    if (!session || normalizeOpnameStatus(session.status) !== "draft") return;
    const { data: ada, error } = await admin.from("stock_opname_lines").select("product_id, color, size").eq("session_id", sessionId);
    if (error || !ada?.length) return;
    const kunci = (l: { product_id: string; color: string; size: string }) =>
      `${l.product_id}|${String(l.color).toLowerCase()}|${String(l.size).toUpperCase()}`;
    const sudah = new Set(ada.map(kunci));
    const baru = (await readStockSource()).filter((l) => !sudah.has(kunci(l)));
    if (!baru.length) return;
    const { error: insertError } = await admin
      .from("stock_opname_lines")
      .upsert(baru.map((l) => ({ ...l, session_id: sessionId })), { onConflict: "session_id,product_id,color,size", ignoreDuplicates: true });
    if (insertError) console.error("[OPNAME] tambah baris baru:", insertError.message);
  } catch (e) {
    console.error("[OPNAME] tambah baris baru:", e);
  }
}

function summarize(
  lines: Array<Pick<OpnameLine, "is_derived" | "is_series" | "system_stock" | "counted_stock" | "price">>,
) {
  const countable = lines.filter(
    (l) => !l.is_derived && (!isOptionalLine(l) || (l.counted_stock !== null && l.counted_stock !== undefined)),
  );
  const dihitung = countable.filter((l) => l.counted_stock !== null && l.counted_stock !== undefined);
  const selisih = dihitung.filter((l) => Number(l.counted_stock) !== Number(l.system_stock));
  const nilai = selisih.reduce(
    (sum, l) => sum + (Number(l.counted_stock) - Number(l.system_stock)) * (Number(l.price) || 0),
    0,
  );
  return { total: countable.length, dihitung: dihitung.length, selisih: selisih.length, nilai };
}

/** GET: daftar sesi (`?id=` untuk satu sesi + baris + stok terkini). */
export async function GET(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();

  const admin = getSupabaseAdmin();
  const id = new URL(req.url).searchParams.get("id") || "";

  if (id) {
    await tambahBarisBaru(admin, id);
    const [{ data: session, error }, { data: lines, error: lineError }] = await Promise.all([
      admin.from("stock_opname_sessions").select("*").eq("id", id).maybeSingle(),
      admin.from("stock_opname_lines").select("*").eq("session_id", id),
    ]);
    if (error || lineError) return NextResponse.json({ error: "Gagal memuat sesi" }, { status: 500 });
    if (!session) return NextResponse.json({ error: "Sesi tidak ditemukan" }, { status: 404 });

    // Stok TERKINI — dipakai menandai "ada pergerakan setelah sesi dimulai".
    const productIds = Array.from(new Set((lines || []).map((l: any) => l.product_id)));
    const { data: liveRaw } = productIds.length
      ? await admin
          .from("product_variants")
          .select("product_id, color, size, stock, series_stock, base_product_id, base_size")
          .in("product_id", productIds)
      : { data: [] as any[] };
    // Baris stok khusus dibandingkan dengan series_stock-nya, bukan stock (yang di baris turunan selalu 0).
    const liveKey = (p: string, c: unknown, s: unknown) =>
      `${p}|${String(c || "").toLowerCase()}|${String(s || "").toLowerCase()}`;
    const seriesKeys = new Set(
      (lines || []).filter((l: any) => l.is_series).map((l: any) => liveKey(l.product_id, l.color, l.size)),
    );
    const live = (liveRaw || []).map((r: any) => ({
      product_id: r.product_id,
      color: r.color,
      size: r.size,
      stock: seriesKeys.has(liveKey(r.product_id, r.color, r.size)) ? Number(r.series_stock) || 0 : r.stock,
    }));

    // Riwayat penyesuaian sesi ini (untuk bagian "Hasil penerapan" saat status Selesai).
    const { data: movements } = await admin
      .from("stock_movements")
      .select("id, product_id, color, size, qty, direction, before_stock, after_stock, actor_name, notes, created_at")
      .eq("ref_type", "stock_opname")
      .eq("ref_id", id)
      .order("created_at", { ascending: true });

    return NextResponse.json({
      session: { ...session, status: normalizeOpnameStatus(session.status) },
      movements: movements || [],
      // `shared_stock` = stok bersama terkini milik induk, hanya untuk ditampilkan di kotak stok khusus.
      lines: (lines || []).map((l: any) => {
        if (!l.is_series) return l;
        const own = (liveRaw || []).find((r: any) => liveKey(r.product_id, r.color, r.size) === liveKey(l.product_id, l.color, l.size));
        const base = own?.base_product_id
          ? (liveRaw || []).find((r: any) => liveKey(r.product_id, r.color, r.size) === liveKey(own.base_product_id, l.color, own.base_size || l.size))
          : null;
        return { ...l, shared_stock: base ? Number(base.stock) || 0 : null };
      }).sort((a: any, b: any) =>
        `${a.product_name}|${a.color}|${a.size}`.localeCompare(
          `${b.product_name}|${b.color}|${b.size}`,
          "id",
          { sensitivity: "base" },
        ),
      ),
      live: live || [],
    });
  }

  const { data: sessions, error } = await admin
    .from("stock_opname_sessions")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const ids = (sessions || []).map((s: any) => s.id);
  const { data: lines } = ids.length
    ? await admin
        .from("stock_opname_lines")
        .select("session_id, is_derived, is_series, system_stock, counted_stock, price")
        .in("session_id", ids)
    : { data: [] as any[] };

  const bySession: Record<string, any[]> = {};
  for (const line of lines || []) (bySession[line.session_id] ||= []).push(line);

  const items = (sessions || []).map((s: any) => ({
    ...s,
    status: normalizeOpnameStatus(s.status),
    ...summarize(
      (bySession[s.id] || []).map((l: any) => ({
        ...l,
        counted_stock: l.counted_stock === null ? null : Number(l.counted_stock),
        system_stock: Number(l.system_stock),
        price: Number(l.price),
      })),
    ),
  }));

  return NextResponse.json({ items });
}

/** POST: mulai sesi baru (snapshot stok sistem). Hanya satu draft aktif. */
export async function POST(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();

  const admin = getSupabaseAdmin();
  const { data: draft } = await admin
    .from("stock_opname_sessions")
    .select("id, code")
    .eq("status", "draft")
    .limit(1)
    .maybeSingle();
  if (draft) {
    return NextResponse.json(
      { error: `Masih ada sesi draft (${draft.code}). Selesaikan atau ajukan dulu sesi itu.` },
      { status: 400 },
    );
  }

  const body = await req.json().catch(() => ({}));
  const notes = String(body?.notes || "").trim() || null;
  const actor = await currentActor(req);

  const lines = await readStockSource();
  if (lines.length === 0) {
    return NextResponse.json({ error: "Belum ada produk/ukuran untuk dihitung." }, { status: 400 });
  }

  const { data: last } = await admin
    .from("stock_opname_sessions")
    .select("code")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const code = nextOpnameCode(last?.code);

  const { data: session, error } = await admin
    .from("stock_opname_sessions")
    .insert({
      code,
      status: "draft",
      notes,
      created_by: actor.id,
      created_by_name: actor.name,
    })
    .select("*")
    .single();
  if (error || !session) {
    console.error("[OPNAME] create session:", error?.message);
    return NextResponse.json({ error: "Gagal membuat sesi opname" }, { status: 500 });
  }

  // Jangan kirim field opsional bernilai undefined: supabase-js mengubahnya jadi null
  // (updated_at NOT NULL), jadi cukup tambahkan session_id.
  const rows = lines.map((line) => ({ ...line, session_id: session.id }));
  for (let i = 0; i < rows.length; i += 200) {
    const { error: lineError } = await admin
      .from("stock_opname_lines")
      .insert(rows.slice(i, i + 200));
    if (lineError) {
      console.error("[OPNAME] insert lines:", lineError.message, lineError.details, lineError.hint);
      await admin.from("stock_opname_sessions").delete().eq("id", session.id);
      return NextResponse.json(
        { error: `Gagal menyiapkan baris hitung: ${lineError.message}` },
        { status: 500 },
      );
    }
  }

  return NextResponse.json({ session, total: rows.length });
}

type IncomingLine = {
  product_id: string;
  color: string;
  size: string;
  counted_stock: number | null;
  reason?: string | null;
  reason_note?: string | null;
};

function cleanCount(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
}

/** PATCH: simpan draft / ajukan / setujui / tolak. */
export async function PATCH(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();

  const admin = getSupabaseAdmin();
  const body = await req.json().catch(() => null);
  const id = String(body?.id || "");
  const action = String(body?.action || "");
  if (!id) return NextResponse.json({ error: "id sesi wajib" }, { status: 400 });

  const { data: session } = await admin
    .from("stock_opname_sessions")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (!session) return NextResponse.json({ error: "Sesi tidak ditemukan" }, { status: 404 });

  const actor = await currentActor(req);

  // ── Simpan hitungan (draft / sesi yang ditolak boleh diperbaiki) ──
  if (action === "save") {
    if (!["draft", "ditolak"].includes(session.status)) {
      return NextResponse.json({ error: "Sesi ini sudah dikunci." }, { status: 400 });
    }

    /*
     * Dua bentuk payload:
     *  - `patch`: [{ id, counted_stock, reason, reason_note }] — dipakai simpan otomatis,
     *    hanya baris yang berubah (jangan kirim 571 baris tiap ketikan).
     *  - `lines`: bentuk lama (seluruh baris) — dipakai tombol "Simpan draft".
     * Keduanya dikirim ke satu RPC supaya semua baris di-update dalam SATU statement.
     * Dulu route ini meng-update baris satu per satu: 251 baris = 251 round-trip
     * Vercel → Supabase, jadi Simpan draft terasa belasan detik.
     */
    let payload: Array<Record<string, unknown>> = [];

    if (Array.isArray(body?.patch)) {
      payload = (body.patch as Array<Record<string, unknown>>)
        .slice(0, 500)
        .flatMap((item) => {
          const lineId = String(item?.id || "");
          if (!lineId) return [];
          const row: Record<string, unknown> = { id: lineId };
          if ("counted_stock" in item) row.counted_stock = cleanCount(item.counted_stock);
          if ("reason" in item) row.reason = item.reason ? String(item.reason) : null;
          if ("reason_note" in item) {
            row.reason_note = item.reason_note ? String(item.reason_note).slice(0, 300) : null;
          }
          return [row];
        });
    } else {
      const lines: IncomingLine[] = Array.isArray(body?.lines) ? body.lines : [];
      payload = lines.map((line) => ({
        product_id: line.product_id,
        color: line.color,
        size: line.size,
        counted_stock: cleanCount(line.counted_stock),
        reason: line.reason || null,
        reason_note: line.reason_note ? String(line.reason_note).slice(0, 300) : null,
      }));
    }

    if (payload.length === 0) return NextResponse.json({ saved: 0 });

    const { data, error } = await admin.rpc("samaqu_save_stock_opname_lines", {
      p_session_id: id,
      p_lines: payload,
    });
    if (error) {
      console.error("[OPNAME] save batch:", error.message);
      return NextResponse.json({ error: "Gagal menyimpan hitungan" }, { status: 500 });
    }

    const saved = Number((data as { saved?: number } | null)?.saved ?? 0);
    return NextResponse.json({ saved });
  }

  // ── Terapkan ke stok (alur approval dihapus: admin yang input juga yang menerapkan) ──
  // Penyesuaian dihitung sebagai DELTA dari snapshot, atomik di satu transaksi RPC:
  // stok baru = stok terkini + (fisik − snapshot). Satu baris negatif → seluruh proses
  // dibatalkan, tidak ada stok setengah berubah, dan apply dobel ditolak.
  if (action === "apply") {
    if (normalizeOpnameStatus(session.status) !== "draft") {
      return NextResponse.json({ error: "Sesi ini sudah diterapkan (Selesai)." }, { status: 400 });
    }

    const { data: lines } = await admin
      .from("stock_opname_lines")
      .select("product_id, color, size, system_stock, counted_stock, reason, reason_note, is_derived")
      .eq("session_id", id);

    const beda = (lines || []).filter(
      (l: any) =>
        !l.is_derived &&
        l.counted_stock !== null &&
        Number(l.counted_stock) !== Number(l.system_stock),
    );
    const tanpaPenyebab = beda.filter((l: any) => !l.reason);
    if (tanpaPenyebab.length > 0) {
      return NextResponse.json(
        { error: `Masih ada ${tanpaPenyebab.length} baris selisih yang belum dipilih penyebabnya.` },
        { status: 400 },
      );
    }
    const lainnyaTanpaCatatan = beda.filter((l: any) => l.reason === "lainnya" && !l.reason_note);
    if (lainnyaTanpaCatatan.length > 0) {
      return NextResponse.json(
        { error: 'Penyebab "Lainnya" wajib diberi catatan singkat.' },
        { status: 400 },
      );
    }

    const { data, error } = await admin.rpc("samaqu_apply_stock_opname", {
      p_session_id: id,
      p_actor_id: actor.id,
      p_actor_name: actor.name || "",
    });

    if (error) {
      const message = String(error.message || "");
      // Baris yang bakal negatif: rinciannya ikut di pesan supaya admin tahu baris mana.
      const marker = "STOK_NEGATIF:";
      const at = message.indexOf(marker);
      if (at >= 0) {
        let rows: unknown[] = [];
        try {
          rows = JSON.parse(message.slice(at + marker.length));
        } catch {
          rows = [];
        }
        return NextResponse.json(
          {
            error: "Stok belum diterapkan: ada baris yang stok akhirnya jadi negatif.",
            rows,
          },
          { status: 400 },
        );
      }
      // Baris terhitung yang variannya tidak ketemu: apply dibatalkan, sesi tetap draft.
      const missingMarker = "BARIS_TIDAK_KETEMU:";
      const missingAt = message.indexOf(missingMarker);
      if (missingAt >= 0) {
        let rows: Array<{ product_name?: string; color?: string; size?: string }> = [];
        try {
          rows = JSON.parse(message.slice(missingAt + missingMarker.length));
        } catch {
          rows = [];
        }
        const list = rows
          .slice(0, 5)
          .map((r) => `${r.product_name || "-"} · ${r.color || "-"} · ${r.size || "-"}`)
          .join(", ");
        return NextResponse.json(
          {
            error: `Stok belum diterapkan: ${rows.length} baris tidak menemukan variannya di stok${
              list ? ` (${list}${rows.length > 5 ? ", ..." : ""})` : ""
            }. Periksa produk itu, lalu terapkan lagi.`,
          },
          { status: 400 },
        );
      }
      console.error("[OPNAME] apply gagal:", message);
      return NextResponse.json({ error: `Gagal menerapkan ke stok: ${message}` }, { status: 400 });
    }

    const result = (data || {}) as { adjusted?: number; skipped?: number; movements?: number };
    const adjusted = result.adjusted || 0;
    const skipped = result.skipped || 0;
    console.log("[OPNAME] diterapkan:", session.code, "baris disesuaikan:", adjusted, "dilewati:", skipped);

    /*
     * Baris "dilewati" = baris hitung yang variannya tidak ketemu saat diterapkan. Dulu
     * sesi tetap ditandai "selesai" walau semua barisnya dilewati, sehingga tampak berhasil
     * padahal stok tidak berubah. Sekarang jumlahnya dilaporkan supaya admin tahu.
     */
    return NextResponse.json({
      status: "selesai",
      adjusted,
      skipped,
      warning:
        skipped > 0
          ? `${skipped} baris dilewati karena variannya tidak ditemukan di stok. Periksa produk tersebut.`
          : null,
    });
  }

  return NextResponse.json({ error: "Aksi tidak dikenal" }, { status: 400 });
}
