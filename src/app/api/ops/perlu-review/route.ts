import { terapkanKontak } from "@/lib/draft-kontak";
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { isOpsAdmin, opsActorEmail, unauthorized } from "@/lib/ops-auth";
import { waMediaSignedUrl } from "@/lib/wa-media";
import { POTONG_PANJANG_ID, POTONG_PANJANG_NAME, POTONG_PANJANG_PRICE } from "@/lib/layanan";
import { hitungPromoUntukPesanan } from "@/lib/promo/ongkir-promo-server";
import { isDraftPreorder, segarkanPreorder } from "@/lib/draft-preorder";
import { effectiveStockMap } from "@/lib/preorder-server";
import { applyCoverDiscount, COVER_DISCOUNT, markPaidCoverLines } from "@/lib/draft-cover-discount";

/**
 * Menu "Perlu Review".
 *
 * - escalation: dibuat bot lewat `escalation_create`. Menjawabnya dilakukan di Chat Academy; panel ini tidak lagi
 *   membalas customer dan tidak lagi membuat pelajaran (pelajaran AI hanya lewat tab Pelajaran AI di Academy).
 * - order draft: AI menyiapkan draft; order/stok baru dibuat saat admin approve
 *
 * Route ini additive. Tidak mengubah /api/ops/transaksi, stok, lead, atau laporan.
 */

const bad = (message: string, status = 400) => NextResponse.json({ error: message }, { status });

const sender62 = (value: unknown) => {
  const digits = String(value || "").replace(/\D/g, "");
  if (!digits) return "";
  return digits.startsWith("0") ? `62${digits.slice(1)}` : digits;
};

const FREE_COVER_SKU = "CVH-SHC";
const FREE_COVER_COLOR = "Cover Thobe + Hanger";
const FREE_COVER_SIZE = "ALL SIZE";


/**
 * Semua baris cover pada draft — Thobe maupun Koko (`cover-hanger` punya 3 varian warna).
 * Dipakai supaya guard hanya membuang bonus yang stoknya benar-benar habis, bukan
 * semua jenis cover sekaligus.
 */
const isCoverLine = (item: any) =>
  String(item?.product_id || "").trim() === "cover-hanger" ||
  /^cover\b.*hanger$/i.test(String(item?.color || "").trim());

/**
 * Stok efektif satu varian — sumber yang sama dengan halaman ops dan bot WA:
 * VIEW `product_variant_stock` (stok sendiri → induk sharing → MIN komponen),
 * cadangannya RPC `samaqu_effective_stock_map`.
 * Dibaca dengan retry berbatas supaya gangguan sesaat tidak membuat bonus dibuang
 * padahal stoknya ada. `null` = benar-benar tidak terbaca.
 */
async function effectiveStock(
  admin: ReturnType<typeof getSupabaseAdmin>,
  productId: string,
  color: string,
  size: string,
  attempt = 0,
): Promise<number | null> {
  const view = await admin
    .from("product_variant_stock")
    .select("effective_stock")
    .eq("product_id", productId)
    .eq("color", color)
    .eq("size", size)
    .maybeSingle();
  const fromView = Number((view.data as any)?.effective_stock);
  if (!view.error && Number.isFinite(fromView)) return fromView;

  const rpc = await admin.rpc("samaqu_effective_stock_map");
  if (!rpc.error && Array.isArray(rpc.data)) {
    const row = (rpc.data as any[]).find(
      (item) =>
        String(item?.product_id) === productId &&
        String(item?.color || "").trim().toLowerCase() === color.trim().toLowerCase() &&
        String(item?.size || "").trim().toLowerCase() === size.trim().toLowerCase(),
    );
    if (row) return Number(row.effective_stock) || 0;
  }

  if (attempt >= 2) return null;
  await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
  return effectiveStock(admin, productId, color, size, attempt + 1);
}

/**
 * Buang baris bonus cover tertentu dari draft (per warna) + batalkan diskon promonya.
 */
