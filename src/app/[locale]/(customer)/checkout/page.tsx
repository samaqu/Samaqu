"use client";

import { realEmail } from "@/lib/customer-id";
import { useState, useEffect, useCallback, useRef, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useSafeLocale } from "@/lib/safe-i18n";
import { Lock, Truck, Loader2, RefreshCw, Check, ChevronDown, Tag } from "lucide-react";
import { getProductById as getStaticProductById, type Product } from "@/lib/katalog-data";
import { getProductById as getDbProductById } from "@/lib/db";
import { sumWeightGramsBySize, productWeightMapFromRows, variantWeightMapFromRows, variantWeightKey } from "@/lib/shipping-weight";
import { useCart } from "@/lib/cart-context";
import { supabase } from "@/lib/supabase";
import { getWhatsAppLink } from "@/lib/store-settings";
import { localPhone } from "@/lib/whatsapp";
import { trackInitiateCheckout, sendCAPIEvent, getMetaBrowserIds } from "@/lib/meta-pixel";
import { metaCatalogItemId } from "@/lib/meta-catalog";
import { trackCheckout } from "@/lib/checkout-track";
import { isPaketItem, isPaketSize, showItemColor, variantName } from "@/lib/item-label";
import { PreorderBadge } from "@/components/PreorderNotice";
import { WEB_PO_ESTIMATE, formatReadyDate, webPreorderReadyDate } from "@/lib/preorder-web";
import { PaymentIcon } from "@/lib/payment-icons";
import { fetchActivePaymentMethods, isOnlinePaymentMethod, normalizeMethodType, paymentMethodLabel, type PaymentMethodRow } from "@/lib/payment-methods";
import { startOnlinePayment } from "@/lib/mayar-client";
import { cloudinaryUrl } from "@/lib/cloudinary";
import PublicPhoto from "@/components/PublicPhoto";
import CheckoutBar from "@/components/CheckoutBar";
import WilayahSelect from "@/components/wilayah/WilayahSelect";
import { OngkirHargaPromo, OngkirPromoBadge, PROMO_RED, ongkirHematText } from "@/components/promo/OngkirPromo";
import { ADDON_COVER_MAX_QTY, ADDON_COVER_OPTIONS, OPEN_ORDER_ADDON, OPEN_ORDER_ADDON_TARGET_ID, OPEN_ORDER_ADDON_VARIANT, defaultCoverForCategories } from "@/lib/open-order-config";

// `payCost`/`discount`/`promoLabel` hanya ada kalau promo ongkir sedang berlaku (dari /api/shipping/jnt-cost).
// `cost` tetap tarif J&T asli dan itulah yang dikirim ke server untuk diverifikasi.
interface ShipOpt { courier: string; service: string; description: string; cost: number; etd: string; payCost?: number; discount?: number; promoLabel?: string; }

interface SavedAddress {
  id: string;
  label: string;
  recipient_name: string;
  phone: string;
  address: string;
  city: string;
  postal_code: string;
  is_default: boolean;
  province?: string;
  kecamatan?: string;
  district_id?: number | null;
}

function generateOrderNumber(): string {
  const d = new Date();
  return `SMQ-${d.toISOString().slice(0, 10).replace(/-/g, "")}-${String(Math.floor(Math.random() * 900) + 100)}`;
}

// ── Shipping: resolve destination_id from address ──
async function resolveDestinationId(addr: SavedAddress, signal?: AbortSignal): Promise<number | null> {
  // 1. If already cached in address record, use it directly
  if (addr.district_id) {
    return addr.district_id;
  }

  if (!addr.kecamatan) {
    return null;
  }

  // 2. Check Supabase destination cache (shared across all users)
  const cacheKey = `${addr.kecamatan}|${addr.city || ""}`.toUpperCase();
  try {
    const { data: cached } = await supabase
      .from("destination_cache")
      .select("district_id")
      .eq("cache_key", cacheKey)
      .maybeSingle();
    if (cached?.district_id) {
      console.log("[CHECKOUT] ✅ Destination cache hit:", cacheKey, "→", cached.district_id);
      return cached.district_id;
    }
  } catch { /* table might not exist yet, fall through to API */ }

  // 3. Search RajaOngkir by kecamatan name + city + province
  const params = new URLSearchParams({ search: addr.kecamatan, limit: "10" });
  if (addr.city) params.set("city", addr.city);
  if (addr.province) params.set("province", addr.province);

  const res = await fetch(`/api/shipping/search-destination?${params}`, { signal: signal ?? AbortSignal.timeout(10000) });
  const json = await res.json();

  if (json.match?.id) {
    console.log("[CHECKOUT] ✅ Destination resolved via API:", json.match.id);
    // Cache to Supabase for future lookups (fire-and-forget)
    supabase.from("destination_cache").upsert({
      cache_key: cacheKey,
      district_id: json.match.id,
      kecamatan: addr.kecamatan,
      city: addr.city || null,
      province: addr.province || null,
    }, { onConflict: "cache_key" }).then(() => {});
    return json.match.id;
  }

  return null;
}

// ── Shipping: fetch cost from RajaOngkir ──
async function fetchShippingCost(originId: number, destinationId: number, weight: number, couriers: string[], signal?: AbortSignal): Promise<ShipOpt[]> {
  const courierStr = couriers.length > 0 ? couriers.join(":") : "jne:sicepat:jnt:ninja:tiki:wahana:pos:lion:anteraja";
  console.log("[CHECKOUT] 💰 === RAJAONGKIR REQUEST ===");
  console.log("[CHECKOUT] 💰 origin:", originId, "(toko)");
  console.log("[CHECKOUT] 💰 destination:", destinationId, "(customer)");
  console.log("[CHECKOUT] 💰 weight:", weight, "grams");
  console.log("[CHECKOUT] 💰 couriers:", courierStr);
  console.log("[CHECKOUT] 💰 URL: POST /api/shipping/cost → POST https://rajaongkir.komerce.id/api/v1/calculate/domestic-cost");

  const res = await fetch("/api/shipping/cost", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ origin: originId, destination: destinationId, weight, courier: courierStr }),
    signal: signal ?? AbortSignal.timeout(15000),
  });

  console.log("[CHECKOUT] 💰 shipping/cost status:", res.status);
  const json = await res.json();
  console.log("[CHECKOUT] 💰 Raw response keys:", Object.keys(json));
  console.log("[CHECKOUT] 💰 Raw data type:", typeof json.data, Array.isArray(json.data) ? `array[${json.data.length}]` : "");
  if (json.data?.[0]) console.log("[CHECKOUT] 💰 First item keys:", Object.keys(json.data[0]));
  if (json.data?.[0]) console.log("[CHECKOUT] 💰 First item sample:", JSON.stringify(json.data[0]).slice(0, 500));

  if (json.error) {
    console.error("[CHECKOUT] ❌ shipping/cost error:", json.error);
    throw new Error(json.error);
  }

  const opts: ShipOpt[] = [];
  if (json.data && Array.isArray(json.data)) {
    for (const item of json.data) {
      // Format A: nested — item.costs[].cost[].{value, etd}
      if (item.costs && Array.isArray(item.costs)) {
        for (const svc of item.costs) {
          const costEntry = svc.cost?.[0];
          if (costEntry) {
            opts.push({
              courier: item.name || item.code || "",
              service: svc.service || "",
              description: svc.description || "",
              cost: costEntry.value || 0,
              etd: costEntry.etd || "",
            });
          }
        }
      }
      // Format B: flat — item.{service, cost, etd} directly on each data item
      else if (typeof item.cost === "number" || typeof item.value === "number") {
        opts.push({
          courier: item.name || item.code || item.courier || "",
          service: item.service || "",
          description: item.description || "",
          cost: item.cost || item.value || 0,
          etd: item.etd || item.estimated_delivery || "",
        });
      }
    }
  }
  opts.sort((a, b) => a.cost - b.cost);
  console.log("[CHECKOUT] 💰 Parsed shipping options:", opts.length);
  opts.forEach((o) => console.log(`[CHECKOUT] 💰   ${o.courier} ${o.service}: Rp${o.cost.toLocaleString("id-ID")} (${o.etd})`));
  return opts;
}

