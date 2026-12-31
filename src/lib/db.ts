import { supabase } from "./supabase";
import type { Product, JenisKain } from "./katalog-data";
import { ambilKatalog, bacaKatalog, type KatalogData, type KatalogImage } from "./toko-cache";
import { pickRelatedProducts } from "./related-products";
import { PUBLIC_PRODUCT_COLUMNS } from "./product-columns";

export interface DbProduct {
  id: string;
  name: string;
  category: string;
  description: string | null;
  kain: string | null;
  series: string | null;
  colors: string[];
  price: number;
  tag: string | null;
  badge_type: string | null;
  note: string | null;
  image: string;
  images: string[];
  created_at: string;
  // Jenis Kain
  jenis_kain_id: string | null;
  catatan_harga: string | null;
  // Create Your Price
  minimum_price: number | null;
  recommended_price: number | null;
  create_your_price_enabled: boolean;
  cyp_microcopy_override: string | null;
  // Open Order
  open_order_enabled?: boolean | null;
  /** Sakelar katalog promo "Free Cover Hanger" — terpisah dari `open_order_enabled`. */
  promo_fch_enabled?: boolean | null;
  // Tampil di website (katalog). Kolom `products.is_published`.
  is_published?: boolean | null;
  // Harga khusus Open Order (kampanye) — null = pakai harga katalog biasa.
  open_order_price?: number | null;
  open_order_minimum_price?: number | null;
  open_order_recommended_price?: number | null;
  open_order_cyp_enabled?: boolean | null;
  open_order_cyp_microcopy?: string | null;
  // Weight
  weight: number | null;
  // Joined relation (optional, only when fetched with join)
  jenis_kain?: JenisKain | null;
}

export interface DbTestimonial {
  id: string;
  customer_name: string;
  type: string;
  category: string;
  rating: number;
  verified: boolean;
  content: string;
  image_url: string | null;
  video_url: string | null;
  caption: string | null;
  product_id: string | null;
  series_name: string | null;
  created_at: string;
}

function dbProductToProduct(db: DbProduct): Product {
  const images = Array.isArray(db.images) ? db.images : [];
  // Koko: jenis kain hanya untuk internal (Laporan Stok, produksi). Jangan sampai ikut ke sisi
  // customer (kartu katalog, filter, keranjang, pesan WA). Kolom di database tetap terisi.
  const sembunyikanKain = String(db.category || "").trim().toLowerCase() === "koko";
  return {
    id: db.id,
    name: db.name,
    category: db.category as Product["category"],
    description: db.description || undefined,
    kain: sembunyikanKain ? undefined : db.kain || undefined,
    series: db.series || undefined,
    colors: Array.isArray(db.colors) ? db.colors : [],
    price: db.price,
    minimum_price: db.minimum_price,
    recommended_price: db.recommended_price,
    create_your_price_enabled: db.create_your_price_enabled ?? false,
    cyp_microcopy_override: db.cyp_microcopy_override || null,
    // Baris lama sebelum kolomnya ada → dianggap ikut Open Order (default kolomnya true).
    open_order_enabled: db.open_order_enabled !== false,
    // Kolom belum dibuat (migrasi belum jalan) → dianggap ikut promo.
    promo_fch_enabled: db.promo_fch_enabled !== false,
    // Harga khusus Open Order — diteruskan apa adanya (null = pakai harga katalog).
    open_order_price: db.open_order_price ?? null,
    open_order_minimum_price: db.open_order_minimum_price ?? null,
    open_order_recommended_price: db.open_order_recommended_price ?? null,
    open_order_cyp_enabled: db.open_order_cyp_enabled ?? null,
    open_order_cyp_microcopy: db.open_order_cyp_microcopy ?? null,
    tag: (db.tag as Product["tag"]) || undefined,
    badge_type: db.badge_type || null,
    note: db.note || undefined,
    image: db.image || "",
    images,
    media: images.map((src) => ({
      src,
      type: src.match(/\.(mp4|webm|ogg)$/i) ? "video" as const : "image" as const,
    })),
    jenis_kain_id: sembunyikanKain ? null : db.jenis_kain_id || null,
    jenis_kain: sembunyikanKain ? null : db.jenis_kain || null,
    catatan_harga: db.catatan_harga || null,
    weight: db.weight || undefined,
  };
}