function stripFreeCoverBonus(payload: any, alasan: string, habis: string[] = [FREE_COVER_COLOR]) {
  const items = Array.isArray(payload?.items) ? payload.items : [];
  const drop = new Set(habis.map((color) => color.trim().toLowerCase()));
  const tersisa = items.filter((item: any) => !drop.has(String(item?.color || "").trim().toLowerCase()));
  const masihAdaCover = tersisa.some(isCoverLine);
  // Diskon promo hanya dibatalkan kalau tidak ada lagi baris cover yang tersisa.
  const promoDiscount = Math.round(Number(payload?.discount) || 0) === COVER_DISCOUNT;
  return {
    ...payload,
    ...(promoDiscount && !masihAdaCover ? { discount: 0 } : {}),
    free_cover_hanger: masihAdaCover ? payload?.free_cover_hanger === true : false,
    items: tersisa,
    notes: [String(payload?.notes || "").trim(), `Bonus Free Cover Hanger tidak dimasukkan: ${alasan}.`]
      .filter(Boolean)
      .join(" - "),
  };
}

/**
 * Buang baris bonus cover yang stoknya tidak tersedia, per baris.
 *
 * Dipakai jalur create, edit, dan approve. Tidak pernah MENAMBAH baris — jadi kalau
 * admin sengaja menghapus bonus saat mengedit, baris itu tidak muncul lagi. Draft lama
 * / manual yang masih membawa cover padahal stok 0 ikut dibersihkan supaya tidak gagal
 * di `samaqu_decrement_stock` saat approve.
 *
 * Dicek per warna: stok "Cover Thobe + Hanger" habis tidak boleh ikut membuang
 * "Cover Koko + Hanger" yang stoknya masih ada.
 */
async function guardFreeCoverStock(
  admin: ReturnType<typeof getSupabaseAdmin>,
  payload: any,
) {
  const items = Array.isArray(payload?.items) ? payload.items : [];
  const coverLines = items.filter(isCoverLine);
  if (!coverLines.length) return payload;

  const habis: string[] = [];
  for (const line of coverLines) {
    const color = String(line?.color || "").trim();
    const size = String(line?.size || FREE_COVER_SIZE).trim();
    const stock = await effectiveStock(admin, String(line?.product_id || "cover-hanger"), color, size);
    if (stock === null || stock <= 0) habis.push(color);
  }
  if (!habis.length) return payload;

  const alasan = habis
    .map((color) => `${color} ${color === FREE_COVER_COLOR ? "habis (0)" : "tidak tersedia"}`)
    .join(", ");
  return stripFreeCoverBonus(payload, alasan, habis);
}

/**
 * Baris bonus Free Cover Hanger untuk draft transaksi.
 *
 * Hanya ditambahkan kalau `payload.free_cover_hanger === true` — agent yang memutuskan
 * setelah `cek_pesanan` (customer belum pernah order). Barisnya memakai HARGA KATALOG
 * supaya stok cover & hanger tetap terpotong; gratisnya diberikan admin sebagai diskon.
 *
 * Kalau stok efektif cover habis / tidak terbaca, bonus TIDAK dimasukkan. Tanpa ini
 * draft terlanjur membawa Rp35.000 dan baru gagal saat approve.
 */