function CheckoutContent() {
  const locale = useSafeLocale();
  const router = useRouter();
  const searchParams = useSearchParams();
  const productId = searchParams.get("id") || "";
  const colorParam = searchParams.get("color") || "";
  const sizeParam = searchParams.get("size") || "M";
  const qtyParam = parseInt(searchParams.get("qty") || "1", 10);
  const staticProduct = productId ? getStaticProductById(productId) : null;
  const [dbProduct, setDbProduct] = useState<Product | null>(null);
  useEffect(() => {
    if (!productId) return;
    let active = true;
    getDbProductById(productId)
      .then((row) => {
        if (active) setDbProduct(row);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [productId]);
  // Harga/nama/foto mengikuti database; data statis hanya fallback sampai fetch selesai.
  const product = dbProduct || staticProduct;
  const { items, clearCart, voucher, applyVoucher, removeVoucher } = useCart();
  const isCartMode = !productId && items.length > 0;
  // Pre-Order web: baris yang ditandai PO di keranjang. Syaratnya dicek ulang server; di sini hanya
  // menampilkan penjelasan + persetujuan wajib, dan menyembunyikan COD (PO wajib lunas di muka).
  const poItems = isCartMode ? items.filter((item) => item.preorder === true) : [];
  const hasPreorder = poItems.length > 0;
  const hasReadyWithPreorder = hasPreorder && items.some((item) => item.preorder !== true);
  const [poConsent, setPoConsent] = useState(false);

  console.log("[CHECKOUT] 🚀 Page loaded:", { productId, isCartMode, itemsCount: items.length, colorParam, sizeParam, qtyParam });

  const [qty, setQty] = useState(qtyParam || 1);
  const [promoCode, setPromoCode] = useState("");
  const [promoError, setPromoError] = useState("");
  const [promoOpen, setPromoOpen] = useState(false);
  const promoApplied = voucher.discount > 0;
  const discount = voucher.discount;
  const voucherCode = voucher.code;
  const voucherId = voucher.id;
  const [nama, setNama] = useState("");
  const [email, setEmail] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [alamat, setAlamat] = useState("");
  const [kota, setKota] = useState("");
  const [kodepos, setKodepos] = useState("");
  const [catatanKurir, setCatatanKurir] = useState("");
  const [selectedShipping, setSelectedShipping] = useState<ShipOpt | null>(null);
  const [payment, setPayment] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [orderPlaced, setOrderPlaced] = useState(false);
  const [orderNumber, setOrderNumber] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [savedAddresses, setSavedAddresses] = useState<SavedAddress[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState<string>("");
  const [showNewAddress, setShowNewAddress] = useState(false);
  const [isGuest, setIsGuest] = useState(false);

  // ── Add-on Extra Cover & Hanger (opsional, satu per pesanan). Harga, stok, dan berat dipastikan server. ──
  const [extraCover, setExtraCover] = useState(false);
  const [addonCover, setAddonCover] = useState("");
  const [coverQty, setCoverQty] = useState(1);
  const [coverCatalog, setCoverCatalog] = useState<{ price: number; image: string; stock: Record<string, number> } | null>(null);
  useEffect(() => {
    let active = true;
    Promise.all([
      supabase.from("products").select("price, image").eq("id", OPEN_ORDER_ADDON_TARGET_ID).maybeSingle(),
      // VIEW: `effective_stock` sudah memperhitungkan stok komponen (cover + hanger).
      supabase.from("product_variant_stock").select("color, size, effective_stock, is_sellable").eq("product_id", OPEN_ORDER_ADDON_TARGET_ID),
    ]).then(([prod, vari]) => {
      if (!active || prod.error || vari.error || !prod.data) return;
      const stock: Record<string, number> = {};
      for (const row of vari.data || []) {
        if (row.is_sellable !== false && row.size === OPEN_ORDER_ADDON_VARIANT.size) stock[String(row.color)] = Number(row.effective_stock) || 0;
      }
      setCoverCatalog({ price: Math.round(Number(prod.data.price) || OPEN_ORDER_ADDON.price), image: String(prod.data.image || ""), stock });
    });
    return () => { active = false; };
  }, []);
  const coverTersedia = (color: string) => (coverCatalog?.stock[color] ?? 0) > 0;
  const coverDefault = defaultCoverForCategories(isCartMode ? items.map((i) => i.name) : [product?.name]);
  /** Pilihan customer; kalau habis, jatuh ke pilihan awal dari isi pesanan, lalu ke jenis lain yang masih ada. */
  const coverPilih = [addonCover, coverDefault, ...ADDON_COVER_OPTIONS.map((o) => o.color)].find((c) => c && coverTersedia(c)) || coverDefault;
  const coverAda = ADDON_COVER_OPTIONS.some((o) => coverTersedia(o.color));
  const coverDipakai = extraCover && coverTersedia(coverPilih);
  /** Jumlah set: 1 sampai batas, tidak lebih dari stok jenis yang dipilih (server membatasi ulang). */
  const coverMaks = Math.max(1, Math.min(ADDON_COVER_MAX_QTY, coverCatalog?.stock[coverPilih] ?? 1));
  const coverJumlah = Math.min(coverQty, coverMaks);
  const coverHargaSatuan = coverCatalog?.price ?? OPEN_ORDER_ADDON.price;
  const coverHarga = coverDipakai ? coverHargaSatuan * coverJumlah : 0;
  // Draf di kartu (belum masuk pesanan). Yang masuk pesanan hanya setelah "Tambahkan"/"Simpan perubahan".
  const [coverDraftKind, setCoverDraftKind] = useState("");
  const [coverDraftQty, setCoverDraftQty] = useState(1);
  const [coverEditing, setCoverEditing] = useState(false);
  const draftPilih = [coverDraftKind, coverDefault, ...ADDON_COVER_OPTIONS.map((o) => o.color)].find((c) => c && coverTersedia(c)) || coverDefault;
  const draftMaks = Math.max(1, Math.min(ADDON_COVER_MAX_QTY, coverCatalog?.stock[draftPilih] ?? 1));
  const draftJumlah = Math.min(coverDraftQty, draftMaks);
  function tambahCover() {
    if (!extraCover) trackCheckout("cover_on");
    setAddonCover(draftPilih);
    setCoverQty(draftJumlah);
    setExtraCover(true);
    setCoverEditing(false);
  }
  function editCover() {
    setCoverDraftKind(coverPilih);
    setCoverDraftQty(coverJumlah);
    setCoverEditing(true);
  }
  function hapusCover() {
    trackCheckout("cover_off");
    setExtraCover(false);
    setCoverEditing(false);
    setAddonCover("");
    setCoverQty(1);
    setCoverDraftKind("");
    setCoverDraftQty(1);
  }
  /** Berat saat ongkir terakhir dihitung, dan layanan yang dipilih sebelum dihitung ulang. */
  const beratOngkirRef = useRef<number | null>(null);
  const layananDipilihRef = useRef("");

  /** Tamu yang sudah punya akun: masuk dulu, lalu kembali ke checkout (produk yang dipilih ikut terbawa). */
  function goLogin() {
    trackCheckout("login_klik");
    const localePath = window.location.pathname.split("/")[1] || "id";
    router.push(`/${localePath}/akun/login?redirect=${encodeURIComponent("/checkout" + window.location.search)}`);
  }
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethodRow[]>([]);
  const visiblePaymentMethods = hasPreorder
    ? paymentMethods.filter((m) => normalizeMethodType(m.method_type) !== "cod")
    : paymentMethods;

  // ── Shipping state ──
  const [berat, setBerat] = useState(800);
  // Berat unit tiap produk (gram) dari DATABASE, di-key id produk (slug). Sumber kebenaran
  // berat kirim = `products.weight`, bukan katalog statis.
  const [productWeights, setProductWeights] = useState<Record<string, number>>({});
  /** Berat per varian (produk+warna+ukuran) dari `product_variants.weight` — kosong = pakai berat produk. */
  const [variantWeights, setVariantWeights] = useState<Record<string, number>>({});
  const [shipOptions, setShipOptions] = useState<ShipOpt[]>([]);
  const [loadingCost, setLoadingCost] = useState(false);
  const [shippingError, setShippingError] = useState<string | null>(null);
  const [kecamatanName, setKecamatanName] = useState("");
  // Wilayah dipilih dari dataset area J&T (sumber yang sama dengan Open Order & dashboard ops),
  // jadi nama kota/kecamatan yang tersimpan langsung bisa dipakai J&T untuk menghitung tarif.
  const [provinsiName, setProvinsiName] = useState("");
  const [wilayahProvinsi, setWilayahProvinsi] = useState<string[]>([]);
  const [wilayahKota, setWilayahKota] = useState<string[]>([]);
  const [wilayahKecamatan, setWilayahKecamatan] = useState<string[]>([]);
  const [wilayahManual, setWilayahManual] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/shipping/wilayah")
      .then((res) => res.json())
      .then((json) => {
        if (active && Array.isArray(json?.data)) setWilayahProvinsi(json.data.map((o: { name: string }) => o.name));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (wilayahManual || !provinsiName) {
      setWilayahKota([]);
      return undefined;
    }
    let active = true;
    fetch(`/api/shipping/wilayah?province=${encodeURIComponent(provinsiName)}`)
      .then((res) => res.json())
      .then((json) => {
        if (active && Array.isArray(json?.data)) setWilayahKota(json.data.map((o: { name: string }) => o.name));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [provinsiName, wilayahManual]);

  useEffect(() => {
    if (wilayahManual || !kota) {
      setWilayahKecamatan([]);
      return undefined;
    }
    let active = true;
    fetch(`/api/shipping/wilayah?city=${encodeURIComponent(kota)}`)
      .then((res) => res.json())
      .then((json) => {
        if (active && Array.isArray(json?.data)) setWilayahKecamatan(json.data.map((o: { name: string }) => o.name));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [kota, wilayahManual]);
  const [originId, setOriginId] = useState<number | null>(null);
  const [enabledCouriers, setEnabledCouriers] = useState<string[]>([]);
  const [shippingProvider, setShippingProvider] = useState<"rajaongkir" | "jnt">("rajaongkir");
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const lastResolvedRef = useRef<string>("");

  // Load store settings (origin + couriers) on mount
  useEffect(() => {
    (async () => {
      console.log("[CHECKOUT] ⚙️ Loading store settings...");
      try {
        const { data: settings, error } = await supabase
          .from("store_settings")
          .select("origin_district_id, origin_province_id, origin_city_id, enabled_couriers, shipping_provider")
          .eq("id", 1)
          .single();

        if (error) console.error("[CHECKOUT] ❌ Store settings error:", error);

        console.log("[CHECKOUT] ⚙️ === STORE SETTINGS ===");
        console.log("[CHECKOUT] ⚙️ origin_province_id:", settings?.origin_province_id);
        console.log("[CHECKOUT] ⚙️ origin_city_id:", settings?.origin_city_id);
        console.log("[CHECKOUT] ⚙️ origin_district_id:", settings?.origin_district_id);
        console.log("[CHECKOUT] ⚙️ enabled_couriers:", settings?.enabled_couriers);

        if (settings?.origin_district_id) {
          setOriginId(settings.origin_district_id);
          console.log("[CHECKOUT] ⚙️ Origin ID:", settings.origin_district_id);
        } else {
          console.warn("[CHECKOUT] ⚠️ No origin_district_id in store_settings!");
        }

        if (settings?.enabled_couriers) {
          try {
            const parsed = typeof settings.enabled_couriers === "string"
              ? JSON.parse(settings.enabled_couriers)
              : settings.enabled_couriers;
            setEnabledCouriers(parsed);
            console.log("[CHECKOUT] ⚙️ Enabled couriers:", parsed);
          } catch (e) {
            console.error("[CHECKOUT] ❌ Failed to parse enabled_couriers:", e);
          }
        }

        if (settings?.shipping_provider) {
          setShippingProvider(settings.shipping_provider);
          console.log("[CHECKOUT] ⚙️ Shipping provider:", settings.shipping_provider);
        }
      } catch (e) {
        console.error("[CHECKOUT] ❌ Gagal load store settings:", e);
      } finally {
        setSettingsLoaded(true);
        console.log("[CHECKOUT] ⚙️ Settings loaded flag set to true");
      }
    })();
  }, []);

  // Fetch payment methods — bank / QRIS / e-wallet / COD semua diatur dari admin
  useEffect(() => {
    async function fetchPayment() {
      const rows = await fetchActivePaymentMethods();
      console.log("[CHECKOUT] 💳 Payment methods:", rows.length);
      setPaymentMethods(rows);
    }
    fetchPayment();
  }, []);

  // Fetch saved addresses + prefill
  useEffect(() => {
    async function fetchAddresses() {
      console.log("[CHECKOUT] 📇 Fetching saved addresses...");
      let user = null;
      try {
        const { data } = await supabase.auth.getUser();
        user = data.user;
      } catch (authErr) {
        console.log("[CHECKOUT] 📇 Auth check error:", authErr);
      }
      if (!user) {
        // Tamu boleh checkout: server membuat/menautkan akun dari nomor WhatsApp. Tanpa alamat tersimpan.
        setIsGuest(true);
        trackCheckout("lihat_checkout", { tamu: true }, true);
        return;
      }
      trackCheckout("lihat_checkout", { tamu: false }, true);
      if (realEmail(user.email)) setEmail(realEmail(user.email));
      console.log("[CHECKOUT] 📇 User ID:", user.id);
      const { data, error } = await supabase
        .from("saved_addresses")
        .select("*")
        .eq("customer_id", user.id)
        .order("is_default", { ascending: false })
        .order("created_at", { ascending: true });

      if (error) console.error("[CHECKOUT] ❌ Addresses fetch error:", error);
      console.log("[CHECKOUT] 📇 Addresses found:", data?.length || 0);

      if (data && data.length > 0) {
        data.forEach((a, i) => console.log(`[CHECKOUT] 📇   [${i}] ${a.label}: ${a.kecamatan || "?"}, ${a.city}, ${a.postal_code} (district_id: ${a.district_id || "null"})`));
        setSavedAddresses(data);
        const defaultAddr = data.find((a) => a.is_default) || data[0];
        console.log("[CHECKOUT] 📇 Default address:", defaultAddr.label, defaultAddr.id);
        setSelectedAddressId(defaultAddr.id);
        setNama(defaultAddr.recipient_name);
        setWhatsapp(localPhone(defaultAddr.phone));
        setAlamat(defaultAddr.address);
        setKota(defaultAddr.city);
        setKodepos(defaultAddr.postal_code);
      }
    }
    fetchAddresses();
  }, []);

  // Ambil berat asli (gram) dari DATABASE: berat produk + berat per VARIAN (produk+warna+ukuran).
  // Berat varian yang kosong otomatis jatuh ke berat produk — perilaku lama tidak berubah.
  useEffect(() => {
    const ids = Array.from(new Set([
      ...(isCartMode ? items.map((i) => i.id) : []),
      ...(productId ? [productId] : []),
      OPEN_ORDER_ADDON_TARGET_ID,
    ].filter(Boolean)));
    if (ids.length === 0) return;
    let active = true;
    Promise.all([
      supabase.from("products").select("id, weight").in("id", ids),
      supabase.from("product_variants").select("product_id, color, size, weight").in("product_id", ids),
    ]).then(([prodRes, varRes]) => {
      if (!active) return;
      setProductWeights(productWeightMapFromRows(prodRes.data));
      setVariantWeights(variantWeightMapFromRows(varRes.data));
    });
    return () => { active = false; };
  }, [isCartMode, items, productId]);

  // Berat kirim = Σ (berat VARIAN ukuran → berat produk → 800 g) × qty, satuan gram.
  // Fallback 800 g/unit HANYA untuk item yang beratnya memang belum ada di database.
  useEffect(() => {
    if (isCartMode) {
      const lines = [
        ...items.map((i) => ({ productId: i.id, color: i.color, size: i.size, quantity: i.qty })),
        ...(coverDipakai ? [{ productId: OPEN_ORDER_ADDON_TARGET_ID, color: coverPilih, size: OPEN_ORDER_ADDON_VARIANT.size, quantity: coverJumlah }] : []),
      ];
      const { grams, missingQty } = sumWeightGramsBySize(lines, productWeights, variantWeights);
      const w = Math.max(300, grams + missingQty * 800);
      setBerat(w);
      console.log("[CHECKOUT] ⚖️ Weight (cart mode):", w, "g", { grams, missingQty });
    } else if (productId) {
      const lines = [
        { productId, color: colorParam, size: sizeParam, quantity: qty },
        ...(coverDipakai ? [{ productId: OPEN_ORDER_ADDON_TARGET_ID, color: coverPilih, size: OPEN_ORDER_ADDON_VARIANT.size, quantity: coverJumlah }] : []),
      ];
      const { grams, missingQty } = sumWeightGramsBySize(lines, productWeights, variantWeights);
      const w = Math.max(300, grams + missingQty * 800);
      setBerat(w);
      console.log("[CHECKOUT] ⚖️ Weight (product mode):", w, "g");
    }
  }, [isCartMode, items, qty, productId, colorParam, sizeParam, productWeights, variantWeights, coverDipakai, coverPilih, coverJumlah]);

  // Meta Pixel: InitiateCheckout — sekali per kunjungan checkout. Keranjang baru terisi
  // setelah localStorage selesai dimuat, jadi event menunggu item/produk siap (bukan mount kosong).
  const initiateCheckoutTracked = useRef(false);
  useEffect(() => {
    if (initiateCheckoutTracked.current) return;
    if (isCartMode && items.length > 0) {
      // ID mengikuti item katalog Meta: series = id produk, non-series = id per ukuran.
      const contentIds = Array.from(new Set(
        items.map(i => metaCatalogItemId({ id: i.id, series: i.series }, i.size))
      ));
      const numItems = items.reduce((sum, item) => sum + item.qty, 0);
      const total = items.reduce((sum, item) => {
        const unitPrice = (item.create_your_price_enabled && item.customer_price) ? item.customer_price : item.price;
        return sum + unitPrice * item.qty;
      }, 0);
      initiateCheckoutTracked.current = true;
      const { eventId } = trackInitiateCheckout(total, numItems, contentIds);
      sendCAPIEvent("InitiateCheckout", eventId, { value: total, currency: "IDR", content_ids: contentIds, num_items: numItems });
    } else if (!isCartMode && product) {
      const contentId = metaCatalogItemId({ id: product.id, series: product.series }, sizeParam);
      initiateCheckoutTracked.current = true;
      const { eventId } = trackInitiateCheckout(product.price * qty, qty, [contentId]);
      sendCAPIEvent("InitiateCheckout", eventId, { value: product.price * qty, currency: "IDR", content_ids: [contentId], num_items: qty });
    }
  }, [isCartMode, items, product, qty, sizeParam]);

  // ── Auto-trigger shipping calculation ──
  const calculateShipping = useCallback(async (addr: SavedAddress, signal?: AbortSignal) => {
    const callId = Math.random().toString(36).slice(2, 8);
    console.log(`[CHECKOUT] 🚛 [${callId}] Shipping calc start for: ${addr.label} (${addr.id})`);

    if (!originId) {
      console.error("[CHECKOUT] ❌ Origin toko belum diatur!");
      setShippingError("Origin toko belum diatur. Hubungi admin.");
      return;
    }
    if (!addr.kecamatan) {
      console.error("[CHECKOUT] ❌ Kecamatan tidak tersedia di alamat!");
      setShippingError("Kecamatan tidak tersedia di alamat ini.");
      return;
    }

    const addrKey = `${addr.id}-${addr.district_id || addr.kecamatan}`;
    // Guard: if same address already fully resolved (with results), skip
    if (addrKey === lastResolvedRef.current && shipOptions.length > 0 && !shippingError) {
      return;
    }
    // Guard: if same address is currently being processed (concurrent call), skip
    if (addr.id === lastResolvedRef.current) {
      return;
    }
    // Mark this address as "processing" BEFORE any async work
    lastResolvedRef.current = addr.id;
    beratOngkirRef.current = berat;

    console.log("[CHECKOUT] 🚛 Setting loading state...");
    setLoadingCost(true);
    setShipOptions([]);
    setSelectedShipping(null);
    setShippingError(null);

    try {
      let opts: ShipOpt[] = [];

      if (shippingProvider === "jnt") {
        // J&T API: use city/district names directly
        if (!addr.kecamatan) {
          setShippingError("Kecamatan tidak tersedia di alamat ini.");
          setLoadingCost(false);
          return;
        }
        const jntRes = await fetch("/api/shipping/jnt-cost", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ city: addr.city || "DEPOK", district: addr.kecamatan, weight: berat }),
          signal: signal ?? AbortSignal.timeout(15000),
        });
        const jntJson = await jntRes.json();
        if (jntJson.error) throw new Error(jntJson.error);
        opts = jntJson.data || [];
      } else {
        // RajaOngkir sudah tidak dipakai lagi: tarif selalu dari API J&T. Kalau provider toko
        // bukan "jnt", tampilkan pesan yang jelas daripada menghitung ongkir dari sistem lama.
        console.error("[CHECKOUT] ❌ shipping_provider bukan 'jnt' — jalur RajaOngkir sudah dilepas.");
        setShippingError("Metode pengiriman belum disiapkan. Hubungi admin untuk mengaktifkan J&T.");
        setLoadingCost(false);
        return;
      }

      if (opts.length === 0) {
        console.warn("[CHECKOUT] ⚠️ No shipping options returned!");
        setShippingError("Tidak ada opsi pengiriman ditemukan untuk tujuan ini.");
      } else {
        setShipOptions(opts);
        lastResolvedRef.current = addrKey;
        console.log(`[CHECKOUT] ✅ [${callId}] Shipping options set:`, opts.length, "options");
      }
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") {
        console.log(`[CHECKOUT] ⏭️ [${callId}] Shipping calc aborted (effect re-fired or unmounted)`);
        return;
      }
      console.error("[CHECKOUT] ❌ Shipping calculation error:", e);
      setShippingError("Gagal menghitung ongkir. Periksa koneksi Anda dan coba lagi.");
      lastResolvedRef.current = ""; // Clear processing state on error so user can retry
    } finally {
      setLoadingCost(false);
    }
  }, [originId, berat, enabledCouriers, shippingProvider]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-calculate when default address is selected and settings are loaded
  const shippingCalcTimerRef = useRef<NodeJS.Timeout | null>(null);
  useEffect(() => {
    if (!settingsLoaded || !originId) return;

    // Create a fresh AbortController for this effect lifecycle
    const controller = new AbortController();

    if (selectedAddressId && savedAddresses.length > 0) {
      const addr = savedAddresses.find((a) => a.id === selectedAddressId);
      if (addr) {
        // Debounce: clear previous timer, wait 400ms before triggering
        if (shippingCalcTimerRef.current) clearTimeout(shippingCalcTimerRef.current);
        shippingCalcTimerRef.current = setTimeout(() => {
          calculateShipping(addr, controller.signal);
        }, 400);
      }
    }
    return () => {
      controller.abort();
      if (shippingCalcTimerRef.current) clearTimeout(shippingCalcTimerRef.current);
    };
  }, [settingsLoaded, originId, selectedAddressId, savedAddresses.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Auto-trigger shipping for manual address (non-logged-in) ──
  useEffect(() => {
    // Only trigger for manual address (no saved address selected)
    if (selectedAddressId && savedAddresses.length > 0) return;
    if (!originId || !settingsLoaded) return;
    if (!kecamatanName.trim() || !kota.trim()) return;
    if (loadingCost) return;

    // Debounce: wait 1.5s after user stops typing
    console.log("[CHECKOUT] ⏱️ Debounce: kecamatan/kota changed, waiting 1.5s...");
    const timer = setTimeout(() => {
      console.log("[CHECKOUT] 🔄 Auto-triggering shipping for manual address:", { kecamatan: kecamatanName, city: kota });
      const tempAddr: SavedAddress = {
        id: "manual",
        label: "Manual",
        recipient_name: nama,
        phone: whatsapp,
        address: alamat,
        city: kota,
        postal_code: kodepos,
        is_default: false,
        kecamatan: kecamatanName,
        district_id: null,
      };
      calculateShipping(tempAddr);
    }, 1500);

    return () => clearTimeout(timer);
  }, [kecamatanName, kota]); // eslint-disable-line react-hooks/exhaustive-deps

  // Berat berubah SESUDAH ongkir dihitung (mis. cover ditambah/dihapus) → tarif J&T bisa pindah
  // tingkat kg, sedangkan server memverifikasi tarif dari berat server. Hitung ulang otomatis dan
  // pertahankan layanan yang sudah dipilih.
  useEffect(() => {
    if (beratOngkirRef.current === null || beratOngkirRef.current === berat) return;
    if (loadingCost || (shipOptions.length === 0 && !selectedShipping)) return;
    const addr: SavedAddress | undefined =
      selectedAddressId && savedAddresses.length > 0
        ? savedAddresses.find((a) => a.id === selectedAddressId)
        : kecamatanName.trim() && kota.trim()
          ? { id: "manual", label: "Manual", recipient_name: nama, phone: whatsapp, address: alamat, city: kota, postal_code: kodepos, is_default: false, kecamatan: kecamatanName, district_id: null }
          : undefined;
    if (!addr) return;
    layananDipilihRef.current = selectedShipping ? `${selectedShipping.courier}|${selectedShipping.service}` : "";
    resetOngkirPick();
    calculateShipping(addr);
  }, [berat, loadingCost]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!layananDipilihRef.current || shipOptions.length === 0) return;
    const sama = shipOptions.find((o) => `${o.courier}|${o.service}` === layananDipilihRef.current);
    layananDipilihRef.current = "";
    if (sama) setSelectedShipping(sama);
  }, [shipOptions]);

  // ── Pelacakan corong checkout: tanpa data pribadi (lihat src/lib/checkout-track.ts) ──
  useEffect(() => {
    if (nama.trim().length >= 2 && validatePhone(whatsapp)) trackCheckout("kontak_terisi", undefined, true);
  }, [nama, whatsapp]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (kecamatanName.trim() || selectedAddressId) trackCheckout("wilayah_dipilih", undefined, true);
  }, [kecamatanName, selectedAddressId]);
  useEffect(() => {
    if (shipOptions.length > 0) trackCheckout("ongkir_tampil", undefined, true);
  }, [shipOptions.length]);
  useEffect(() => {
    if (selectedShipping) trackCheckout("ongkir_dipilih", { kurir: selectedShipping.courier }, true);
  }, [selectedShipping]);
  useEffect(() => {
    if (payment) trackCheckout("bayar_dipilih", undefined, true);
  }, [payment]);

  function handleSelectAddress(addr: SavedAddress) {
    console.log("[CHECKOUT] 👆 User selected address:", { id: addr.id, label: addr.label, kecamatan: addr.kecamatan, city: addr.city, district_id: addr.district_id });
    setSelectedAddressId(addr.id);
    setNama(addr.recipient_name);
    setWhatsapp(localPhone(addr.phone));
    setAlamat(addr.address);
    setKota(addr.city);
    setProvinsiName(addr.province || "");
    setKodepos(addr.postal_code);
    setShipOptions([]);
    setSelectedShipping(null);
    setShippingError(null);
    // Don't clear lastResolvedRef here — let the guard in calculateShipping handle it
    // The debounce + addr.id guard prevent double-hit for same address
  }

  /** Setiap perubahan wilayah membatalkan hasil ongkir sebelumnya (perilaku lama dipertahankan). */
  function resetOngkirPick() {
    lastResolvedRef.current = "";
    setShipOptions([]);
    setSelectedShipping(null);
    setErrors((p) => ({ ...p, kecamatan: "", kota: "" }));
  }

  function validatePhone(p: string): boolean {
    return /^(\+62|62|0)8[1-9][0-9]{6,10}$/.test(p.replace(/[\s-]/g, ""));
  }

  async function handleSubmit() {
    console.log("[CHECKOUT] 📦 === ORDER SUBMIT START ===");
    trackCheckout("klik_buat_pesanan");
    const selectedAddr = savedAddresses.find((a) => a.id === selectedAddressId);
    const e: Record<string, string> = {};
    if (!nama.trim()) e.nama = "Nama lengkap wajib diisi";
    if (!whatsapp.trim()) e.whatsapp = "No. WhatsApp wajib diisi";
    else if (!validatePhone(whatsapp)) e.whatsapp = "Nomor WhatsApp tidak valid";
    if (!alamat.trim()) e.alamat = "Alamat lengkap wajib diisi";
    if (!kota.trim()) e.kota = "Kota/Kabupaten wajib diisi";
    // Alamat manual (tanpa alamat tersimpan): kecamatan wajib. Tanpa kecamatan, alamat di
    // pesanan jadi tidak lengkap dan resi J&T ("Atur Pesanan") kehilangan kode area.
    if (!selectedAddr && !kecamatanName.trim()) e.kecamatan = "Kecamatan wajib diisi";
    if (kodepos && !/^\d{5}$/.test(kodepos)) e.kodepos = "Kode pos harus 5 digit";
    if (!selectedShipping) e.shipping = "Pilih metode pengiriman";
    if (hasPreorder && !poConsent) e.poConsent = "Centang persetujuan Pre-Order dulu.";
    if (!payment || !visiblePaymentMethods.some((m) => m.id === payment)) e.payment = "Pilih metode pembayaran";
    if (!isCartMode && !product) e.submit = "Keranjang Anda kosong. Pilih produk terlebih dahulu.";

    if (Object.keys(e).length > 0) {
      console.log("[CHECKOUT] ❌ Validation errors:", e);
      setErrors(e);
      const firstKey = Object.keys(e)[0];
      trackCheckout("gagal_buat_pesanan", { alasan: "validasi", field: firstKey });
      const el = document.querySelector(`[data-field="${firstKey}"]`);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }

    console.log("[CHECKOUT] 📦 Validation passed");
    console.log("[CHECKOUT] 📦 Shipping:", selectedShipping);
    console.log("[CHECKOUT] 📦 Origin ID:", originId);
    console.log("[CHECKOUT] 📦 Weight:", berat);

    setErrors({});
    setSubmitting(true);

    try {
      const payload = {
        customer: { name: nama, email, whatsapp },
        shipping: {
          address: alamat,
          city: kota,
          // Alamat tersimpan → kecamatan dari address book; alamat manual → kecamatan yang
          // diketik customer. Dulu kecamatan manual terbuang, jadi pesanan masuk tanpa kecamatan.
          district: selectedAddr ? selectedAddr.kecamatan || "" : kecamatanName.trim(),
          // Provinsi ikut dikirim kalau customer memakai alamat tersimpan (data dari address book),
          // supaya pesanan menyimpan provinsi sebagai kolom terpisah — bukan cuma di teks kota.
          province: selectedAddr?.province || provinsiName || "",
          postalCode: kodepos,
          notes: catatanKurir,
          method: `${selectedShipping!.courier} - ${selectedShipping!.service}`,
          cost: selectedShipping!.cost,
          originDistrictId: originId,
          destinationDistrictId: selectedAddr?.district_id,
          weight: berat,
        },
        paymentMethod: payment,
        // Pre-Order: persetujuan "tidak bisa dibatalkan"; server menolak PO tanpa ini.
        preorderConsent: hasPreorder ? poConsent : undefined,
        // Hanya pilihannya; baris, harga, stok, dan berat cover ditentukan server.
        addonCover: coverDipakai ? coverPilih : null,
        addonQty: coverDipakai ? coverJumlah : 1,
        discount,
        voucherCode: promoApplied ? voucherCode : null,
        voucherId: promoApplied ? voucherId : null,
        // Meta CAPI: identifier browser (fbp/fbc) + URL halaman, dipakai server saat Purchase.
        meta: {
          ...getMetaBrowserIds(),
          eventSourceUrl: typeof window !== "undefined" ? window.location.href : undefined,
        },
        items: isCartMode
          ? items.map((item) => ({
              productId: item.id,
              name: item.name,
              image: item.image,
              color: item.color,
              size: item.size,
              series: item.series || null,
              kain: item.kain || null,
              quantity: item.qty,
              price: item.create_your_price_enabled && item.customer_price ? item.customer_price : item.price,
              customer_price: item.customer_price || null,
              minimum_price: item.minimum_price || null,
              create_your_price_enabled: item.create_your_price_enabled || false,
              preorder: item.preorder === true ? true : undefined,
            }))
          : [{
              productId: product!.id,
              name: product!.name,
              image: product!.image,
              color: selectedColor,
              size: selectedSize,
              series: product!.series || null,
              kain: product!.jenis_kain?.name || product!.kain || null,
              quantity: qty,
              price: product!.price,
              customer_price: null,
              minimum_price: null,
              create_your_price_enabled: false,
            }],
      };

      console.log("[CHECKOUT] 📦 Payload built. Items:", payload.items.length, "Shipping:", payload.shipping.method, "Payment:", payload.paymentMethod);
      console.log("[CHECKOUT] 📦 Sending to /api/orders...");

      const { data: { session: orderSession } } = await supabase.auth.getSession();
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${orderSession?.access_token || ""}`,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(30000),
      });

      console.log("[CHECKOUT] 📦 /api/orders status:", res.status);
      const data = await res.json();
      console.log("[CHECKOUT] 📦 /api/orders response:", JSON.stringify(data).slice(0, 300));

      if (!res.ok) {
        console.error("[CHECKOUT] ❌ API returned error:", res.status, data.error);
        throw new Error(data.error || "Gagal membuat pesanan");
      }

      console.log("[CHECKOUT] ✅ ORDER SUCCESS:", data.orderNumber);
      setOrderPlaced(true);
      trackCheckout("pesanan_jadi", { tamu: isGuest, cover: coverDipakai, cover_qty: coverDipakai ? coverJumlah : 0 });
      clearCart();
      const orderNum = data.orderNumber || generateOrderNumber();
      // Pembayaran online (Mayar): link bayar dibuat server saat pesanan dibuat, jadi customer
      // (termasuk tamu yang belum masuk) langsung diarahkan ke halaman Mayar. Kalau server tidak
      // mengirim link, coba minta sekali lagi; kalau tetap gagal lanjut ke halaman sukses biasa.
      if (isOnlinePaymentMethod(paymentMethods.find((m) => m.id === payment) || null)) {
        const payUrl = data.paymentUrl || (await startOnlinePayment(orderNum));
        if (payUrl) {
          window.location.href = payUrl;
          return;
        }
      }
      // Token tautan pesanan: dipakai halaman sukses supaya pesanan tetap bisa dibuka walau
      // customer belum login (lihat src/lib/order-token.ts).
      const lookupQuery = data.orderToken ? `&t=${encodeURIComponent(data.orderToken)}` : "";
      console.log("[CHECKOUT] ✅ Redirecting to:", `/checkout/success?order=${orderNum}${lookupQuery}`);
      router.push(`/${locale}/checkout/success?order=${orderNum}${lookupQuery}`);
    } catch (err) {
      console.error("[CHECKOUT] ❌ Order submit error:", err);
      trackCheckout("gagal_buat_pesanan", { alasan: "server", pesan: err instanceof Error ? err.message.slice(0, 50) : "tidak diketahui" });
      if (err instanceof Error && err.name === "TimeoutError") {
        console.error("[CHECKOUT] ❌ Request timed out after 30s");
      }
      // Tampilkan pesan error dari server (misal "Stok tidak mencukupi") supaya jelas
      const msg = err instanceof Error && err.message ? err.message : "Terjadi kesalahan. Silakan coba lagi.";
      setErrors({ submit: msg });
    } finally {
      setSubmitting(false);
      console.log("[CHECKOUT] 📦 === ORDER SUBMIT END ===");
    }
  }

  if (orderPlaced) {
    return null;
  }

  const selectedColor = colorParam || product?.colors?.[0] || "-";
  const selectedSize = sizeParam;
  // Ongkir yang ditagih = setelah promo (kalau ada). Tanpa promo `payCost` kosong dan nilainya sama dengan `cost`.
  const shippingCost = selectedShipping ? (selectedShipping.payCost ?? selectedShipping.cost) || 0 : 0;
  const cartSubtotal = isCartMode ? items.reduce((sum, item) => {
    const unitPrice = (item.create_your_price_enabled && item.customer_price) ? item.customer_price : item.price;
    return sum + unitPrice * item.qty;
  }, 0) : (product?.price || 0) * qty;
  const subtotal = cartSubtotal;
  const total = subtotal + coverHarga - discount + shippingCost;

  async function applyPromo() {
    setPromoError("");
    const result = await applyVoucher(promoCode, whatsapp);
    if (result.ok) {
      setPromoCode("");
    } else {
      setPromoError(result.error || "Kode promo tidak valid");
    }
  }

  const CARD_STYLE: React.CSSProperties = { border: "1px solid rgba(0,0,0,.06)", boxShadow: "0 1px 2px rgba(0,0,0,.04), 0 12px 32px -12px rgba(0,0,0,.10)" };
  const selectStyle: React.CSSProperties = { background: "white", border: "1px solid rgba(0,0,0,.14)", color: "var(--espresso)", outline: "none" };

  return (
    <section className="min-h-screen" style={{ background: "var(--cream)" }}>
      <style>{`.checkout-input{transition:border-color .15s,box-shadow .15s;min-height:52px}.checkout-input:focus{border-color:var(--gold)!important;box-shadow:0 0 0 3px rgba(0,0,0,.08)}`}</style>
      {/* Header */}
      <header style={{ borderBottom: "1px solid rgba(0,0,0,.08)" }}>
        <div className="max-w-6xl mx-auto px-5 sm:px-8 h-16 sm:h-20 flex items-center justify-between">
          <a href={`/${locale}`} className="flex items-center gap-3">
            <span className="text-2xl sm:text-3xl tracking-[0.2em] font-medium" style={{ fontFamily: "var(--font-cormorant), Georgia, serif", color: "var(--espresso)" }}>SAMAQU</span>
          </a>
          <div className="flex items-center gap-2 text-[13px] sm:text-sm font-ui" style={{ color: "var(--text-secondary)" }}>
            <Lock size={15} strokeWidth={1.6} />
            <span>Pembayaran Aman</span>
          </div>
        </div>
      </header>

      {/* Breadcrumb + Title */}
      <div className="max-w-6xl mx-auto px-5 sm:px-8 pt-8 sm:pt-10 pb-2">
        <nav className="flex items-center gap-2 sm:gap-3 text-xs sm:text-sm font-ui" style={{ color: "var(--text-muted)" }}>
          <span style={{ color: orderPlaced ? "var(--text-muted)" : "var(--text-muted)" }}>Keranjang</span>
          <span style={{ color: "rgba(0,0,0,.3)" }}>/</span>
          <span className="font-medium" style={{ color: orderPlaced ? "var(--text-muted)" : "var(--gold)" }}>Checkout</span>
          <span style={{ color: "rgba(0,0,0,.3)" }}>/</span>
          <span className="font-medium" style={{ color: orderPlaced ? "var(--gold)" : "var(--text-muted)" }}>Selesai</span>
        </nav>
        <h1 className="text-[28px] sm:text-4xl lg:text-[44px] leading-[1.1] font-semibold tracking-tight mt-4 sm:mt-5" style={{ fontFamily: "var(--font-cormorant), Georgia, serif", color: "var(--espresso)" }}>
          {orderPlaced ? "Pesanan Terkirim" : "Detail Pemesanan"}
        </h1>
        <p className="mt-3 max-w-xl text-sm sm:text-[15px] font-ui leading-relaxed" style={{ color: "var(--text-secondary)" }}>
          {orderPlaced ? "Pesanan Anda sedang menunggu verifikasi admin." : <>Lengkapi data di bawah untuk menyelesaikan pesanan Anda.<span className="hidden sm:inline"> Tim kami siap membantu konsultasi ukuran bila diperlukan.</span></>}
        </p>
      </div>

      {/* Main: 2-column */}
      <main className="max-w-6xl mx-auto px-5 sm:px-8 py-6 sm:py-8 grid grid-cols-1 lg:grid-cols-[1fr_400px] gap-8 lg:gap-12 items-start">
        {/* Left: Form */}
        <form id="checkout-form" className="space-y-5 sm:space-y-10" onSubmit={(e) => { e.preventDefault(); handleSubmit(); }}>
          {/* Section 1: Contact */}
          <section className="rounded-2xl p-5 sm:p-7 bg-white" style={CARD_STYLE}>
            <div className="flex items-center gap-3 mb-5 sm:mb-6">
              <span className="w-8 h-8 rounded-full flex items-center justify-center text-[13px] font-ui font-semibold shadow-sm" style={{ background: "var(--espresso)", color: "var(--cream)" }}>1</span>
              <h2 className="text-[17px] sm:text-lg font-ui font-semibold tracking-tight" style={{ color: "var(--espresso)" }}>Kontak</h2>
              {isGuest && (
                <button type="button" onClick={goLogin} className="ml-auto text-xs font-medium whitespace-nowrap" style={{ color: "#8b6f42" }}>Sudah punya akun? Masuk</button>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
              <div className="sm:col-span-2" data-field="nama">
                <label className="block text-[13px] sm:text-sm font-ui font-medium mb-2" style={{ color: errors.nama ? "#e74c3c" : "var(--text-secondary)" }}>Nama Lengkap <span style={{ color: "var(--gold)" }}>*</span></label>
                <input type="text" autoComplete="name" value={nama} onChange={(e) => { setNama(e.target.value); setErrors((p) => ({ ...p, nama: "" })); }} className="w-full checkout-input rounded-xl px-4 py-3.5 text-base font-ui" style={{ ...selectStyle, border: `1px solid ${errors.nama ? "#e74c3c" : "rgba(0,0,0,.14)"}` }} placeholder="Contoh: Ahmad Fauzi" />
                {errors.nama && <p className="text-[11px] font-ui mt-1" style={{ color: "#e74c3c" }}>{errors.nama}</p>}
              </div>
              <div className="sm:col-span-2" data-field="whatsapp">
                <label className="block text-[13px] sm:text-sm font-ui font-medium mb-2" style={{ color: errors.whatsapp ? "#e74c3c" : "var(--text-secondary)" }}>Nomor WhatsApp <span style={{ color: "var(--gold)" }}>*</span></label>
                <input type="tel" inputMode="tel" autoComplete="tel" value={whatsapp} onChange={(e) => { setWhatsapp(e.target.value); setErrors((p) => ({ ...p, whatsapp: "" })); }} className="w-full checkout-input rounded-xl px-4 py-3.5 text-base font-ui" style={{ ...selectStyle, border: `1px solid ${errors.whatsapp ? "#e74c3c" : "rgba(0,0,0,.14)"}` }} placeholder="0812 3456 7890" />
                {errors.whatsapp && <p className="text-[11px] font-ui mt-1" style={{ color: "#e74c3c" }}>{errors.whatsapp}</p>}
                {isGuest && !errors.whatsapp && (
                  <p className="text-[11px] font-ui mt-1.5" style={{ color: "var(--text-muted)" }}>Tanpa daftar. Akunmu dibuat otomatis dari nomor ini, link buat password kami kirim lewat WhatsApp.</p>
                )}
              </div>
            </div>
          </section>

          {/* Section 2: Shipping Address */}
          <section className="rounded-2xl p-5 sm:p-7 bg-white" style={CARD_STYLE}>
            <div className="flex items-center gap-3 mb-5 sm:mb-6">
              <span className="w-8 h-8 rounded-full flex items-center justify-center text-[13px] font-ui font-semibold shadow-sm" style={{ background: "var(--espresso)", color: "var(--cream)" }}>2</span>
              <h2 className="text-[17px] sm:text-lg font-ui font-semibold tracking-tight" style={{ color: "var(--espresso)" }}>Alamat Pengiriman</h2>
            </div>

            {savedAddresses.length > 0 && !showNewAddress && (
              <div className="mb-4 space-y-2">
                {savedAddresses.map((addr) => (
                  <label key={addr.id} className="flex items-start gap-3 rounded-2xl p-4 cursor-pointer transition-all hover:shadow-sm" style={{ border: `1.5px solid ${selectedAddressId === addr.id ? "var(--gold)" : "rgba(0,0,0,.15)"}`, background: selectedAddressId === addr.id ? "rgba(0,0,0,.04)" : "white" }}
                    onClick={() => handleSelectAddress(addr)}>
                    <span className="relative w-4 h-4 rounded-full border-2 flex-shrink-0 mt-0.5" style={{ borderColor: selectedAddressId === addr.id ? "var(--gold)" : "var(--text-muted)" }}>
                      {selectedAddressId === addr.id && <span className="absolute inset-[3px] rounded-full" style={{ background: "var(--gold)" }} />}
                    </span>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium" style={{ color: "var(--espresso)" }}>{addr.label}</span>
                        {addr.is_default && <span className="text-[10px] px-2 py-0.5 rounded-full font-medium" style={{ background: "rgba(0,0,0,.15)", color: "var(--gold)" }}>Utama</span>}
                      </div>
                      <p className="text-xs mt-0.5" style={{ color: "var(--text-secondary)" }}>{addr.recipient_name} · {addr.phone}</p>
                      <p className="text-xs" style={{ color: "var(--text-muted)" }}>{addr.address}, {addr.kecamatan ? `${addr.kecamatan}, ` : ""}{addr.city}{addr.province ? `, ${addr.province}` : ""} {addr.postal_code}</p>
                    </div>
                  </label>
                ))}
                <button type="button" onClick={() => { setShowNewAddress(true); setSelectedAddressId(""); lastResolvedRef.current = ""; }} className="text-xs font-medium mt-1" style={{ color: "#8b6f42" }}>+ Gunakan Alamat Baru</button>
              </div>
            )}

            {(savedAddresses.length === 0 || showNewAddress) && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                {savedAddresses.length > 0 && (
                  <div className="sm:col-span-2">
                    <button type="button" onClick={() => { setShowNewAddress(false); const a = savedAddresses.find((x) => x.is_default) || savedAddresses[0]; if (a) handleSelectAddress(a); }} className="text-xs font-medium" style={{ color: "#8b6f42" }}>← Kembali ke alamat tersimpan</button>
                  </div>
                )}
                <div className="sm:col-span-2" data-field="provinsi">
                  <WilayahSelect
                    label="Provinsi"
                    variant="store"
                    required={false}
                    value={provinsiName}
                    options={wilayahProvinsi}
                    disabled={wilayahManual}
                    placeholder="Pilih provinsi"
                    onChange={(next: string) => {
                      setProvinsiName(next);
                      setKota("");
                      setKecamatanName("");
                      resetOngkirPick();
                    }}
                  />
                </div>
                <div data-field="kota">
                  {wilayahManual ? (
                    <>
                      <label className="block text-[13px] sm:text-sm font-ui font-medium mb-2" style={{ color: errors.kota ? "#e74c3c" : "var(--text-secondary)" }}>Kota / Kabupaten <span style={{ color: "var(--gold)" }}>*</span></label>
                      <input type="text" value={kota} onChange={(e) => { setKota(e.target.value); setErrors((p) => ({ ...p, kota: "" })); lastResolvedRef.current = ""; }} className="w-full checkout-input rounded-xl px-4 py-3.5 text-base font-ui" style={{ ...selectStyle, border: `1px solid ${errors.kota ? "#e74c3c" : "rgba(0,0,0,.14)"}` }} placeholder="Contoh: Jakarta Barat" />
                      {errors.kota && <p className="text-[11px] font-ui mt-1" style={{ color: "#e74c3c" }}>{errors.kota}</p>}
                    </>
                  ) : (
                    <WilayahSelect
                      label="Kota / Kabupaten"
                      variant="store"
                      value={kota}
                      options={wilayahKota}
                      disabled={!provinsiName}
                      error={errors.kota}
                      placeholder={provinsiName ? "Pilih kota / kabupaten" : "Pilih provinsi dulu"}
                      onChange={(next: string) => {
                        setKota(next);
                        setKecamatanName("");
                        resetOngkirPick();
                      }}
                    />
                  )}
                </div>
                <div data-field="kecamatan">
                  {wilayahManual ? (
                    <>
                      <label className="block text-[13px] sm:text-sm font-ui font-medium mb-2" style={{ color: errors.kecamatan ? "#e74c3c" : "var(--text-secondary)" }}>Kecamatan <span style={{ color: "var(--gold)" }}>*</span></label>
                      <input type="text" value={kecamatanName} onChange={(e) => {
                        setKecamatanName(e.target.value);
                        setErrors((p) => ({ ...p, kecamatan: "" }));
                        lastResolvedRef.current = "";
                        setShipOptions([]);
                        setSelectedShipping(null);
                      }} className="w-full checkout-input rounded-xl px-4 py-3.5 text-base font-ui" style={{ ...selectStyle, border: `1px solid ${errors.kecamatan ? "#e74c3c" : "rgba(0,0,0,.14)"}` }} placeholder="Contoh: Cengkareng" />
                      {errors.kecamatan && <p className="text-[11px] font-ui mt-1" style={{ color: "#e74c3c" }}>{errors.kecamatan}</p>}
                    </>
                  ) : (
                    <WilayahSelect
                      label="Kecamatan"
                      variant="store"
                      value={kecamatanName}
                      options={wilayahKecamatan}
                      disabled={!kota}
                      error={errors.kecamatan}
                      placeholder={kota ? "Pilih kecamatan" : "Pilih kota / kabupaten dulu"}
                      hint="Ongkir J&T dihitung otomatis dari kecamatan ini."
                      onChange={(next: string) => {
                        setKecamatanName(next);
                        resetOngkirPick();
                      }}
                    />
                  )}
                </div>
                <div className="sm:col-span-2 -mt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setWilayahManual((prev) => !prev);
                      resetOngkirPick();
                    }}
                    className="text-xs font-medium"
                    style={{ color: "#8b6f42" }}
                  >
                    {wilayahManual ? "← Kembali pilih dari daftar" : "Kecamatan tidak ada di daftar? Ketik manual"}
                  </button>
                </div>
                <div className="sm:col-span-2" data-field="alamat">
                  <label className="block text-[13px] sm:text-sm font-ui font-medium mb-2" style={{ color: errors.alamat ? "#e74c3c" : "var(--text-secondary)" }}>Alamat Lengkap <span style={{ color: "var(--gold)" }}>*</span></label>
                  <textarea rows={3} autoComplete="street-address" value={alamat} onChange={(e) => { setAlamat(e.target.value); setErrors((p) => ({ ...p, alamat: "" })); }} className="w-full checkout-input rounded-xl px-4 py-3.5 text-base font-ui resize-none" style={{ ...selectStyle, border: `1px solid ${errors.alamat ? "#e74c3c" : "rgba(0,0,0,.14)"}` }} placeholder="Jalan, nomor rumah, RT/RW, kelurahan" />
                  {errors.alamat && <p className="text-[11px] font-ui mt-1" style={{ color: "#e74c3c" }}>{errors.alamat}</p>}
                </div>
                {/* Kode pos diisi server dari kota + kecamatan; kolomnya hanya muncul kalau wilayah diketik manual. */}
                {wilayahManual && (
                  <div className="sm:col-span-2" data-field="kodepos">
                    <label className="block text-[13px] sm:text-sm font-ui font-medium mb-2" style={{ color: errors.kodepos ? "#e74c3c" : "var(--text-secondary)" }}>Kode Pos (opsional)</label>
                    <input type="text" inputMode="numeric" autoComplete="postal-code" value={kodepos} onChange={(e) => { setKodepos(e.target.value); setErrors((p) => ({ ...p, kodepos: "" })); }} className="w-full checkout-input rounded-xl px-4 py-3.5 text-base font-ui" style={{ ...selectStyle, border: `1px solid ${errors.kodepos ? "#e74c3c" : "rgba(0,0,0,.14)"}` }} placeholder="40123" />
                    {errors.kodepos && <p className="text-[11px] font-ui mt-1" style={{ color: "#e74c3c" }}>{errors.kodepos}</p>}
                  </div>
                )}
                <div className="sm:col-span-2">
                  <label className="block text-[13px] sm:text-sm font-ui font-medium mb-2" style={{ color: "var(--text-secondary)" }}>Catatan pesanan (opsional)</label>
                  <input type="text" value={catatanKurir} onChange={(e) => setCatatanKurir(e.target.value)} className="w-full checkout-input rounded-xl px-4 py-3.5 text-base font-ui" style={selectStyle} placeholder="Contoh: packing khusus" />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[13px] sm:text-sm font-ui font-medium mb-2" style={{ color: "var(--text-secondary)" }}>Email (opsional)</label>
                  <input type="email" inputMode="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full checkout-input rounded-xl px-4 py-3.5 text-base font-ui" style={selectStyle} placeholder="nama@email.com" />
                  <p className="text-[11px] font-ui mt-1.5" style={{ color: "var(--text-muted)" }}>Untuk bukti pembayaran. Kalau dikosongkan, info pesanan dikirim lewat WhatsApp.</p>
                </div>
              </div>
            )}
          </section>

          {/* Section 3: Shipping Method — RajaOngkir */}
          <section className="rounded-2xl p-5 sm:p-7 bg-white" style={CARD_STYLE}>
            <div className="flex items-center gap-3 mb-5 sm:mb-6">
              <span className="w-8 h-8 rounded-full flex items-center justify-center text-[13px] font-ui font-semibold shadow-sm" style={{ background: "var(--espresso)", color: "var(--cream)" }}>3</span>
              <h2 className="text-[17px] sm:text-lg font-ui font-semibold tracking-tight" style={{ color: "var(--espresso)" }}>Metode Pengiriman</h2>
            </div>

            {/* Origin not set warning */}
            {settingsLoaded && !originId && (
              <div className="rounded-lg p-3 text-sm font-ui mb-4" style={{ background: "rgba(231,76,60,.08)", color: "#e74c3c", border: "1px solid rgba(231,76,60,.15)" }}>
                Origin toko belum diatur. Hubungi admin untuk mengatur alamat toko di Pengaturan.
              </div>
            )}

            {/* Loading state */}
            {loadingCost && (
              <div className="flex items-center gap-2 py-4 text-sm font-ui" style={{ color: "var(--text-muted)" }}>
                <Loader2 size={16} className="animate-spin" style={{ color: "var(--gold)" }} />
                <span>Menghitung ongkos kirim…</span>
              </div>
            )}

            {/* Error state with retry */}
            {shippingError && !loadingCost && (
              <div className="rounded-lg p-4 text-sm font-ui" style={{ background: "rgba(231,76,60,.06)", border: "1px solid rgba(231,76,60,.15)" }}>
                <p style={{ color: "#e74c3c" }}>{shippingError}</p>
                {selectedAddressId && (
                  <button
                    type="button"
                    onClick={() => {
                      console.log("[CHECKOUT] 🔄 Retry clicked for address:", selectedAddressId);
                      const addr = savedAddresses.find((a) => a.id === selectedAddressId);
                      if (addr) {
                        lastResolvedRef.current = "";
                        calculateShipping(addr);
                      }
                    }}
                    className="mt-2 flex items-center gap-1.5 text-xs font-medium"
                    style={{ color: "var(--gold)" }}
                  >
                    <RefreshCw size={12} /> Coba Lagi
                  </button>
                )}
              </div>
            )}

            {/* Shipping options */}
            {shipOptions.length > 0 && !loadingCost && (
              <div className="space-y-2">
                {shipOptions.map((opt, i) => {
                  const isActive = selectedShipping?.courier === opt.courier && selectedShipping?.service === opt.service;
                  return (
                    <label
                      key={`${opt.courier}-${opt.service}-${i}`}
                      className="relative rounded-2xl p-4 flex items-start gap-3 cursor-pointer transition-all hover:shadow-sm"
                      style={{ border: `1.5px solid ${isActive ? "var(--gold)" : "rgba(0,0,0,.14)"}`, background: isActive ? "rgba(0,0,0,.035)" : "white" }}
                    >
                      <input
                        type="radio"
                        name="ship"
                        className="sr-only"
                        checked={isActive}
                        onChange={() => {
                          console.log("[CHECKOUT] 📦 Selected shipping:", opt);
                          setSelectedShipping(opt);
                        }}
                      />
                      <span className="relative mt-0.5 w-4 h-4 rounded-full border-2 flex-shrink-0" style={{ borderColor: isActive ? "var(--gold)" : "var(--text-muted)" }}>
                        {isActive && <span className="absolute inset-[3px] rounded-full" style={{ background: "var(--gold)" }} />}
                      </span>
                      <span className="flex-1">
                        <span className="flex items-center justify-between">
                          <span className="text-[13px] sm:text-sm font-ui font-medium" style={{ color: "var(--espresso)" }}>
                            {opt.courier.toUpperCase()} — {opt.service}
                          </span>
                          {opt.promoLabel ? (
                            <OngkirHargaPromo cost={opt.cost} payCost={opt.payCost ?? opt.cost} className="text-[13px] sm:text-sm font-ui" />
                          ) : (
                            <span className="text-[13px] sm:text-sm font-ui font-semibold" style={{ color: "var(--gold)" }}>
                              Rp {opt.cost.toLocaleString("id-ID")}
                            </span>
                          )}
                        </span>
                        <span className="block text-[11px] sm:text-xs font-ui mt-0.5" style={{ color: "var(--text-muted)" }}>
                          {opt.description}{opt.etd ? ` · Estimasi ${opt.etd}${/hari/i.test(opt.etd) ? "" : " hari"}` : ""}
                        </span>
                        {opt.promoLabel && (
                          <span className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
                            <OngkirPromoBadge label={opt.promoLabel} />
                            {/* Label "Hemat ongkir Rp..." sudah memuat nominal; kalimat hemat hanya untuk "Gratis ongkir". */}
                            {!opt.promoLabel.includes("Rp") && (
                              <span className="text-[11px] font-ui" style={{ color: "var(--text-muted)" }}>
                                {ongkirHematText(opt.discount ?? 0)}
                              </span>
                            )}
                          </span>
                        )}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}

            {/* Empty state when no address selected */}
            {shipOptions.length === 0 && !loadingCost && !shippingError && !selectedAddressId && (
              <p className="text-xs font-ui" style={{ color: "var(--text-muted)" }}>
                Pilih alamat pengiriman untuk menghitung ongkir otomatis.
              </p>
            )}

            {errors.shipping && <p className="text-[11px] font-ui mt-2" style={{ color: "#e74c3c" }}>{errors.shipping}</p>}
          </section>

          {/* Section 4: Payment Method */}
          <section data-field="payment" className="rounded-2xl p-5 sm:p-7 bg-white" style={CARD_STYLE}>
            <div className="flex items-center gap-3 mb-5 sm:mb-6">
              <span className="w-8 h-8 rounded-full flex items-center justify-center text-[13px] font-ui font-semibold shadow-sm" style={{ background: "var(--espresso)", color: "var(--cream)" }}>4</span>
              <h2 className="text-[17px] sm:text-lg font-ui font-semibold tracking-tight" style={{ color: "var(--espresso)" }}>Metode Pembayaran</h2>
            </div>
            <div className="space-y-3">
              {paymentMethods.length === 0 ? (
                <p className="text-xs font-ui" style={{ color: "var(--text-muted)" }}>
                  Metode pembayaran belum tersedia. Hubungi admin.
                </p>
              ) : visiblePaymentMethods.map((pm) => {
                const type = normalizeMethodType(pm.method_type);
                const active = payment === pm.id;
                const note = (type === "bank" || type === "ewallet") && pm.account_name ? `a.n. ${pm.account_name}` : null;
                return (
                  <label
                    key={pm.id}
                    className="pay-option relative rounded-2xl p-4 flex items-center gap-3 cursor-pointer transition-all hover:shadow-sm"
                    style={{ border: `1.5px solid ${active ? "var(--gold)" : "rgba(0,0,0,.14)"}`, background: active ? "rgba(0,0,0,.035)" : "white" }}
                  >
                    <input type="radio" name="pay" value={pm.id} checked={active} onChange={() => setPayment(pm.id)} className="sr-only" />
                    <span className="relative w-4 h-4 rounded-full border-2 flex-shrink-0" style={{ borderColor: active ? "var(--gold)" : "var(--text-muted)" }}>
                      {active && <span className="absolute inset-[3px] rounded-full" style={{ background: "var(--gold)" }} />}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-[13px] sm:text-sm font-ui font-medium truncate" style={{ color: "var(--espresso)" }}>{paymentMethodLabel(pm)}</span>
                      {note && <span className="block text-[11px] font-ui mt-0.5 truncate" style={{ color: "var(--text-muted)" }}>{note}</span>}
                    </span>
                    <PaymentIcon type={pm.icon || pm.method_type || undefined} size={22} style={{ color: "var(--text-secondary)" }} />
                  </label>
                );
              })}
            </div>
          </section>
          {errors.payment && <p className="text-[11px] font-ui" style={{ color: "#e74c3c" }}>{errors.payment}</p>}

          {/* Pre-Order: penjelasan + persetujuan wajib (tidak bisa dibatalkan, bayar lunas di muka). */}
          {hasPreorder && (
            <section data-field="poConsent" className="rounded-2xl p-5 sm:p-7 bg-white" style={{ ...CARD_STYLE, border: errors.poConsent ? "1.5px solid #e74c3c" : undefined }}>
              <div className="flex items-center gap-3">
                <span className="w-8 h-8 rounded-full flex items-center justify-center shadow-sm" style={{ background: "#111", color: "#fff" }}><Check size={15} strokeWidth={3} aria-hidden /></span>
                <h2 className="text-[17px] sm:text-lg font-ui font-semibold tracking-tight" style={{ color: "var(--espresso)" }}>Konfirmasi Pre-Order</h2>
              </div>
              <ul className="mt-4 space-y-2 text-[13.5px] font-ui leading-snug" style={{ color: "var(--text-secondary)" }}>
                {poItems.map((item) => (
                  <li key={`${item.id}-${item.size}`} className="flex justify-between gap-3">
                    <span className="min-w-0">{item.name} · Ukuran {item.size}</span>
                    <span className="shrink-0" style={{ color: "var(--espresso)" }}>×{item.qty}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-4 rounded-xl px-4 py-3 text-[13px] font-ui leading-relaxed" style={{ background: "#f7f5f0", color: "var(--text-secondary)" }}>
                Perkiraan siap sekitar <b style={{ color: "var(--espresso)" }}>{formatReadyDate(webPreorderReadyDate())}</b> ({WEB_PO_ESTIMATE} sejak pembayaranmu diterima).
                {hasReadyWithPreorder ? " Barang ready di pesanan ini ikut dikirim bareng saat Pre-Order siap." : ""}
              </div>
              <label className="mt-4 flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={poConsent}
                  onChange={(e) => { setPoConsent(e.target.checked); setErrors((p) => ({ ...p, poConsent: "" })); }}
                  className="mt-0.5 h-5 w-5 shrink-0 accent-black"
                />
                <span className="text-[13.5px] font-ui leading-snug" style={{ color: "var(--espresso)" }}>
                  Saya paham Pre-Order dibuat setelah pembayaran, estimasi {WEB_PO_ESTIMATE}, harus dibayar lunas, dan <b>tidak bisa dibatalkan</b>.
                </span>
              </label>
              {errors.poConsent && <p className="mt-2 text-[12px] font-ui" style={{ color: "#e74c3c" }}>{errors.poConsent}</p>}
            </section>
          )}

          {/* Submit error */}
          {errors.submit && (
            <div className="rounded-lg p-3 text-sm font-ui" style={{ background: "rgba(231,76,60,.1)", color: "#e74c3c", border: "1px solid rgba(231,76,60,.2)" }}>
              {errors.submit}
            </div>
          )}

        </form>

        {/* Right: Order Summary */}
        <aside className="lg:sticky lg:top-8">
          <div className="rounded-2xl p-5 sm:p-7 bg-white" style={CARD_STYLE}>
            <h2 className="text-[28px] sm:text-[32px] leading-none font-semibold mb-6 sm:mb-7" style={{ fontFamily: "var(--font-cormorant), Georgia, serif", color: "var(--espresso)" }}>Ringkasan Pesanan</h2>

            {isCartMode ? (
              <div className="space-y-6">
                {items.map((item) => (
                  <div key={`${item.id}-${item.color}-${item.size}-${item.series ?? ""}`} className="flex gap-4">
                    <div className="relative w-24 h-28 sm:w-[104px] sm:h-[128px] rounded-xl flex-shrink-0 overflow-hidden" style={{ background: "#e5e5e5" }}>
                      <PublicPhoto
                        src={cloudinaryUrl(item.image, { width: 200 })}
                        alt={item.name}
                        sizes="104px"
                        fallbackLabel={item.name}
                      />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-base sm:text-[17px] font-ui font-semibold leading-snug" style={{ color: "var(--espresso)" }}>{item.name}</p>
                      {item.preorder ? <PreorderBadge className="mt-1.5" /> : null}
                      {item.model && <p className="inline-block mt-1.5 rounded-full px-2.5 py-0.5 text-xs font-ui font-medium" style={{ background: "rgba(0,0,0,.07)", color: "var(--espresso)" }}>Model: {item.model}</p>}
                      <p className="text-[13px] sm:text-sm font-ui mt-1.5 leading-snug" style={{ color: "var(--text-muted)" }}>
                        {[item.kain ? `Kain ${item.kain}` : null, item.series, showItemColor(item) ? (isPaketItem(item) ? item.color : `Warna: ${item.color}`) : null, isPaketItem(item) ? null : `Ukuran: ${item.size}`, `×${item.qty}`].filter(Boolean).join(' · ')}
                      </p>
                      <p className="text-xs font-ui mt-1" style={{ color: "var(--text-muted)" }}>
                        Berat: {(() => { const w = variantWeights[variantWeightKey(item.id, item.color, item.size)] ?? productWeights[item.id] ?? 800; return w >= 1000 ? `${(w/1000).toFixed(1)} kg` : `${w} g`; })()} / item
                      </p>
                      {item.create_your_price_enabled && item.customer_price && (
                        <p className="text-xs font-ui mt-0.5" style={{ color: "var(--gold)" }}>Harga pilihanmu</p>
                      )}
                      <p className="text-base sm:text-[17px] font-ui font-semibold mt-2" style={{ color: "var(--espresso)" }}>Rp {((item.create_your_price_enabled && item.customer_price ? item.customer_price : item.price) * item.qty).toLocaleString("id-ID")}</p>
                    </div>
                  </div>
                ))}
              </div>
            ) : !product ? (
              <p className="text-sm font-ui" style={{ color: "var(--text-muted)" }}>
                Keranjang Anda kosong. Pilih produk terlebih dahulu untuk melanjutkan.
              </p>
            ) : (
              <div className="flex gap-4">
                <div className="relative w-24 h-28 sm:w-[104px] sm:h-[128px] rounded-xl flex-shrink-0 overflow-hidden" style={{ background: "#e5e5e5" }}>
                  <PublicPhoto
                    src={cloudinaryUrl(product.image, { width: 200 })}
                    alt={product.name}
                    sizes="104px"
                    fallbackLabel={product.name}
                  />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-base sm:text-[17px] font-ui font-semibold leading-snug" style={{ color: "var(--espresso)" }}>{product!.name}</p>
                  <p className="text-[13px] sm:text-sm font-ui mt-1.5 leading-snug" style={{ color: "var(--text-muted)" }}>{isPaketSize(selectedSize) ? variantName(selectedColor) : `Warna: ${selectedColor} · Ukuran: ${selectedSize}`}</p>
                  <p className="text-xs font-ui mt-1" style={{ color: "var(--text-muted)" }}>
                    Berat: {(() => { const w = variantWeights[variantWeightKey(productId, colorParam, sizeParam)] ?? productWeights[productId] ?? 800; return w >= 1000 ? `${(w/1000).toFixed(1)} kg` : `${w} g`; })()} / item
                  </p>
                  <div className="flex items-center justify-between mt-3">
                    <div className="inline-flex items-center rounded-full" style={{ border: "1px solid rgba(0,0,0,.25)" }}>
                      <button type="button" onClick={() => setQty((q) => Math.max(1, q - 1))} className="w-9 h-9 flex items-center justify-center text-lg font-ui" style={{ color: "var(--espresso)" }} aria-label="Kurangi">−</button>
                      <span className="w-7 text-center text-[15px] font-ui font-medium tabular-nums">{qty}</span>
                      <button type="button" onClick={() => setQty((q) => q + 1)} className="w-9 h-9 flex items-center justify-center text-lg font-ui" style={{ color: "var(--espresso)" }} aria-label="Tambah">+</button>
                    </div>
                    <span className="text-base sm:text-[17px] font-ui font-semibold" style={{ color: "var(--espresso)" }}>Rp {subtotal.toLocaleString("id-ID")}</span>
                  </div>
                </div>
              </div>
            )}

            {/* Extra Cover & Hanger sebagai baris pesanan biasa (sama seperti produk), muncul setelah ditambahkan. */}
            {coverDipakai && (
              <div className="flex gap-4 mt-6">
                <div className="relative w-24 h-28 sm:w-[104px] sm:h-[128px] rounded-xl flex-shrink-0 overflow-hidden" style={{ background: "#e5e5e5" }}>
                  <PublicPhoto
                    src={cloudinaryUrl(coverCatalog?.image || "", { width: 200 })}
                    alt="Extra Cover & Hanger"
                    sizes="104px"
                    fallbackLabel="Cover & Hanger"
                  />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-base sm:text-[17px] font-ui font-semibold leading-snug" style={{ color: "var(--espresso)" }}>Extra Cover & Hanger</p>
                  <p className="text-[13px] sm:text-sm font-ui mt-1.5 leading-snug" style={{ color: "var(--text-muted)" }}>{coverPilih} · ×{coverJumlah}</p>
                  <p className="text-xs font-ui mt-1" style={{ color: "var(--text-muted)" }}>
                    Berat: {variantWeights[variantWeightKey(OPEN_ORDER_ADDON_TARGET_ID, coverPilih, OPEN_ORDER_ADDON_VARIANT.size)] ?? productWeights[OPEN_ORDER_ADDON_TARGET_ID] ?? 100} g / set
                  </p>
                  <p className="text-base sm:text-[17px] font-ui font-semibold mt-2" style={{ color: "var(--espresso)" }}>Rp {coverHarga.toLocaleString("id-ID")}</p>
                </div>
              </div>
            )}

            {/* Kartu Extra Cover & Hanger: pilih jenis + jumlah → "Tambahkan" → kartu jadi baca-saja
                dengan "Edit" dan "Hapus". Bawaan tidak ditambahkan; "belum termasuk" ditegaskan. */}
            {coverAda && (!extraCover || coverEditing) && (
              <div className="mt-6 rounded-3xl bg-white p-4 sm:p-5" style={{ border: "1px solid rgba(0,0,0,.1)", boxShadow: "0 8px 30px -18px rgba(0,0,0,.25)" }}>
                <div className="flex gap-3.5">
                  <div className="relative w-16 h-16 sm:w-[72px] sm:h-[72px] rounded-2xl overflow-hidden shrink-0" style={{ background: "#efede8" }}>
                    <PublicPhoto
                      src={cloudinaryUrl(coverCatalog?.image || "", { width: 160 })}
                      alt="Extra Cover & Hanger"
                      sizes="72px"
                      fallbackLabel="Cover & Hanger"
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] font-ui font-semibold" style={{ color: "var(--text-muted)" }}>Lengkapi pesananmu</p>
                    <p className="mt-0.5 text-[16px] font-ui font-semibold leading-snug" style={{ color: "#000" }}>Extra Cover & Hanger</p>
                    <p className="mt-0.5 text-[13px] font-ui font-semibold tabular-nums" style={{ color: "#000" }}>
                      +Rp {coverHargaSatuan.toLocaleString("id-ID")}<span className="font-normal text-xs" style={{ color: "var(--text-muted)" }}> / set</span>
                    </p>
                  </div>
                </div>
                <p className="mt-3 text-[13px] font-ui leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                  {coverEditing ? "Ubah jenis atau jumlah set, lalu simpan." : "Cover pelindung dan hanger SAMAQU supaya pakaian tetap rapi. Belum termasuk di pesananmu."}
                </p>

                <div className="mt-4 grid grid-cols-2 gap-2.5" role="radiogroup" aria-label="Jenis cover">
                  {ADDON_COVER_OPTIONS.map((o) => {
                    const aktif = o.color === draftPilih;
                    const ada = coverTersedia(o.color);
                    const sedikit = ada && (coverCatalog?.stock[o.color] ?? 0) <= 5;
                    return (
                      <button
                        key={o.color}
                        type="button"
                        role="radio"
                        aria-checked={aktif}
                        disabled={!ada}
                        onClick={() => setCoverDraftKind(o.color)}
                        className="relative flex flex-col items-start justify-start rounded-2xl px-3.5 py-3 text-left transition disabled:opacity-40 active:scale-[.98]"
                        style={{ background: aktif ? "#f7f5f0" : "white", color: "#000", border: `${aktif ? 2 : 1}px solid ${aktif ? "#000" : "rgba(0,0,0,.15)"}`, padding: aktif ? "calc(0.75rem - 1px) calc(0.875rem - 1px)" : undefined }}
                      >
                        {aktif && (
                          <span className="absolute top-2.5 right-2.5 w-5 h-5 rounded-full flex items-center justify-center" style={{ background: "#000", color: "#fff" }}><Check size={12} strokeWidth={3} /></span>
                        )}
                        <span className="block pr-6 text-[13px] font-ui font-semibold leading-snug">{o.label}</span>
                        <span className="mt-1 block text-[11px] font-ui" style={{ color: ada ? (sedikit ? "#b45309" : "var(--text-muted)") : "#b91c1c" }}>{ada ? (sedikit ? "Stok terbatas" : "Tersedia") : "Habis"}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="mt-4 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-[13px] font-ui font-semibold" style={{ color: "#000" }}>Jumlah set</p>
                    <p className="text-[11px] font-ui" style={{ color: "var(--text-muted)" }}>Maksimal {draftMaks} set per pesanan</p>
                  </div>
                  <div className="flex items-center rounded-full shrink-0" style={{ background: "#f3f1ec", padding: 2 }} title={`Maksimal ${draftMaks} set`}>
                    <button type="button" aria-label="Kurangi jumlah set" disabled={draftJumlah <= 1} onClick={() => setCoverDraftQty(Math.max(1, draftJumlah - 1))} className="w-10 h-10 rounded-full flex items-center justify-center text-lg font-ui transition hover:bg-white disabled:opacity-30" style={{ color: "#000" }}>−</button>
                    <span className="w-7 text-center text-[15px] font-ui font-semibold tabular-nums" style={{ color: "#000" }} aria-live="polite">{draftJumlah}</span>
                    <button type="button" aria-label="Tambah jumlah set" disabled={draftJumlah >= draftMaks} onClick={() => setCoverDraftQty(Math.min(draftMaks, draftJumlah + 1))} className="w-10 h-10 rounded-full flex items-center justify-center text-lg font-ui transition hover:bg-white disabled:opacity-30" style={{ color: "#000" }}>+</button>
                  </div>
                </div>
                <div className="mt-3">
                  <button
                    type="button"
                    onClick={tambahCover}
                    className="w-full h-12 rounded-full px-5 text-[14px] font-ui font-semibold transition-all active:scale-[.98] flex items-center justify-between"
                    style={{ background: "#000", color: "#fff" }}
                  >
                    <span>{coverEditing ? "Simpan" : "Tambahkan"}</span>
                    <span className="tabular-nums">Rp {(coverHargaSatuan * draftJumlah).toLocaleString("id-ID")}</span>
                  </button>
                </div>
                {coverEditing && (
                  <button
                    type="button"
                    onClick={() => setCoverEditing(false)}
                    className="mt-3 w-full rounded-full py-3 text-sm font-ui font-semibold transition-all active:scale-[.99]"
                    style={{ background: "white", color: "#000", border: "1px solid rgba(0,0,0,.2)" }}
                  >
                    Batal
                  </button>
                )}
              </div>
            )}

            {coverAda && extraCover && !coverEditing && (
              <div className="mt-6 rounded-2xl p-4" style={{ background: "rgba(0,0,0,.04)", border: "1.5px solid var(--espresso)" }}>
                <div className="flex items-center gap-2">
                  <span className="w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0" style={{ background: "var(--espresso)", color: "white" }}><Check size={12} strokeWidth={3} /></span>
                  <span className="text-xs font-ui font-semibold" style={{ color: "var(--espresso)" }}>Ditambahkan ke pesananmu</span>
                </div>
                <p className="mt-2 text-base font-ui font-semibold" style={{ color: "var(--espresso)" }}>Extra Cover & Hanger</p>
                <div className="mt-2 space-y-1 text-sm font-ui" style={{ color: "var(--text-secondary)" }}>
                  <div className="flex justify-between gap-3"><span>Jenis</span><span className="text-right" style={{ color: "var(--espresso)" }}>{coverPilih}</span></div>
                  <div className="flex justify-between gap-3"><span>Jumlah</span><span style={{ color: "var(--espresso)" }}>{coverJumlah} set</span></div>
                  <div className="flex justify-between gap-3"><span>Harga</span><span className="font-semibold tabular-nums" style={{ color: "var(--espresso)" }}>Rp {coverHarga.toLocaleString("id-ID")}</span></div>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <button type="button" onClick={editCover} className="rounded-xl py-3 text-sm font-ui font-semibold transition-all active:scale-[.99]" style={{ background: "white", color: "var(--espresso)", border: "1.5px solid rgba(0,0,0,.25)" }}>Edit</button>
                  <button type="button" onClick={hapusCover} className="rounded-xl py-3 text-sm font-ui font-semibold transition-all active:scale-[.99]" style={{ background: "white", color: "#b3261e", border: "1.5px solid rgba(179,38,30,.35)" }}>Hapus</button>
                </div>
              </div>
            )}

            {/* Promo */}
            {promoApplied ? (
              <div className="flex items-center justify-between mt-6 rounded-xl px-4 py-3" style={{ background: "rgba(75,122,78,.06)", border: "1px solid rgba(75,122,78,.15)" }}>
                <div className="flex items-center gap-2.5">
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="#4b7a4e" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75 11.25 15 15 9.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" /></svg>
                  <span className="text-sm font-ui font-medium" style={{ color: "var(--espresso)" }}>{voucherCode}</span>
                </div>
                <button type="button" onClick={() => { removeVoucher(); setPromoCode(""); }} className="text-xs font-ui font-medium" style={{ color: "#8b6f42" }}>Ganti</button>
              </div>
            ) : (
              <div className="mt-6">
                <button type="button" onClick={() => setPromoOpen((v) => !v)} aria-expanded={promoOpen || !!promoError}
                  className="w-full flex items-center justify-between rounded-xl px-4 py-3 text-sm font-ui font-medium"
                  style={{ background: "white", border: "1px solid rgba(0,0,0,.14)", color: "var(--espresso)" }}>
                  <span className="flex items-center gap-2"><Tag size={15} aria-hidden />Punya kode promo?</span>
                  <ChevronDown size={16} aria-hidden className={`transition-transform duration-200 ${promoOpen || promoError ? "rotate-180" : ""}`} style={{ color: "var(--text-muted)" }} />
                </button>
                {(promoOpen || promoError) && (
                  <>
                    <div className="flex gap-2 mt-2.5 min-w-0">
                      <input type="text" value={promoCode} onChange={(e) => { setPromoCode(e.target.value); setPromoError(""); }} autoFocus className="checkout-input flex-1 min-w-0 w-full rounded-xl px-3.5 sm:px-4 py-3 text-base sm:text-sm font-ui" style={{ background: "white", border: "1px solid rgba(0,0,0,.14)", color: "var(--espresso)", outline: "none" }} placeholder="Masukkan kode" aria-label="Kode promo" />
                      <button type="button" onClick={applyPromo} className="shrink-0 whitespace-nowrap rounded-xl px-4 sm:px-5 py-3 text-sm font-ui font-semibold" style={{ background: "#000", color: "#fff" }}>Terapkan</button>
                    </div>
                    {promoError && <p className="text-[11px] mt-1.5 font-ui" style={{ color: "#e74c3c" }}>{promoError}</p>}
                  </>
                )}
              </div>
            )}

            {/* Totals */}
            <div className="mt-6 pt-5 space-y-3 text-[15px] font-ui" style={{ borderTop: "1px solid rgba(0,0,0,.15)" }}>
              <div className="flex justify-between" style={{ color: "var(--text-secondary)" }}>
                <span>Subtotal produk</span><span className="tabular-nums">Rp {subtotal.toLocaleString("id-ID")}</span>
              </div>
              {coverDipakai && (
                <div className="flex justify-between font-medium" style={{ color: "var(--espresso)" }}>
                  <span>Extra Cover & Hanger{coverJumlah > 1 ? ` × ${coverJumlah}` : ""}</span><span className="tabular-nums">Rp {coverHarga.toLocaleString("id-ID")}</span>
                </div>
              )}
              <div className="flex justify-between" style={{ color: "var(--text-secondary)" }}>
                <span>Pengiriman</span>
                {selectedShipping?.promoLabel ? (
                  <span className="flex items-center gap-2">
                    <span className="line-through opacity-55 text-xs">Rp {selectedShipping.cost.toLocaleString("id-ID")}</span>
                    <span className="font-bold" style={{ color: PROMO_RED }}>
                      {shippingCost <= 0 ? "Gratis" : `Rp ${shippingCost.toLocaleString("id-ID")}`}
                    </span>
                  </span>
                ) : (
                  <span className="tabular-nums">{selectedShipping ? `Rp ${shippingCost.toLocaleString("id-ID")}` : "—"}</span>
                )}
              </div>
              {selectedShipping?.promoLabel && (
                <div className="flex items-center justify-between gap-3">
                  <OngkirPromoBadge label={selectedShipping.promoLabel} />
                  {!selectedShipping.promoLabel.includes("Rp") && (
                    <span className="text-xs" style={{ color: "var(--text-muted)" }}>{ongkirHematText(selectedShipping.discount ?? 0)}</span>
                  )}
                </div>
              )}
              {promoApplied && (
                <div className="flex justify-between" style={{ color: "var(--gold)" }}>
                  <span>Diskon</span><span className="tabular-nums">− Rp {discount.toLocaleString("id-ID")}</span>
                </div>
              )}
              <div className="flex justify-between text-[13px]" style={{ color: "var(--text-muted)" }}>
                <span>Total berat</span>
                <span>{berat.toLocaleString("id-ID")} g ({(berat / 1000).toLocaleString("id-ID", { maximumFractionDigits: 3 })} kg)</span>
              </div>
              <div className="flex justify-between items-baseline pt-4 mt-1" style={{ borderTop: "1px solid rgba(0,0,0,.15)" }}>
                <span className="text-base sm:text-lg font-ui font-semibold" style={{ color: "var(--espresso)" }}>Total</span>
                <span className="text-xl sm:text-[34px] leading-none font-ui font-semibold sm:font-bold tabular-nums" style={{ color: "var(--espresso)" }}>Rp {total.toLocaleString("id-ID")}</span>
              </div>
            </div>

            {/* Submit (desktop) */}
            <button type="submit" form="checkout-form" disabled={submitting} className="hidden lg:block w-full mt-5 sm:mt-6 rounded-2xl py-4 text-[15px] font-ui font-semibold tracking-wide transition-all shadow-lg active:scale-[.99] disabled:opacity-60" style={{ background: "var(--espresso)", color: "var(--cream)" }}>
              {submitting ? "Memproses…" : "Buat Pesanan"}
            </button>

            <div className="flex items-center justify-center gap-2 mt-3 sm:mt-4 text-[11px] sm:text-xs font-ui" style={{ color: "var(--text-muted)" }}>
              <Lock size={13} strokeWidth={1.6} />
              <span>Transaksi Anda dienkripsi & aman</span>
            </div>
          </div>

          <p className="text-center text-[11px] sm:text-xs font-ui mt-4 sm:mt-5" style={{ color: "var(--text-muted)" }}>
            Butuh bantuan ukuran? <a href={getWhatsAppLink("Halo Admin SAMAQU, saya butuh bantuan ukuran.")} className="underline" style={{ color: "var(--gold)" }}>Konsultasi gratis</a> dengan tim kami.
          </p>
        </aside>
      </main>

      {/* Spacer (mobile/tablet): supaya konten paling bawah tidak tertutup bar "Buat Pesanan"
          yang sticky. Tingginya persis setinggi bar (--checkout-bar-h) → tanpa ruang kosong berlebih. */}
      <div className="lg:hidden" style={{ height: "var(--checkout-bar-h)" }} />

      {/* HP: bar penuh selebar layar */}
      <div className="md:hidden fixed bottom-[var(--mobile-nav-h)] inset-x-0 z-40">
        <CheckoutBar label={selectedShipping ? "Total bayar" : "Belum termasuk ongkir"} total={total} type="submit" form="checkout-form" disabled={submitting}>
          {submitting ? "Memproses…" : "Buat Pesanan"}
        </CheckoutBar>
      </div>
      {/* Tablet: bar submit */}
      <div className="max-md:hidden lg:hidden fixed bottom-[var(--mobile-nav-h)] inset-x-0 z-40 px-4 pt-3" style={{ background: "linear-gradient(to top, var(--cream) 70%, transparent)", paddingBottom: "calc(1rem + env(safe-area-inset-bottom))" }}>
        <button type="submit" form="checkout-form" disabled={submitting} className="w-full rounded-2xl py-4 text-[15px] font-ui font-semibold tracking-wide transition-all shadow-lg active:scale-[.99] disabled:opacity-60" style={{ background: "var(--espresso)", color: "var(--cream)" }}>
          {submitting ? "Memproses…" : "Buat Pesanan"}
        </button>
      </div>

      {/* Footer (desktop only) */}
      <footer className="hidden lg:block mt-8" style={{ borderTop: "1px solid rgba(0,0,0,.08)" }}>
        <div className="max-w-6xl mx-auto px-5 sm:px-8 py-6 sm:py-8 text-center text-[11px] sm:text-xs font-ui" style={{ color: "var(--text-muted)" }}>
          © 2024 SAMAQU · Busana yang Layak Menemani Setiap Momen
        </div>
      </footer>
    </section>
  );
}

export default function CheckoutPage() {
  return (
    <Suspense fallback={<section className="min-h-screen flex items-center justify-center" style={{ background: "var(--cream)" }}><div className="w-6 h-6 border-2 rounded-full animate-spin" style={{ borderColor: "rgba(0,0,0,.3)", borderTopColor: "var(--gold)" }} /></section>}>
      <CheckoutContent />
    </Suspense>
  );
}