export async function getProducts(category?: string): Promise<Product[]> {
  try {
    let query = supabase
      .from("products")
      .select(`${PUBLIC_PRODUCT_COLUMNS}, jenis_kain(*)`)
      .order("created_at", { ascending: true });

    if (category && category !== "Semua") {
      query = query.eq("category", category);
    }

    const { data, error } = await query;

    if (error) {
      console.error("[getProducts] Supabase error:", error.message, error);
      return [];
    }

    if (!data) {
      console.warn("[getProducts] No data returned");
      return [];
    }

    console.log(`[getProducts] Fetched ${data.length} products`);
    return (data as unknown as DbProduct[]).map(dbProductToProduct);
  } catch (err) {
    console.error("[getProducts] Unexpected error:", err);
    return [];
  }
}

export async function getProductById(id: string): Promise<Product | null> {
  const { data, error } = await supabase
    .from("products")
    .select(`${PUBLIC_PRODUCT_COLUMNS}, jenis_kain(*)`)
    .eq("id", id)
    .single();

  if (error || !data) {
    return null;
  }

  // Fetch media from product_images table (includes video detection via is_video flag)
  const { data: images } = await supabase
    .from("product_images")
    .select("url, is_video, color, display_order")
    .eq("product_id", id)
    .order("display_order");

  const product = dbProductToProduct(data as unknown as DbProduct);

  // If product_images has data, use it for media (more accurate video detection)
  if (images && images.length > 0) {
    product.media = images.map((img: { url: string; is_video: boolean }) => ({
      src: img.url,
      type: (img.is_video ? "video" : "image") as "video" | "image",
    }));
    product.images = images.map((img: { url: string }) => img.url);
  }

  return product;
}

/**
 * Katalog publik — HANYA produk yang penanda "tampil di website" aktif
 * (`products.is_published`). Dipakai daftar katalog & Open Order.
 *
 * Sengaja fungsi terpisah dari `getProducts()`: `getProducts()` tetap tanpa filter
 * karena dipakai riwayat pesanan (akun/pesanan) yang tidak boleh rusak kalau produk
 * disembunyikan di kemudian hari.
 */
export async function getCatalogProducts({ langsung = false }: { langsung?: boolean } = {}): Promise<Product[]> {
  try {
    // Media asli dari `product_images` (punya flag `is_video`) supaya video ikut tampil di galeri Open Order.
    const data = await (langsung ? bacaKatalog() : ambilKatalog());
    const media = mediaPerProduk(data);
    return data.products.map((row) => {
      const product = dbProductToProduct(row);
      return { ...product, media: media.get(product.id) ?? product.media };
    });
  } catch (err) {
    console.error("[getCatalogProducts] Gagal memuat katalog:", err);
    return [];
  }
}

function mediaPerProduk(data: KatalogData) {
  const map = new Map<string, { src: string; type: "image" | "video" }[]>();
  for (const row of data.images) {
    if (!row.url) continue;
    const list = map.get(row.product_id) ?? [];
    list.push({ src: row.url, type: row.is_video ? "video" : "image" });
    map.set(row.product_id, list);
  }
  return map;
}

/** Foto/video galeri satu produk katalog, urut tampil. */
export async function getCatalogImages(productId: string): Promise<KatalogImage[]> {
  try {
    return (await ambilKatalog()).images.filter((row) => row.product_id === productId);
  } catch (err) {
    console.error("[getCatalogImages] Gagal memuat foto:", err);
    return [];
  }
}

/**
 * Detail produk katalog — null kalau produk belum "tampil" (dipakai untuk 404).
 * Terpisah dari `getProductById()` yang tetap tanpa filter (dipakai checkout/keranjang).
 */
export async function getCatalogProductById(id: string): Promise<Product | null> {
  const product = (await getCatalogProducts()).find((p) => p.id === id);
  if (!product) return null;
  const images = await getCatalogImages(id);
  return images.length > 0 ? { ...product, images: images.map((img) => img.url) } : product;
}

/**
 * Rekomendasi "Produk lain dari kain ini" untuk halaman detail produk customer.
 * Hanya produk `is_published = true`; pemilihan warna/jenis kain dilakukan oleh
 * `pickRelatedProducts` (satu sumber aturan, dipakai semua halaman produk).
 *
 * Sengaja fungsi terpisah dari `getProducts()` / `getProductById()` yang tidak
 * boleh disentuh (dipakai riwayat pesanan & checkout).
 */