async function withFreeCoverHanger(
  admin: ReturnType<typeof getSupabaseAdmin>,
  payload: any,
) {
  if (payload?.free_cover_hanger !== true) return payload;

  // Buang dulu baris cover yang stoknya habis (termasuk kiriman AI / draft lama).
  const checked = await guardFreeCoverStock(admin, payload);
  if (checked?.free_cover_hanger !== true) return checked;

  const items = Array.isArray(checked.items) ? checked.items : [];
  if (items.some(isCoverLine)) return checked;

  const { data: product } = await admin
    .from("products")
    .select("id, name, sku, price")
    .ilike("sku", FREE_COVER_SKU)
    .maybeSingle();
  if (!product) return checked;

  // Pastikan stoknya masih ada sebelum baris ditambahkan — draft yang tidak bisa
  // di-approve lebih buruk daripada draft tanpa bonus.
  const stock = await effectiveStock(
    admin,
    String(product.id),
    FREE_COVER_COLOR,
    FREE_COVER_SIZE,
  );
  if (stock === null || stock <= 0) {
    return stripFreeCoverBonus(
      checked,
      stock === null ? "stok Cover Thobe + Hanger tidak terbaca" : "stok Cover Thobe + Hanger habis (0)",
      [FREE_COVER_COLOR],
    );
  }

  return {
    ...checked,
    items: [
      ...items,
      {
        product_id: String(product.id),
        product_name: String(product.name || "Cover & Hanger"),
        color: FREE_COVER_COLOR,
        size: FREE_COVER_SIZE,
        quantity: 1,
        price: Number(product.price) || 0,
      },
    ],
  };
}

/** Draft Pre-Order: tentukan ulang baris PO + DP dari stok dan isi terbaru. Draft biasa dikembalikan apa adanya. */
async function denganPreorder(admin: ReturnType<typeof getSupabaseAdmin>, payload: any) {
  if (!isDraftPreorder(payload)) return { payload };
  const ids = (payload.items || []).map((item: any) => String(item?.product_id || ""));
  return segarkanPreorder(payload, await effectiveStockMap(admin, ids));
}

const ADDRESS_FIELDS = ["address", "province", "city", "kecamatan", "postal_code"] as const;

/**
 * Promo ongkir untuk draft bot: bot mengirim `shipping_cost_original` (tarif J&T yang dikutip `cek_ongkir`)
 * di samping `shipping_cost` (yang ditagih). Server menghitung ULANG dengan fungsi promo yang sama dengan
 * checkout. Promo masih berlaku -> `shipping_cost` = hasil server + kolom asli/potongan/jenis ikut disimpan.
 * Promo sudah tidak berlaku / bot tidak mengirim tarif asli -> payload TIDAK diubah sama sekali (perilaku lama).
 */
async function promoOngkirDraft(payload: any): Promise<Record<string, unknown>> {
  const original = Math.max(0, Math.round(Number(payload?.shipping_cost_original) || 0));
  if (original <= 0) return {};
  const shipping = payload?.shipping || {};
  const h = await hitungPromoUntukPesanan({
    tarif: original,
    city: String(shipping.city || ""),
    district: String(shipping.kecamatan || ""),
  });
  if (!h.kind) return { shipping_cost_original: undefined };
  return {
    shipping_cost: h.pay,
    shipping_cost_original: h.original,
    shipping_discount: h.discount,
    shipping_promo_kind: h.kind,
  };
}

/**
 * Alamat draft harus benar-benar alamat, bukan cuma nama kecamatan/kota.
 *
 * Pernah kejadian: bot mengambil "Megamendung" (nama kecamatan) sebagai `shipping.address`
 * karena membaca bukti transfer, sehingga resi J&T terbit tanpa alamat kirim. Draft seperti
 * itu ditolak supaya admin memperbaiki, bukan terlanjur di-approve.
 */
function addressProblem(shipping: any): string | null {
  const address = String(shipping?.address || "").trim();
  const kecamatan = String(shipping?.kecamatan || "").trim();
  const city = String(shipping?.city || "").trim();
  const normalize = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, "");

  if (!address) return "Alamat draft kosong.";
  // Hanya nama kecamatan / kota / gabungan keduanya = bukan alamat.
  const only = [kecamatan, city, `${kecamatan}${city}`, `${city}${kecamatan}`]
    .filter(Boolean)
    .map(normalize);
  const flat = normalize(address);
  if (flat.length < 15 || only.includes(flat)) {
    return "Alamat draft cuma kecamatan/kota. Tulis alamat lengkap (jalan, RT/RW, desa, nomor rumah).";
  }
  return null;
}

