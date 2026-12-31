import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Semua kolom `products` yang boleh dibaca browser. `hpp` (harga modal) sengaja tidak ada: izin bacanya
 * dicabut untuk anon/authenticated, jadi `select("*")` dari klien publik ditolak database.
 * Kolom baru: tambahkan di sini dan beri `grant select (kolom)` di database.
 */
export const PUBLIC_PRODUCT_COLUMNS =
  "id, name, category, kain, series, colors, price, tag, note, image, images, created_at, description, weight, minimum_price, create_your_price_enabled, recommended_price, jenis_kain_id, catatan_harga, cyp_microcopy_override, badge_type, sku, initial_stock, product_type, status_stok, open_order_enabled, is_published, open_order_price, open_order_minimum_price, open_order_recommended_price, open_order_cyp_enabled, open_order_cyp_microcopy, reseller_discount_percent, reseller_enabled, reseller_min_sell_price, promo_fch_enabled";

/** Upsert produk dari browser. HPP ditulis terpisah: `on conflict do update` butuh izin BACA tiap kolom yang diisi. */
export async function upsertProduct(client: SupabaseClient, row: Record<string, unknown>) {
  const { hpp, ...rest } = row;
  const saved = await client.from("products").upsert(rest, { onConflict: "id" });
  if (saved.error || hpp === undefined) return saved;
  return client.from("products").update({ hpp }).eq("id", row.id);
}