export async function getRelatedProducts(current: Product, limit = 4): Promise<Product[]> {
  if (!current) return [];
  // Foto kartu = foto utama produk terpilih (`product_images`, display_order menaik).
  return pickRelatedProducts(current, await getCatalogProducts(), limit).map((product) => {
    const media = product.media;
    if (!media?.length) return product;
    return { ...product, images: media.map((m) => m.src), image: media.find((m) => m.type === "image")?.src || media[0].src };
  });
}

export async function getTestimonials(category?: string, type?: string) {
  let query = supabase
    .from("testimonials")
    .select("*")
    .eq("status", "published")
    .order("created_at", { ascending: false });

  if (category && category !== "all") {
    query = query.eq("category", category);
  }

  if (type && type !== "all") {
    query = query.eq("type", type);
  }

  const { data, error } = await query;

  if (error) {
    console.error("Error fetching testimonials:", error);
    return [];
  }

  return data as DbTestimonial[];
}

export interface SeriesOption {
  id: string;
  name: string;
  series: string;
  price: number;
  minimum_price: number | null;
  create_your_price_enabled: boolean;
}

export async function getAvailableSeries(jenisKainId: string | null | undefined, color: string, category?: string, seriesName?: string, productName?: string): Promise<SeriesOption[]> {
  if (!jenisKainId && !seriesName) return [];

  // Hanya series yang tampil di website: URL series lain akan 404 kalau dipilih.
  const { products } = await ambilKatalog().catch(() => ({ products: [] as DbProduct[] }));
  const data = products.filter(
    (p) =>
      (jenisKainId ? p.jenis_kain_id === jenisKainId : p.series === seriesName) &&
      // Thobe: filter nama produk (warna) supaya series dari warna lain tidak muncul.
      (category === "Thobe" && productName ? p.name === productName : category === "Thobe" || (p.colors ?? []).includes(color)),
  );

  // Deduplicate: jika ada 2+ produk dengan series name yang sama, ambil yang pertama
  const seen = new Set<string>();
  return data
    .filter((p) => {
      if (!p.series || seen.has(p.series)) return false;
      seen.add(p.series);
      return true;
    })
    .map((p) => ({
      id: p.id,
      name: p.name,
      series: p.series!,
      price: p.price,
      minimum_price: p.minimum_price,
      create_your_price_enabled: p.create_your_price_enabled ?? false,
    }));
}

/**
 * Model "Lengan Pendek" untuk produk Koko.
 *
 * Lengan Pendek disimpan sebagai baris produk turunan: `is_published = false` (tidak jadi kartu
 * sendiri di katalog) dan varian-variannya menunjuk ke produk induk lewat `base_product_id`
 * (stok ikut Lengan Panjang). Baris turunan dicari lewat VIEW `product_variant_stock` yang sudah
 * dipakai halaman detail. Fungsi ini hanya membaca; null = produk ini tidak punya model pendek.
 */
export interface ModelOption {
  id: string;
  name: string;
  price: number;
  minimum_price: number | null;
  create_your_price_enabled: boolean;
}

export async function getLenganPendekModel(parentId: string): Promise<ModelOption | null> {
  if (!parentId) return null;
  try {
    const { data: links, error: linkError } = await supabase
      .from("product_variants")
      .select("product_id, is_sellable")
      .eq("base_product_id", parentId);
    if (linkError || !links || links.length === 0) return null;

    // Model yang dimatikan admin (semua variannya `is_sellable = false`) tidak ditawarkan.
    const derivedIds = [
      ...new Set(
        (links as { product_id: string; is_sellable: boolean | null }[])
          .filter((row) => row.is_sellable !== false)
          .map((row) => row.product_id)
          .filter((id) => id && id !== parentId),
      ),
    ];
    if (derivedIds.length === 0) return null;

    const { data: rows, error } = await supabase
      .from("products")
      .select("id, name, price, minimum_price, create_your_price_enabled")
      .in("id", derivedIds)
      .eq("category", "Koko")
      .eq("is_published", false)
      .order("created_at", { ascending: true })
      .limit(1);
    if (error || !rows || rows.length === 0) return null;

    const row = rows[0] as {
      id: string;
      name: string;
      price: number;
      minimum_price: number | null;
      create_your_price_enabled: boolean | null;
    };
    return {
      id: row.id,
      name: row.name,
      price: row.price,
      minimum_price: row.minimum_price,
      create_your_price_enabled: row.create_your_price_enabled ?? false,
    };
  } catch (err) {
    console.error("[getLenganPendekModel] Unexpected error:", err);
    return null;
  }
}