/**
 * Harga & identitas baris draft selalu dihitung ulang dari master produk.
 * Dipakai saat draft dibuat (AI) dan saat draft diedit admin, supaya harga
 * kiriman AI tidak pernah dipakai dan draft selalu bisa di-approve.
 */
/**
 * Kabak hanya punya SATU product_id ("kabak"); nomor 01/02/04/12 adalah warna ("Kabak 04").
 * Bot kadang mengirim "kabak-04" sebagai product_id -> dipetakan ke kabak + warna "Kabak 04",
 * supaya draft tidak ditolak "Produk kabak-04 tidak valid".
 */
function fixKabakAlias(item: any) {
  const productId = String(item?.product_id || "").trim().toLowerCase();
  const match = productId.match(/^kabak[-_ ]?(\d{1,2})$/);
  if (!match) return item;
  const nomor = match[1].padStart(2, "0");
  return { ...item, product_id: "kabak", color: `Kabak ${nomor}`, size: item?.size || "ALL SIZE" };
}

async function normalizeItems(
  admin: ReturnType<typeof getSupabaseAdmin>,
  rawItems: any[],
): Promise<{ rows?: any[]; error?: string }> {
  const items = rawItems.map(fixKabakAlias);
  const productIds = [...new Set(items.map((item: any) => String(item?.product_id || "").trim()).filter(Boolean))];
  if (!productIds.length) return { error: "Draft harus punya minimal 1 produk." };

  const [{ data: products }, { data: variants }] = await Promise.all([
    admin.from("products").select("id, name, series, price").in("id", productIds),
    admin.from("product_variants").select("product_id, color, size, price_override").in("product_id", productIds),
  ]);
  const productMap = new Map((products || []).map((item) => [String(item.id), item]));
  const variantKey = (productId: string, color: string, size: string) =>
    `${productId}|${color || "default"}|${size}`;
  const variantMap = new Map(
    (variants || []).map((item) => [
      variantKey(String(item.product_id), String(item.color || "default"), String(item.size || "").toUpperCase()),
      item,
    ]),
  );
  // Produk yang warnanya menempel di nama ("Thobe Mint Karim") hanya punya varian
  // "default". Warna kiriman draft AI ("Mint") dipetakan ke "default" supaya tidak
  // ditolak saat draft disimpan/disetujui.
  const variantColors = new Map<string, Set<string>>();
  for (const item of variants || []) {
    const pid = String(item.product_id);
    if (!variantColors.has(pid)) variantColors.set(pid, new Set());
    variantColors.get(pid)!.add(String(item.color || "default"));
  }

  const rows = [];
  for (const item of items) {
    const productId = String(item?.product_id || "").trim();
    const size = String(item?.size || "").trim().toUpperCase();
    let color = String(item?.color || "default").trim() || "default";
    const product = productMap.get(productId);
    if (!product || !size) return { error: `Produk ${productId || "(kosong)"} tidak valid.` };
    if (!variantMap.has(variantKey(productId, color, size))) {
      const colors = variantColors.get(productId);
      if (colors?.size === 1 && colors.has("default")) color = "default";
      if (!variantMap.has(variantKey(productId, color, size))) {
        return { error: `Ukuran ${size} untuk ${product.name} tidak tersedia.` };
      }
    }
    const quantity = Math.max(1, Math.min(99, Number(item?.quantity) || 1));
    const override = Number(variantMap.get(variantKey(productId, color, size))?.price_override);
    rows.push({
      product_id: productId,
      product_name: product.name,
      series: product.series ?? null,
      color,
      size,
      quantity,
      price: override > 0 ? override : Number(product.price) || 0,
      // Cover + Hanger yang DIBELI customer (bukan bonus): tanda ini mencegah diskon promo gratis cover.
      ...(item?.cover_berbayar === true ? { cover_berbayar: true } : {}),
      // Tanda baris Pre-Order (hanya draft PO); dicek ulang terhadap stok di `denganPreorder`.
      ...(item?.is_preorder_item === true ? { is_preorder_item: true } : {}),
    });
  }
  return { rows };
}

