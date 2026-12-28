import { NextRequest, NextResponse, after } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { buildFbc, getClientIp, getMetaCookies, sendMetaPurchaseEvent } from "@/lib/meta-capi";
import { isPaymentMethodId, legacyPaymentType } from "@/lib/payment-methods";
import { activationLinkIfPending, resolveGuestCustomer, type PelangganCheckout } from "@/lib/customer-activation";
import { saveCustomerAddress } from "@/lib/customer-address";
import { ADDON_COVER_MAX_QTY, OPEN_ORDER_ADDON, OPEN_ORDER_ADDON_TARGET_ID, OPEN_ORDER_ADDON_VARIANT, resolveSelectableCover } from "@/lib/open-order-config";
import { phoneDigits } from "@/lib/customer-id";
import {
  notifyAdminNewOrder,
  notifyCustomerActivationLink,
  notifyCustomerOrderCreated,
  paymentInstructionFrom,
  type PaymentInstruction,
} from "@/lib/fonnte";
import { sendOnce } from "@/lib/order-notify";
import { orderItemPhoto } from "@/lib/order-photo";
import { loadOrderPhotoLookup } from "@/lib/order-photo-data";
import { createOrderPaymentLink } from "@/lib/mayar";
import { syncLeadOnOrderSaved } from "@/lib/ops-lead-sync";
import {
  canSkipStockCheck,
  isSellableVariant,
  loadSellableVariants,
  recordStockAnomaly,
  resolveFailureReason,
  stockFailureMessage,
} from "@/lib/stock-guard";
import { sumWeightGramsBySize, productWeightMapFromRows, variantWeightMapFromRows } from "@/lib/shipping-weight";
import { orderLookupToken } from "@/lib/order-token";
import { PAKET_SIZE, formatProductLabel, isPaketKategori } from "@/lib/item-label";
import { metaCatalogContents } from "@/lib/meta-catalog";
import { resolveAttribution } from "@/lib/affiliate/referral";
import { recordCommissionForOrder } from "@/lib/affiliate/commission";
import { snapshotOrderHpp } from "@/lib/produksi-order-hpp";
import { validateVoucherServer } from "@/lib/voucher-server";
import { verifyJntShipping } from "@/lib/shipping-verify";
import { hitungPromoUntukPesanan } from "@/lib/promo/ongkir-promo-server";
import { checkRateLimit } from "@/lib/rate-limit";
import { effectiveStockMap } from "@/lib/preorder-server";
import {
  WEB_PO_ESTIMATE,
  validateWebPreorderLines,
  webPreorderDeadline,
} from "@/lib/preorder-web";

/**
 * Semua baca/tulis pesanan di route ini memakai service role (server-side), supaya policy RLS
 * `orders`/`order_items` bisa ditutup dari anon: browser tidak lagi menyentuh tabel pesanan
 * langsung, hanya lewat API (checkout POST, halaman admin via /api/ops/orders, customer lewat
 * policy `auth.uid() = customer_id`).
 */
const supabase = getSupabaseAdmin();

function generateOrderNumber(): string {
  const d = new Date();
  return `SMQ-${d.toISOString().slice(0, 10).replace(/-/g, "")}-${String(Math.floor(Math.random() * 900) + 100)}`;
}

