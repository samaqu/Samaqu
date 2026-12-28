import { supabase } from "./supabase";
import type { DbProduct } from "./db";

/**
 * Katalog dan pengaturan toko untuk browser, lewat `/api/toko/*` yang di-cache Vercel, supaya tiap pengunjung tidak
 * menarik data yang sama langsung dari Supabase (egress). Cache dibuang saat datanya berubah: trigger database
 * (migrasi 20261228_segarkan_toko.sql) dan `/api/revalidate`.
 *
 * STOK SENGAJA TIDAK DI SINI: stok selalu dibaca langsung (`product_variant_stock`) dan diperiksa lagi di server.
 */
export type KatalogImage = { product_id: string; url: string; color: string | null; is_video: boolean | null; display_order: number | null };
export type KatalogData = { products: DbProduct[]; images: KatalogImage[] };

/** Hanya kolom yang dipakai halaman toko (lihat `dbProductToProduct`). */
const PRODUCT_COLUMNS =
  "id, name, category, description, kain, series, colors, price, tag, badge_type, note, image, images, created_at, jenis_kain_id, catatan_harga, minimum_price, recommended_price, create_your_price_enabled, cyp_microcopy_override, open_order_enabled, promo_fch_enabled, is_published, open_order_price, open_order_minimum_price, open_order_recommended_price, open_order_cyp_enabled, open_order_cyp_microcopy, weight, jenis_kain(*)";

/** Pengaturan yang dibaca `useStoreSettings()`, Meta Pixel, dan `readPromoFchSettings()`. */
const SETTING_COLUMNS =
  "store_name, tagline, email, whatsapp, origin_district_id, enabled_couriers, instagram_url, cyp_microcopy, open_order_period, open_order_active, open_order_start_date, open_order_end_date, open_order_start_time, open_order_end_time, open_order_addon_weight, meta_pixel_id, meta_pixel_enabled, meta_test_event_code, promo_fch_active, promo_fch_title, promo_fch_eyebrow, promo_fch_description, promo_fch_quota_total, promo_fch_quota_left, promo_fch_quota_note, promo_fch_start_date, promo_fch_end_date, thobe_texts";

/** Langsung dari database. Galat dilempar, supaya hasil kosong tidak pernah ikut tersimpan di cache. */
export async function bacaKatalog(): Promise<KatalogData> {
  const [products, images] = await Promise.all([
    supabase.from("products").select(PRODUCT_COLUMNS).eq("is_published", true).order("created_at", { ascending: true }),
    supabase
      .from("product_images")
      .select("product_id, url, color, is_video, display_order, products!inner(is_published)")
      .eq("products.is_published", true)
      .order("display_order"),
  ]);
  if (products.error) throw new Error(products.error.message);
  if (images.error) throw new Error(images.error.message);
  return {
    products: products.data as unknown as DbProduct[],
    images: images.data.map(({ product_id, url, color, is_video, display_order }) => ({ product_id, url, color, is_video, display_order })),
  };
}

type TokoSetting = Record<string, unknown> & { meta_pixel_id?: string | null; meta_pixel_enabled?: boolean | null; meta_test_event_code?: string | null };

export async function bacaSetting(): Promise<TokoSetting | null> {
  const { data, error } = await supabase.from("store_settings").select(SETTING_COLUMNS).eq("id", 1).maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

/** Hasil dipakai bersama selama satu menit, supaya satu halaman tidak meminta data yang sama berkali-kali. */
function lewatCache<T>(url: string, langsung: () => Promise<T>) {
  let memo: { at: number; hasil: Promise<T> } | null = null;
  return (): Promise<T> => {
    if (typeof window === "undefined") return langsung();
    if (memo && Date.now() - memo.at < 60_000) return memo.hasil;
    const hasil = fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<T>;
      })
      .catch(langsung); // cache bermasalah: toko tetap jalan, langsung ke database
    memo = { at: Date.now(), hasil };
    hasil.catch(() => { memo = null; });
    return hasil;
  };
}

export const ambilKatalog = lewatCache("/api/toko/katalog", bacaKatalog);
export const ambilSetting = lewatCache("/api/toko/setting", bacaSetting);