/**
 * Lepas klaim approve kalau pembuatan order gagal, supaya draft kembali ke antrean.
 * Hanya menyentuh draft yang belum punya nomor order.
 */
async function releaseDraftClaim(
  admin: ReturnType<typeof getSupabaseAdmin>,
  id: string,
) {
  await admin
    .from("order_drafts")
    .update({
      status: "pending",
      reviewed_by: null,
      reviewed_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("status", "approved")
    .is("approved_order_number", null);
}

/**
 * Tambahkan baris jasa potong panjang (Rp35.000) kalau AI/admin menandainya.
 * Baris jasa tidak punya stok; kategori "Jasa" dilewati oleh jalur stok.
 */
function withPotongPanjang(payload: any) {
  const ukuran = String(payload?.potong_panjang || "").trim();
  if (!ukuran) return payload;
  const items = Array.isArray(payload.items) ? payload.items : [];
  const catatan = /potong panjang/i.test(String(payload?.notes || ""))
    ? String(payload?.notes || "").trim()
    : [String(payload?.notes || "").trim(), `Potong panjang Thobe: ${ukuran} - Rp35.000`]
        .filter(Boolean)
        .join(" - ");
  if (items.some((item: any) => String(item?.product_id || "") === POTONG_PANJANG_ID)) {
    return { ...payload, notes: catatan };
  }
  return {
    ...payload,
    notes: catatan,
    items: [
      ...items,
      {
        product_id: POTONG_PANJANG_ID,
        product_name: POTONG_PANJANG_NAME,
        color: "Jasa",
        size: "ALL SIZE",
        quantity: 1,
        price: POTONG_PANJANG_PRICE,
      },
    ],
  };
}

export async function GET(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();
  const admin = getSupabaseAdmin();

  // Badge menu: cukup angka, tanpa mengambil daftar/transkrip.
  const countsOnly = new URL(req.url).searchParams.get("counts_only") === "1";

  if (countsOnly) {
    const drafts = await admin
      .from("order_drafts")
      .select("id", { count: "exact", head: true })
      .eq("status", "pending");
    return NextResponse.json({ counts: { drafts: drafts.count || 0 } });
  }

  const { data: drafts, error: draftError } = await admin
    .from("order_drafts")
    .select("*")
    .eq("status", "pending")
    .order("created_at", { ascending: false })
    .limit(50);
  if (draftError) return NextResponse.json({ error: draftError.message }, { status: 500 });
  const draftProductIds = [
    ...new Set(
      (drafts || []).flatMap((draft) => {
        const rows = Array.isArray(draft.payload?.items) ? draft.payload.items : [];
        return rows.map((row: any) => String(row?.product_id || "")).filter(Boolean);
      }),
    ),
  ];
  // Draft dari AI tidak menyimpan `series`/foto/kain, padahal admin butuh itu saat mereview.
  // Lengkapi dari master produk saat dibaca supaya draft lama ikut tampil lengkap.
  const { data: draftProducts } = draftProductIds.length
    ? await admin
        .from("products")
        .select("id, name, series, image, jenis_kain(name)")
        .in("id", draftProductIds)
    : { data: [] as any[] };
  // `products.image` sering berupa video. Foto asli ada di `product_images`, jadi
  // ambil foto pertama yang bukan video (utamakan yang warnanya cocok).
  const { data: draftImageRows } = draftProductIds.length
    ? await admin
        .from("product_images")
        .select("product_id, url, is_video, color, display_order")
        .in("product_id", draftProductIds)
        .order("display_order", { ascending: true })
    : { data: [] as any[] };
  const photosByProduct = new Map<string, { color: string; url: string }[]>();
  for (const row of draftImageRows || []) {
    const url = String((row as any)?.url || "").trim();
    if (!url || (row as any)?.is_video) continue;
    if (/\.(mp4|webm|mov|m4v)(\?|$)/i.test(url)) continue;
    const id = String((row as any).product_id);
    if (!photosByProduct.has(id)) photosByProduct.set(id, []);
    photosByProduct.get(id)!.push({ color: String((row as any).color || "").trim(), url });
  }
  const photoFor = (productId: string, color: string) => {
    const list = photosByProduct.get(productId) || [];
    if (!list.length) return "";
    const wanted = color.trim().toLowerCase();
    const match = wanted ? list.find((photo) => photo.color.toLowerCase() === wanted) : null;
    return (match || list[0]).url;
  };
  const productById = new Map((draftProducts || []).map((row: any) => [String(row.id), row]));
  const draftItems = (drafts || []).map((item) => {
    const payload = item.payload && typeof item.payload === "object" ? item.payload : {};
    const rows = Array.isArray(payload.items)
      ? payload.items.map((row: any) => {
          const product = productById.get(String(row?.product_id || ""));
          const fallbackImage = String(product?.image || "").trim();
          const galleryPhoto = photoFor(String(row?.product_id || ""), String(row?.color || ""));
          const safeFallback = /\.(mp4|webm|mov|m4v)(\?|$)/i.test(fallbackImage) ? "" : fallbackImage;
          return {
            ...row,
            // Nama dari master produk: payload AI kadang menempelkan series di nama
            // ("Thobe Grey Indigo Jiharkah") sehingga tampil dobel dengan chip series.
            product_name: product?.name ?? row?.product_name,
            series: row?.series ?? product?.series ?? null,
            image: row?.image ?? (galleryPhoto || safeFallback || null),
            kain: row?.kain ?? product?.jenis_kain?.name ?? null,
          };
        })
      : payload.items;
    return {
      ...item,
      payload: applyCoverDiscount({ ...payload, items: rows }),
      // Tanda tangani ulang tiap kali dibaca: URL R2 private kedaluwarsa, jangan
      // mengandalkan proof_url yang tersimpan saat draft dibuat.
      proof_url: waMediaSignedUrl(item.proof_key) || item.proof_url,
    };
  });

  return NextResponse.json({
    drafts: draftItems,
    counts: {
      drafts: draftItems.length,
    },
  });
}

export async function POST(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();
  const admin = getSupabaseAdmin();
  const actor = (await opsActorEmail(req)) || "admin";
  const body = await req.json().catch(() => null);
  const action = String(body?.action || "");

  if (action === "escalation_create") {
    const inboxId = body?.inbox_id ? String(body.inbox_id) : null;
    const sender = sender62(body?.sender);
    const summary = String(body?.summary || "").trim();
    if (!sender || !summary) return bad("sender dan summary wajib");
    const row = {
      inbox_id: inboxId,
      sender,
      sender_name: body?.sender_name ? String(body.sender_name) : null,
      customer_message: body?.customer_message ? String(body.customer_message) : null,
      summary,
      reason: body?.reason ? String(body.reason) : null,
    };
    const { data, error } = await admin.from("wa_escalations").insert(row).select().single();
    if (error) {
      if (String(error.code) === "23505") {
        return NextResponse.json({ ok: true, duplicate: true });
      }
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ ok: true, item: data });
  }

  if (action === "draft_create") {
    const payload = body?.payload;
    if (!payload || typeof payload !== "object" || !Array.isArray(payload.items) || !payload.items.length) {
      return bad("payload transaksi tidak valid");
    }
    // Draft dari AI baru boleh masuk kalau alamatnya sudah lengkap.
    const shipping = payload.shipping || {};
    for (const key of ADDRESS_FIELDS) {
      if (!String(shipping[key] || "").trim()) return bad("Alamat draft belum lengkap.");
    }
    const addressIssue = addressProblem(shipping);
    if (addressIssue) return bad(addressIssue);
    // Harga dari AI tidak dipakai: semua baris dihitung ulang dari master produk,
    // sama seperti saat admin mengedit draft.
    const priced = await normalizeItems(admin, markPaidCoverLines(payload).items);
    if (priced.error) return bad(priced.error);
    const normalizedPayload = { ...payload, items: priced.rows, ...(await promoOngkirDraft(payload)) };
    const sourceInboxId = body?.source_inbox_id ? String(body.source_inbox_id) : null;
    let proofKey: string | null = null;
    if (sourceInboxId) {
      const { data: source } = await admin
        .from("wa_inbox")
        .select("media_key, sender")
        .eq("id", sourceInboxId)
        .maybeSingle();
      proofKey = source?.media_key || null;
      // Bot kadang menunjuk pesan teks, bukan pesan foto bukti. Ambil lampiran
      // terakhir dari nomor yang sama supaya bukti tetap masuk draft.
      if (!proofKey && source?.sender) {
        const since = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
        const { data: recent } = await admin
          .from("wa_inbox")
          .select("media_key")
          .eq("sender", String(source.sender))
          .not("media_key", "is", null)
          .gte("created_at", since)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        proofKey = recent?.media_key || null;
      }
    }
    const siap = await denganPreorder(admin, applyCoverDiscount(await withFreeCoverHanger(admin, withPotongPanjang(normalizedPayload))));
    if ("error" in siap) return bad(siap.error);
    const row = {
      source_inbox_id: sourceInboxId,
      closing_id: body?.closing_id ? String(body.closing_id) : null,
      customer_name: String(payload.customer_name || body?.customer_name || "").trim() || null,
      customer_whatsapp: String(payload.customer_whatsapp || body?.customer_whatsapp || "").trim() || null,
      payload: siap.payload,
      proof_key: proofKey,
      proof_url: proofKey ? waMediaSignedUrl(proofKey) : body?.proof_url ? String(body.proof_url) : null,
      ai_note: body?.ai_note ? String(body.ai_note) : null,
    };
    const { data, error } = await admin.from("order_drafts").insert(row).select().single();
    if (error) {
      if (String(error.code) === "23505") return NextResponse.json({ ok: true, duplicate: true });
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ ok: true, item: data });
  }

  const id = String(body?.id || "").trim();
  if (!id) return bad("id wajib");

  if (action === "draft_delete") {
    const { data, error } = await admin
      .from("order_drafts")
      .delete()
      .eq("id", id)
      .eq("status", "pending")
      .select("id");
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    if (!data?.length) return bad("Draft sudah diproses atau tidak ditemukan.", 409);
    return NextResponse.json({ ok: true, deleted: true });
  }

  if (action === "draft_update") {
    const { data: draft, error: draftError } = await admin
      .from("order_drafts")
      .select("*")
      .eq("id", id)
      .eq("status", "pending")
      .maybeSingle();
    if (draftError) return NextResponse.json({ error: draftError.message }, { status: 500 });
    if (!draft) return bad("Draft sudah diproses atau tidak ditemukan.", 409);

    const payload = body?.payload;
    const items = Array.isArray(payload?.items) ? payload.items : [];
    const shipping = payload?.shipping || {};
    if (!items.length) return bad("Draft harus punya minimal 1 produk.");
    for (const key of ADDRESS_FIELDS) {
      if (!String(shipping[key] || "").trim()) return bad("Alamat draft belum lengkap.");
    }

    const priced = await normalizeItems(admin, items);
    if (priced.error) return bad(priced.error);
    const normalized = priced.rows || [];

    const subtotal = normalized.reduce(
      (sum, item) => sum + (Number(item.price) || 0) * (Number(item.quantity) || 0),
      0,
    );
    // Nama dan HP penerima boleh diedit (mis. customer minta kurir menghubungi nomor lain).
    // Closing tetap tersambung lewat id pesan bukti, bukan nomor ini.
    const kontak = terapkanKontak(draft, payload);
    if ("error" in kontak) return bad(kontak.error);
    const nextPayload = {
      ...payload,
      ...kontak.payload,
      shipping: {
        address: String(shipping.address).trim(),
        province: String(shipping.province).trim(),
        city: String(shipping.city).trim(),
        kecamatan: String(shipping.kecamatan).trim(),
        postal_code: String(shipping.postal_code).trim(),
      },
      shipping_cost: Math.max(0, Math.round(Number(payload?.shipping_cost) || 0)),
      discount: Math.min(Math.max(0, Math.round(Number(payload?.discount) || 0)), subtotal),
      items: normalized,
    };
    // Admin bisa mengembalikan/menambah baris cover saat mengedit; kalau stoknya habis
    // baris itu dibuang lagi supaya draft tetap bisa di-approve.
    const checked = await guardFreeCoverStock(admin, nextPayload);
    const siap = await denganPreorder(admin, applyCoverDiscount(checked));
    if ("error" in siap) return bad(siap.error);
    const { data, error } = await admin
      .from("order_drafts")
      .update({
        payload: siap.payload,
        customer_name: kontak.nama,
        customer_whatsapp: kontak.hp,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id)
      .eq("status", "pending")
      .select()
      .maybeSingle();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    if (!data) return bad("Draft sudah diproses.", 409);
    return NextResponse.json({ ok: true, item: data });
  }

  if (action === "draft_reject") {
    const { error } = await admin
      .from("order_drafts")
      .update({
        status: "rejected",
        reject_reason: String(body?.reason || "Ditolak admin"),
        reviewed_by: actor,
        reviewed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", id)
      .eq("status", "pending");
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true });
  }

  if (action === "draft_approve") {
    // Klaim atomik: hanya satu request yang boleh mengubah pending -> approved.
    // Double click / dua admin bersamaan akan kena 409 dan tidak membuat order kedua.
    const claimedAt = new Date().toISOString();
    const { data: draft, error } = await admin
      .from("order_drafts")
      .update({
        status: "approved",
        reviewed_by: actor,
        reviewed_at: claimedAt,
        updated_at: claimedAt,
      })
      .eq("id", id)
      .eq("status", "pending")
      .select()
      .maybeSingle();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    if (!draft) return bad("Draft sudah diproses.", 409);
    const token = req.headers.get("authorization") || "";
    let txRes: Response;
    try {
      // Guard stok bonus diulang saat approve: draft yang dibuat sebelum aturan ini
      // (atau draft manual) bisa saja masih membawa baris cover padahal stoknya 0.
      // Tanpa ini approve gagal di `samaqu_decrement_stock` dan draft balik ke antrean.
      const draftPayload = await guardFreeCoverStock(admin, draft.payload);
      txRes = await fetch(new URL("/api/ops/transaksi", req.url), {
        method: "POST",
        headers: { Authorization: token, "Content-Type": "application/json" },
        // `confirm_duplicate` dari admin (dialog "Tetap setujui") diteruskan ke pengaman order dobel.
        body: JSON.stringify({
          ...applyCoverDiscount(draftPayload),
          ...(body?.confirm_duplicate === true ? { confirm_duplicate: true } : {}),
        }),
      });
    } catch (err) {
      await releaseDraftClaim(admin, id);
      return bad(err instanceof Error ? err.message : "Gagal membuat transaksi.");
    }
    const txJson = await txRes.json().catch(() => null);
    if (!txRes.ok) {
      // Gagal bikin order: draft kembali ke antrean supaya bisa diperbaiki admin.
      await releaseDraftClaim(admin, id);
      // Kemungkinan order dobel: teruskan kode + daftar pesanan mirip supaya dialog bisa menampilkannya.
      if (txRes.status === 409 && txJson?.code === "possible_duplicate") {
        return NextResponse.json(
          { error: txJson.error, code: "possible_duplicate", matches: txJson.matches || [] },
          { status: 409 },
        );
      }
      return bad(txJson?.error || `Gagal membuat transaksi (${txRes.status})`);
    }
    await admin
      .from("order_drafts")
      .update({
        approved_order_number: txJson?.order_number || null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id);
    return NextResponse.json({ ok: true, order_number: txJson?.order_number, total: txJson?.total });
  }

  return bad("Aksi tidak dikenal.");
}