export async function POST(request: NextRequest) {
  try {
    // Checkout boleh tanpa login. Sesi yang sah (kalau ada) dipakai apa adanya; tanpa sesi, pembeli
    // dikenali lewat nomor WhatsApp: akun yang sudah ada dipakai, atau dibuat akun nomor baru
    // (lihat `resolveGuestCustomer`). Token tidak sah diperlakukan sebagai tamu.
    const bearer = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
    const { data: authData } = bearer ? await supabase.auth.getUser(bearer) : { data: { user: null } };
    const sessionUserId = authData?.user?.id ?? null;

    // Checkout memotong stok dan memanggil J&T + Mayar; batasi per IP supaya akun yang
    // sah sekalipun tidak bisa membanjiri pembuatan pesanan. Tamu dibatasi lebih ketat.
    const limit = await checkRateLimit(request, "orders-create", 30, 60 * 60 * 1000);
    const limitTamu = sessionUserId ? null : await checkRateLimit(request, "orders-create-tamu", 10, 60 * 60 * 1000);
    if (!limit.ok || (limitTamu && !limitTamu.ok)) {
      return NextResponse.json(
        { error: "Terlalu banyak percobaan membuat pesanan. Coba lagi nanti." },
        { status: 429, headers: { "Retry-After": String((!limit.ok ? limit : limitTamu!).retryAfter) } }
      );
    }

    const body = await request.json();
    const { customer, shipping, items } = body;

    // Meta CAPI: identifier browser dikirim dari klien (fbp/fbc), fallback ke cookie request.
    const metaBody = body?.meta && typeof body.meta === "object" ? body.meta : {};
    const metaCookies = getMetaCookies(request);
    const metaFbp = typeof metaBody.fbp === "string" ? metaBody.fbp : metaCookies.fbp;
    const metaFbc =
      typeof metaBody.fbc === "string"
        ? metaBody.fbc
        : metaCookies.fbc || buildFbc(typeof metaBody.fbclid === "string" ? metaBody.fbclid : undefined);
    const metaEventSourceUrl =
      typeof metaBody.eventSourceUrl === "string" ? metaBody.eventSourceUrl : request.headers.get("referer");
    const metaClientIp = getClientIp(request);
    const metaUserAgent = request.headers.get("user-agent") || undefined;

    // Log ringkas tanpa data pribadi: nama, nomor HP, alamat lengkap, dan kode pos
    // tidak ditulis ke log (log Vercel bisa dibaca banyak orang & tersimpan lama).
    console.log("[ORDERS] Pesanan baru diterima:", {
      items: Array.isArray(items) ? items.length : 0,
      city: shipping?.city,
      method: shipping?.method,
      hasPaymentMethod: Boolean(body?.paymentMethod),
    });

    if (!customer?.name || !customer?.whatsapp || !shipping?.address || !shipping?.city) {
      console.log("[ORDERS] ERROR: Data wajib tidak lengkap");
      return NextResponse.json({ error: "Data wajib tidak lengkap" }, { status: 400 });
    }
    if (!Array.isArray(items) || items.length === 0) {
      return NextResponse.json({ error: "Item pesanan kosong" }, { status: 400 });
    }
    // Tamu dikenali lewat nomornya, jadi nomor harus nomor seluler Indonesia yang valid.
    if (!sessionUserId && !phoneDigits(String(customer.whatsapp))) {
      return NextResponse.json({ error: "Nomor WhatsApp tidak valid. Contoh: 0812 3456 7890" }, { status: 400 });
    }

    // Kode pos tidak lagi ditanyakan di form checkout. Kalau kosong, dicari dari kota + kecamatan
    // (J&T butuh receiverZip; tanpa ini resi jatuh ke "00000"). Kandidat pertama dipakai.
    let postalCode = String(shipping.postalCode ?? "").trim();
    if (!postalCode) {
      const { kodePosDariWilayah } = await import("@/lib/kodepos");
      postalCode = kodePosDariWilayah(shipping.city, shipping.district)[0] ?? "";
    }

    // ── Payment method: id metode dari admin (bank / QRIS / e-wallet / COD) ──
    const rawPayment = typeof body.paymentMethod === "string" ? body.paymentMethod : "";
    let paymentValue = "";
    let paymentType = "";
    let paymentInstruction: PaymentInstruction | null = null;

    if (isPaymentMethodId(rawPayment)) {
      const { data: pm } = await supabase
        .from("payment_methods")
        .select(
          "id, label, method_type, is_active, bank_name, account_name, account_number, account_info, instructions"
        )
        .eq("id", rawPayment)
        .maybeSingle();

      if (!pm || pm.is_active === false) {
        console.log("[ORDERS] ERROR: Metode pembayaran tidak tersedia:", rawPayment);
        return NextResponse.json({ error: "Metode pembayaran tidak tersedia" }, { status: 400 });
      }
      paymentValue = pm.id as string;
      paymentType = (pm.method_type as string) || "bank";
      paymentInstruction = paymentInstructionFrom(pm);
      console.log("[ORDERS] Payment method from DB:", paymentType, paymentValue);
    } else if (legacyPaymentType(rawPayment)) {
      // pesanan lama (client versi lama) masih kirim 'bank' / 'qris' / 'cod'
      paymentValue = rawPayment;
      paymentType = rawPayment;
    } else {
      console.log("[ORDERS] ERROR: Metode pembayaran tidak valid:", body.paymentMethod);
      return NextResponse.json({ error: "Pilih metode pembayaran terlebih dahulu" }, { status: 400 });
    }

    // ── Validasi harga item DI SERVER ──
    // CYP: harga pilihan customer minimal harga minimum dari database.
    // Non-CYP: harga WAJIB sama dengan products.price — harga dari browser tidak dipercaya.
    console.log("[ORDERS] Validating item prices...");
    const requestedProductIds = Array.from(
      new Set((items || []).map((item: any) => String(item?.productId || "").trim()).filter(Boolean)),
    );
    const { data: productRows, error: productsError } = requestedProductIds.length
      ? await supabase
          .from("products")
          .select("id, name, price, create_your_price_enabled, minimum_price, series, category, jenis_kain(name)")
          .in("id", requestedProductIds)
      : { data: [], error: null };
    if (productsError) {
      console.error("[ORDERS] Gagal membaca produk:", productsError.message);
      return NextResponse.json({ error: "Gagal memvalidasi harga produk." }, { status: 500 });
    }
    const productsById = new Map((productRows || []).map((row: any) => [String(row.id), row]));

    // Harga khusus per ukuran (product_variants.price_override) — dipakai kalau diisi, selain itu harga produk.
    const { data: overrideRows } = requestedProductIds.length
      ? await supabase
          .from("product_variants")
          .select("product_id, color, size, price_override")
          .in("product_id", requestedProductIds)
          .not("price_override", "is", null)
      : { data: [] };
    const overrideByVariant = new Map<string, number>(
      (overrideRows || []).map((r: any) => [`${r.product_id}|${r.color}|${r.size}`, Math.round(Number(r.price_override) || 0)]),
    );

    const validatedItems: Array<{ preorder?: boolean; productId: string; name: string; image?: string; color?: string; size?: string; series?: string; kain?: string; quantity: number; price: number; customer_price: number | null; minimum_price: number | null; create_your_price_enabled: boolean }> = [];

    for (const item of items) {
      const product = productsById.get(String(item.productId || "").trim());
      if (!product) {
        console.error("[ORDERS] Product not found:", item.productId);
        return NextResponse.json({ error: `Produk tidak ditemukan: ${item.name || item.productId}` }, { status: 400 });
      }

      // Mode CYP ditentukan DATABASE, bukan flag dari browser. Kalau produk CYP, harga
      // pilihan customer wajib >= minimum; kalau tidak, harga wajib sama dengan katalog.
      if (product.create_your_price_enabled) {
        if (product.minimum_price === null || product.minimum_price === undefined) {
          console.error("[ORDERS] CYP validation: minimum price missing:", item.productId);
          return NextResponse.json({ error: "Produk ini tidak mendukung Create Your Price" }, { status: 400 });
        }

        const dbMinimumPrice = Number(product.minimum_price) || 0;
        const clientCustomerPrice = Math.round(Number(item.customer_price || item.price) || 0);

        if (clientCustomerPrice < dbMinimumPrice) {
          console.error("[ORDERS] CYP validation FAILED:", { productId: item.productId, clientPrice: clientCustomerPrice, dbMinimum: dbMinimumPrice });
          return NextResponse.json({
            error: `Harga untuk "${item.name}" di bawah minimum. Minimum: Rp ${dbMinimumPrice.toLocaleString("id-ID")}`,
          }, { status: 400 });
        }

        console.log("[ORDERS] CYP validated:", { name: item.name, customerPrice: clientCustomerPrice, minimumPrice: dbMinimumPrice });
        validatedItems.push({
          ...item,
          price: clientCustomerPrice,
          customer_price: clientCustomerPrice,
          minimum_price: dbMinimumPrice,
          create_your_price_enabled: true,
        });
      } else {
        const variantOverride = overrideByVariant.get(`${String(item.productId || "").trim()}|${item.color ?? ""}|${item.size ?? ""}`);
        const expectedPrice = variantOverride && variantOverride > 0 ? variantOverride : Math.round(Number(product.price) || 0);
        const submittedPrice = Math.round(Number(item.price) || 0);
        if (!Number.isFinite(submittedPrice) || submittedPrice !== expectedPrice) {
          console.error("[ORDERS] Price mismatch:", {
            productId: item.productId,
            submitted: submittedPrice,
            expected: expectedPrice,
          });
          return NextResponse.json({
            error: `Harga "${item.name}" tidak sesuai. Muat ulang halaman lalu coba lagi.`,
          }, { status: 400 });
        }

        validatedItems.push({
          ...item,
          price: expectedPrice,
          customer_price: null,
          minimum_price: null,
          create_your_price_enabled: false,
        });
      }
    }

    // ── Pre-Order (PO) dari checkout website ──
    // Browser hanya menandai baris (`preorder: true`) dan mengirim persetujuan; semua syaratnya dicek ULANG di
    // sini dari database: produk thobe 4 warna PO, stok EFEKTIF ukuran itu tepat 0 (stok induk + stok khusus
    // series), bukan COD, dan persetujuan dicentang. Baris PO tidak memotong stok; baris ready tetap lewat
    // jalur potong stok biasa di bawah. Pesanan tanpa baris PO tidak melewati blok ini sama sekali.
    const poLines = validatedItems.filter((item) => item.preorder === true);
    const hasPreorder = poLines.length > 0;
    if (hasPreorder) {
      let poStock: Map<string, number>;
      try {
        poStock = await effectiveStockMap(supabase, poLines.map((item) => item.productId));
      } catch (e) {
        console.error("[ORDERS] Gagal membaca stok efektif untuk Pre-Order:", e);
        return NextResponse.json({ error: "Gagal memvalidasi Pre-Order. Silakan coba lagi." }, { status: 500 });
      }
      const poCheck = validateWebPreorderLines({
        lines: poLines,
        consent: body.preorderConsent,
        paymentType,
        stock: poStock,
        productOf: (id) => {
          const p = productsById.get(id);
          return p && { name: p.name, category: p.category, kain: p.jenis_kain?.name };
        },
      });
      if (!poCheck.ok) {
        return NextResponse.json({ error: poCheck.error, code: poCheck.code }, { status: poCheck.status });
      }
    }

    // ── Add-on Extra Cover & Hanger (opsional, 1 sampai ADDON_COVER_MAX_QTY set per pesanan) ──
    // Browser hanya mengirim pilihan dan jumlahnya (`addonCover`, `addonQty`); baris, harga, stok,
    // dan berat ditentukan server dari katalog, sama seperti Open Order. Jumlah dibatasi ulang di
    // sini, stoknya dijaga fungsi potong stok di bawah. Berat ikut masuk hitungan ongkir.
    const addonRaw = typeof body.addonCover === "string" ? body.addonCover.trim() : "";
    let hargaCover = 0;
    if (addonRaw) {
      const pilihan = resolveSelectableCover(addonRaw);
      if (!pilihan) return NextResponse.json({ error: "Pilihan cover tidak valid." }, { status: 400 });
      const [{ data: coverProduk }, { data: coverVarian }] = await Promise.all([
        supabase.from("products").select("id, name, price").eq("id", OPEN_ORDER_ADDON_TARGET_ID).maybeSingle(),
        supabase
          .from("product_variants")
          .select("price_override, is_sellable")
          .eq("product_id", OPEN_ORDER_ADDON_TARGET_ID)
          .eq("color", pilihan.color)
          .eq("size", OPEN_ORDER_ADDON_VARIANT.size)
          .maybeSingle(),
      ]);
      if (!coverProduk || !coverVarian || coverVarian.is_sellable === false) {
        return NextResponse.json(
          { error: "Extra Cover & Hanger sedang tidak tersedia. Hapus pilihan cover lalu coba lagi." },
          { status: 400 },
        );
      }
      const override = Math.round(Number(coverVarian.price_override) || 0);
      const hargaSatuan = override > 0 ? override : Math.round(Number(coverProduk.price) || 0);
      const jumlahCover = Math.min(ADDON_COVER_MAX_QTY, Math.max(1, Math.round(Number(body.addonQty) || 1)));
      hargaCover = hargaSatuan * jumlahCover;
      validatedItems.push({
        productId: OPEN_ORDER_ADDON_TARGET_ID,
        name: String(coverProduk.name || OPEN_ORDER_ADDON.name),
        color: pilihan.color,
        size: OPEN_ORDER_ADDON_VARIANT.size,
        quantity: jumlahCover,
        price: hargaSatuan,
        customer_price: null,
        minimum_price: null,
        create_your_price_enabled: false,
      });
    }

    const orderNumber = generateOrderNumber();
    const subtotal = validatedItems.reduce((sum, item) => sum + item.price * item.quantity, 0);

    // Voucher dihitung dari subtotal SERVER. `body.discount` / `body.voucherId` diabaikan.
    // Cover add-on TIDAK ikut dasar voucher (harganya tetap), jadi diskon hanya dari produk.
    const voucherCode = typeof body.voucherCode === "string" ? body.voucherCode.trim() : "";
    const voucherResult = voucherCode
      ? await validateVoucherServer(voucherCode, subtotal - hargaCover, customer.whatsapp)
      : null;
    if (voucherResult && !voucherResult.valid) {
      return NextResponse.json({ error: voucherResult.error }, { status: 400 });
    }
    const discount = voucherResult?.valid ? voucherResult.discount : 0;

    // ── Berat kirim (gram): berat varian → berat produk → nilai klien. ──
    // Dihitung ULANG dari database dengan fungsi pusat yang sama dengan permintaan ongkir.
    const weightIds = Array.from(new Set(validatedItems.map((i) => i.productId).filter(Boolean)));
    let productWeights: Record<string, number> = {};
    let variantWeights: Record<string, number> = {};
    if (weightIds.length > 0) {
      const [{ data: pRows }, { data: vRows }] = await Promise.all([
        supabase.from("products").select("id, weight").in("id", weightIds),
        supabase.from("product_variants").select("product_id, color, size, weight").in("product_id", weightIds),
      ]);
      productWeights = productWeightMapFromRows(pRows);
      variantWeights = variantWeightMapFromRows(vRows);
    }
    const { grams: serverWeight, missingQty: weightMissing } = sumWeightGramsBySize(
      validatedItems.map((i) => ({ productId: i.productId, color: i.color, size: i.size, quantity: i.quantity })),
      productWeights,
      variantWeights
    );
    const weightGrams = weightMissing === 0
      ? Math.max(300, serverWeight)
      : Math.max(300, Number(shipping.weight) || serverWeight || 0);
    const clientWeight = Number(shipping.weight) || 0;
    if (clientWeight > 0 && clientWeight !== weightGrams) {
      console.warn("[ORDERS] ⚠️ Berat client ≠ berat server:", {
        orderNumber,
        client: clientWeight,
        server: weightGrams,
      });
    }

    // ── Ongkir diverifikasi ke tarif J&T (bukan dari body) ──
    const shippingCheck = await verifyJntShipping({
      city: shipping.city,
      district: shipping.district,
      weightGrams,
      method: shipping.method,
      cost: shipping.cost,
    });
    if (!shippingCheck.ok) {
      return NextResponse.json({ error: shippingCheck.error }, { status: shippingCheck.status });
    }
    // Promo ongkir (kalau aktif): tarif J&T yang sudah diverifikasi di atas dipotong/digratiskan di server.
    // Klien tetap mengirim tarif asli; yang disimpan dan ditagih adalah ongkir setelah promo.
    const promoOngkir = await hitungPromoUntukPesanan({
      tarif: shippingCheck.cost,
      city: shipping.city,
      district: shipping.district,
    });
    const verifiedShippingCost = promoOngkir.pay;
    const verifiedShippingMethod = shippingCheck.method;
    const total = subtotal - discount + verifiedShippingCost;

    // ── Server-side stock validation + atomic decrement ──
    // Stok dikurangi DULU secara atomik (RPC samaqu_decrement_stock, row lock FOR UPDATE
    // + guard stock >= qty). Kalau ada item gagal, semua decrement di-rollback & order ditolak.
    // Race condition 2 pembeli checkout stok terakhir: hanya 1 yang dapat decrement.
    //
    // `orderId` dibuat SEBELUM potong stok karena dipakai sebagai `ref_id` untuk komponen
    // (box kabak). `orders.id` menerima id dari luar (default hanya cadangan), jadi id ini
    // dipakai apa adanya saat insert — ref tidak pernah berubah antara potong dan simpan.
    const orderId = crypto.randomUUID();
    const decremented: Array<{ productId: string; color?: string; size?: string; quantity: number }> = [];

    async function rollbackStock() {
      for (const d of decremented) {
        const { error: restoreError } = await supabase.rpc("samaqu_restore_stock", {
          p_product_id: d.productId,
          p_color: d.color || "",
          p_size: d.size || "",
          p_qty: d.quantity,
          p_ref_type: "component",
          p_ref_id: orderId,
        });
        // Pengembalian yang gagal TIDAK boleh dianggap sukses — tanpa ini stok bisa
        // tertinggal terpotong. Dicatat supaya terlihat di halaman Anomali Stok.
        if (restoreError) {
          console.error("[ORDERS] Rollback stok gagal:", {
            orderId,
            productId: d.productId,
            color: d.color,
            size: d.size,
            qty: d.quantity,
            message: restoreError.message,
          });
          await recordStockAnomaly(supabase, {
            productId: d.productId,
            color: d.color ?? "",
            size: d.size ?? "",
            qty: d.quantity,
            reason: "rollback_restore_failed",
            orderId,
            source: "orders-rollback",
          });
        }
      }
      decremented.length = 0;
    }

    // Daftar varian yang sudah tidak dijual — dibaca SEKALI untuk semua item.
    // Hanya memeriksa checkout BARU: pesanan lama yang sudah tersimpan tidak lewat jalur ini.
    const sellableMap = await loadSellableVariants(
      supabase,
      Array.from(new Set(validatedItems.map((item) => item.productId)))
    );

    for (const item of validatedItems) {
      if (!item.quantity || item.quantity < 1) {
        console.error("[ORDERS] Stock validation: quantity invalid:", item);
        await rollbackStock();
        return NextResponse.json({ error: `Jumlah untuk "${item.name}" tidak valid` }, { status: 400 });
      }

      // Item tanpa warna/ukuran hanya boleh dilewati kalau produknya memang TIDAK punya
      // baris varian. Kalau produknya punya varian, ini data rusak → tolak + catat.
      if (!item.color || !item.size || item.color === "-") {
        const { skip } = await canSkipStockCheck(supabase, item.productId);
        if (skip) {
          console.log("[ORDERS] Stock validation: skip (produk tanpa varian):", item.name);
          continue;
        }
        await recordStockAnomaly(supabase, {
          productId: item.productId,
          color: item.color ?? "",
          size: item.size ?? "",
          qty: item.quantity,
          reason: "missing_variant_input",
          orderId: orderNumber,
          source: "orders",
        });
        await rollbackStock();
        return NextResponse.json(
          {
            error: `Data varian "${item.name}" tidak lengkap (warna/ukuran kosong) padahal produknya punya varian. Pilih varian yang benar, atau hubungi admin.`,
          },
          { status: 400 }
        );
      }

      // Varian yang sudah tidak dijual (is_sellable = false): TOLAK dengan pesan jelas.
      // Ini yang menangkap keranjang lama yang masih berisi "Set Hanger + Cover" —
      // customer diarahkan memilih varian baru, bukan dibiarkan lolos atau error samar.
      if (!isSellableVariant(item.productId, item.color, item.size, sellableMap)) {
        await rollbackStock();
        return NextResponse.json(
          {
            error: `Varian "${item.color} / ${item.size}" untuk "${item.name}" sudah tidak dijual. Hapus dari keranjang lalu pilih varian yang tersedia sekarang.`,
            code: "variant_not_sellable",
          },
          { status: 400 }
        );
      }

      // Baris Pre-Order tidak memotong stok (barangnya belum ada); stok baru dipotong saat admin
      // menandai "Stok sudah ready" (menu Pre-Order). Varian sudah divalidasi di blok PO di atas.
      if (item.preorder === true) continue;

      const { data: stockOk, error: stockError } = await supabase.rpc("samaqu_decrement_stock", {
        p_product_id: item.productId,
        p_color: item.color,
        p_size: item.size,
        p_qty: item.quantity,
        p_ref_type: "component",
        p_ref_id: orderId,
      });

      if (stockError) {
        console.error("[ORDERS] Stock RPC error:", stockError);
        await rollbackStock();
        return NextResponse.json({ error: "Gagal memvalidasi stok. Silakan coba lagi." }, { status: 500 });
      }

      if (!stockOk) {
        const reason = await resolveFailureReason(supabase, item.productId, item.color, item.size);
        console.error("[ORDERS] Stock FAILED:", { name: item.name, color: item.color, size: item.size, qty: item.quantity, reason });
        await rollbackStock();
        return NextResponse.json(
          { error: stockFailureMessage(reason ?? "insufficient_stock", item.name, item.color, item.size) },
          { status: 400 }
        );
      }

      console.log("[ORDERS] Stock decremented:", { name: item.name, color: item.color, size: item.size, qty: item.quantity });
      decremented.push({ productId: item.productId, color: item.color, size: item.size, quantity: item.quantity });
    }

    console.log("[ORDERS] Final order:", { orderNumber, subtotal, shippingCost: verifiedShippingCost, discount, total });

    // Berat & ongkir sudah dihitung/diverifikasi di atas (sebelum stok dipotong).

    // Insert order
    // Pesanan diikat ke akun pembeli. Dengan sesi: id dari token yang sudah diverifikasi di atas
    // (bukan dari payload), dipakai kalau baris `customers`-nya ada — kolom `orders.customer_id`
    // ber-FK ke tabel itu. Tamu: akun dari nomor WhatsApp. Kalau akunnya gagal disiapkan, pesanan
    // TETAP disimpan tanpa akun (stok sudah dipotong; admin bisa menautkan belakangan).
    let linkedCustomerId: string | null = null;
    let akunBaru: PelangganCheckout | null = null;
    if (sessionUserId) {
      const { data: linkedCustomer } = await supabase
        .from("customers")
        .select("id")
        .eq("id", sessionUserId)
        .maybeSingle();
      linkedCustomerId = linkedCustomer?.id || null;
    } else {
      try {
        const tamu = await resolveGuestCustomer(String(customer.name), String(customer.whatsapp));
        linkedCustomerId = tamu?.id ?? null;
        akunBaru = tamu?.isNew ? tamu : null;
      } catch (e) {
        console.error("[ORDERS] Akun tamu gagal disiapkan, pesanan lanjut tanpa akun:", e);
      }
    }

    // ── Atribusi referral (server-side) ──
    // Kode referral diambil dari cookie `sq_ref` yang diset route /r/[code], lalu divalidasi
    // ULANG ke database di sini. Nilai dari browser tidak pernah dipercaya apa adanya, dan
    // self-referral (email/WA sama dengan affiliate) dibuang.
    const referral = await resolveAttribution(supabase, request, {
      email: customer.email,
      whatsapp: customer.whatsapp,
    });

    const { data: order, error: orderError } = await supabase
      .from("orders")
      .insert({
        // id dibuat di awal (sebelum potong stok) dan dipakai eksplisit di sini, supaya
        // `ref_id` komponen di stock_movements menunjuk ke order yang benar-benar tersimpan.
        id: orderId,
        order_number: orderNumber,
        customer_id: linkedCustomerId,
        customer_name: customer.name,
        customer_email: customer.email || null,
        customer_whatsapp: customer.whatsapp,
        shipping_address: shipping.address,
        // Kecamatan + kota disimpan sekaligus (format yang sama dengan /api/open-order): dipakai
        // saat admin membuat resi J&T ("Atur Pesanan"), karena kode area J&T butuh kecamatan.
        shipping_city: [shipping.district, shipping.city].filter(Boolean).join(", "),
        // Kecamatan & provinsi juga disimpan TERPISAH di kolomnya sendiri (bukan cuma digabung
        // di `shipping_city`), supaya dashboard ops & form transaksi bisa MEMBACA datanya —
        // tanpa perlu menebak dari teks alamat.
        shipping_kecamatan: String(shipping.district || "").trim() || null,
        shipping_province: String(shipping.province || "").trim() || null,
        shipping_postal_code: postalCode || null,
        shipping_notes: shipping.notes || null,
        shipping_method: verifiedShippingMethod,
        shipping_cost: verifiedShippingCost,
        // Promo ongkir: kolom ini hanya ikut ditulis kalau promo benar-benar dipakai (tanpa promo, baris persis seperti dulu).
        ...(promoOngkir.kind
          ? {
              shipping_cost_original: promoOngkir.original,
              shipping_discount: promoOngkir.discount,
              shipping_promo_kind: promoOngkir.kind,
            }
          : {}),
        payment_method: paymentValue,
        subtotal,
        discount,
        total,
        status: "pending",
        // Stok sudah dipotong di atas → pembatalan wajib mengembalikannya (lihat src/lib/cancel-order.ts).
        // Pesanan dengan baris PO: hanya true kalau ada baris READY yang benar-benar dipotong.
        stock_reserved: hasPreorder ? decremented.length > 0 : true,
        // Pre-Order web: penanda + estimasi customer (21 hari) + target produksi internal (14 hari).
        ...(hasPreorder
          ? { is_preorder: true, preorder_estimate: WEB_PO_ESTIMATE, preorder_deadline: webPreorderDeadline() }
          : {}),
        weight: weightGrams || null,
        // Atribusi affiliate (nullable — pesanan tanpa referral tetap normal).
        affiliate_id: referral?.affiliateId ?? null,
        referral_code: referral?.code ?? null,
        referral_link_id: referral?.linkId ?? null,
        referral_attributed_at: referral ? new Date().toISOString() : null,
      })
      .select()
      .single();

    if (orderError) {
      console.error("[ORDERS] Order insert error:", orderError);
      await rollbackStock();
      return NextResponse.json({ error: "Gagal menyimpan pesanan" }, { status: 500 });
    }

    console.log("[ORDERS] Order created:", order.id, orderNumber);

    // Insert order items (with CYP fields)
    // Foto item disimpan sebagai snapshot supaya riwayat pesanan tidak berubah kalau foto produk
    // diganti. Foto dari keranjang dipakai lebih dulu; kalau kosong, diambil dari katalog dengan
    // aturan yang sama seperti tampilan (src/lib/order-photo.ts).
    const photoLookup = await loadOrderPhotoLookup(validatedItems.map((item) => item.productId));

    const orderItems = validatedItems.map((item) => ({
      order_id: order.id,
      product_id: item.productId,
      product_name: item.name,
      product_image:
        item.image ||
        orderItemPhoto(
          {
            product_id: item.productId,
            product_name: item.name,
            color: item.color,
            kain: item.kain,
            series: item.series,
          },
          photoLookup
        ) ||
        null,
      color: item.color || null,
      size: item.size || null,
      series: item.series || null,
      kain: item.kain || null,
      quantity: item.quantity || 1,
      price: item.price,
      customer_price: item.customer_price,
      minimum_price: item.minimum_price,
      // Hanya pesanan dengan baris PO yang menulis penanda per baris; pesanan reguler tetap seperti dulu.
      ...(hasPreorder ? { is_preorder_item: item.preorder === true } : {}),
    }));

    const { error: itemsError } = await supabase.from("order_items").insert(orderItems);

    if (itemsError) {
      console.error("[ORDERS] Order items insert error:", itemsError);
      // Rollback: hapus order + kembalikan stok supaya tidak ada data menggantung
      await supabase.from("orders").delete().eq("id", order.id);
      await rollbackStock();
      return NextResponse.json({ error: "Gagal menyimpan detail pesanan" }, { status: 500 });
    }

    // Snapshot HPP per baris. Kegagalan snapshot tidak boleh menggagalkan checkout.
    try {
      await snapshotOrderHpp(supabase, order.id);
    } catch (snapshotError) {
      console.error("[ORDERS] snapshot HPP:", orderNumber, snapshotError);
    }

    // Catat komisi affiliate (idempoten: `orders.affiliate_commissions.order_id` UNIQUE).
    // Komisi BELUM otomatis tersedia — statusnya "menunggu" sampai pesanan selesai &
    // masa validasi habis (lihat src/lib/affiliate/commission.ts).
    if (referral) {
      const commission = await recordCommissionForOrder(supabase, {
        orderId: order.id,
        orderNumber,
        affiliateId: referral.affiliateId,
        linkId: referral.linkId,
        items: validatedItems.map((item) => ({
          productId: item.productId,
          price: item.price,
          quantity: item.quantity,
        })),
      });
      if (commission) {
        await supabase
          .from("orders")
          .update({ affiliate_commission_amount: commission.amount })
          .eq("id", order.id);
      }
    }

    // Catat pemakaian voucher hasil validasi SERVER (bukan id/kode dari browser).
    if (voucherResult && voucherResult.valid) {
      await supabase
        .from("vouchers")
        .update({ used_count: voucherResult.voucher.used_count + 1 })
        .eq("id", voucherResult.voucher.id);
      await supabase.from("voucher_usages").insert({
        voucher_id: voucherResult.voucher.id,
        whatsapp_number: customer.whatsapp.replace(/[^0-9]/g, ""),
        order_id: order.id,
      });
    }

    // Resi J&T tidak lagi dibuat di sini: pembuatan resi dipicu admin lewat "Atur Pesanan"
    // (PATCH /api/admin/orders action=createJnt) setelah pembayaran diverifikasi.

    // Sinkron ke lead: kalau nomor ini cocok dengan lead yang MASIH AKTIF, tandai Closing/Beli
    // (order tidak membuat lead baru). Pakai service role (tabel `leads` tanpa policy RLS).
    // Kegagalan sync tidak boleh menggagalkan pesanan yang sudah tersimpan.
    try {
      await syncLeadOnOrderSaved(getSupabaseAdmin(), {
        whatsapp: customer.whatsapp,
        orderId: order.id,
        orderNumber,
        total,
      });
    } catch (e) {
      console.error("[ORDERS] Lead sync gagal:", e);
    }

    console.log("[ORDERS] === ORDER SUCCESS ===", orderNumber);

    // Pembayaran online (Mayar): invoice dibuat DULU (di server) supaya link-nya bisa ikut dikirim
    // di pesan WA customer dan pelanggan tamu (tanpa sesi) tetap diarahkan ke halaman bayar.
    // Gagal → null: pesanan tetap tersimpan dan pesan dikirim TANPA link (tidak ada link karangan).
    let paymentUrl: string | null = null;
    if (paymentType === "mayar") {
      paymentUrl = await createOrderPaymentLink({
        orderId: order.id,
        orderNumber,
        customerName: customer.name,
        customerEmail: customer.email || null,
        customerWhatsapp: customer.whatsapp,
        total,
        items: validatedItems.map((item) => ({
          // Format sama dengan notifikasi WA: nama · series · warna · kain · size.
          label: formatProductLabel(item) + (item.preorder === true ? " (Pre-Order)" : ""),
          quantity: item.quantity || 1,
        })),
      });
    }

    // Notifikasi customer (token Fonnte Customer) & admin (token Fonnte Admin) dikirim bersamaan,
    // saling terpisah: kegagalan salah satu tidak memengaruhi yang lain maupun pesanan yang sudah
    // tersimpan. Klaim `notify_created_at` memastikan pesan checkout tidak pernah dobel.
    await Promise.allSettled([
      sendOnce(order.id, "created", "WA pesanan dibuat (checkout website)", () =>
        notifyCustomerOrderCreated({
          orderNumber,
          customerName: customer.name,
          customerWhatsapp: customer.whatsapp,
          items: validatedItems.map((item) => ({
            name: item.preorder === true ? `${item.name} (Pre-Order)` : item.name,
            series: item.series || null,
            kain: item.kain || null,
            color: item.color,
            size: item.size,
            quantity: item.quantity,
            price: item.price,
          })),
          total,
          paymentMethod: paymentInstruction,
          paymentUrl,
        })
      ),
      notifyAdminNewOrder({
        orderNumber,
        customerName: customer.name,
        customerWhatsapp: customer.whatsapp,
        total,
        paymentType: paymentInstruction?.label || paymentType,
        items: validatedItems.map((item) => ({
          name: item.preorder === true ? `${item.name} (Pre-Order)` : item.name,
          series: item.series || null,
          kain: item.kain || null,
          color: item.color,
          size: item.size,
          quantity: item.quantity,
          price: item.price,
        })),
        shippingCity: [shipping.district, shipping.city].filter(Boolean).join(", "),
        notes: shipping.notes || null,
      }),
    ]);

    // Buku alamat: akun nomor yang baru dibuat dan akun login yang buku alamatnya masih kosong
    // menyimpan alamat ini. Akun lama yang dikenali lewat nomor (tamu) TIDAK ditulisi: bisa saja
    // orang lain yang memakai nomor itu.
    if (linkedCustomerId && (akunBaru || sessionUserId)) {
      try {
        await saveCustomerAddress(
          supabase,
          linkedCustomerId,
          String(customer.name),
          String(customer.whatsapp),
          {
            address: String(shipping.address),
            province: String(shipping.province || "").trim(),
            city: String(shipping.city),
            kecamatan: String(shipping.district || "").trim(),
            postal_code: postalCode,
          },
          { jikaKosong: Boolean(sessionUserId) },
        );
      } catch (e) {
        console.error("[ORDERS] Alamat tidak tersimpan ke buku alamat:", e);
      }
    }

    // Tamu: kirim link buat password lewat WhatsApp (akun baru, atau akun nomor yang belum pernah
    // diaktifkan). Dikirim SESUDAH pesan pesanan dibuat (jalan setelah response) dan tidak boleh
    // mengganggu pesanan kalau gagal.
    if (!sessionUserId && linkedCustomerId) {
      after(async () => {
        try {
          const url = akunBaru?.activationLink ?? (await activationLinkIfPending(String(customer.whatsapp)));
          if (url) await notifyCustomerActivationLink(String(customer.name), String(customer.whatsapp), url);
        } catch (error) {
          console.warn("[ORDERS] Link aktivasi tidak terkirim:", error instanceof Error ? error.message : "unknown");
        }
      });
    }

    // Meta CAPI: Purchase dikirim SEKALI di server setelah order + item tersimpan.
    // `after` = jalan setelah response terkirim, jadi tidak menahan/menggagalkan checkout.
    // event_id = nomor pesanan (sama dengan eventID Purchase di browser Pixel).
    after(async () => {
      try {
        await sendMetaPurchaseEvent({
          orderNumber,
          // Sesuai ketentuan: subtotal produk saja, ongkir & diskon tidak ikut.
          value: subtotal,
          // ID item katalog Meta: series → id produk, non-series → id per ukuran.
          // Sumber `products.series`/kategori dari database, bukan dari browser.
          contents: metaCatalogContents(
            validatedItems.map((item) => {
              const product = productsById.get(item.productId);
              return {
                id: item.productId,
                series: product?.series ?? null,
                size: isPaketKategori(product?.category) ? PAKET_SIZE : item.size,
                quantity: item.quantity || 1,
                itemPrice: item.price,
              };
            })
          ),
          eventSourceUrl: metaEventSourceUrl,
          user: {
            name: customer.name,
            email: customer.email,
            phone: customer.whatsapp,
            city: shipping.city,
            externalId: linkedCustomerId,
          },
          fbp: metaFbp,
          fbc: metaFbc,
          clientIp: metaClientIp,
          clientUserAgent: metaUserAgent,
        });
      } catch (error) {
        // CAPI tidak boleh mengganggu order.
        console.warn("[Meta CAPI] Purchase dilewati:", error instanceof Error ? error.message : "unknown");
      }
    });

    return NextResponse.json({
      success: true,
      orderNumber,
      orderId: order.id,
      total,
      awbNo: null,
      paymentUrl,
      // Token untuk halaman sukses (`/checkout/success?order=…&t=…`) — dipakai supaya pesanan
      // tetap bisa dilihat setelah policy RLS `orders` ditutup dari anon, tanpa membuka
      // pesanan orang lain.
      orderToken: orderLookupToken(orderNumber),
    });
  } catch (error) {
    console.error("[ORDERS] === ORDER FAILED ===", error);
    return NextResponse.json({ error: "Terjadi kesalahan server" }, { status: 500 });
  }
}

// GET publik dihapus: dulu mengembalikan pesanan SEMUA pelanggan (`select("*, order_items(*)")`)
// tanpa autentikasi. Daftar pesanan sekarang dibaca lewat GET /api/ops/orders (ber-guard admin),
// dan customer membaca pesanannya sendiri lewat policy RLS `auth.uid() = customer_id`.
