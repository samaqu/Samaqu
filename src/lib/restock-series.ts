import { getSupabaseAdmin } from "@/lib/supabase-admin";

/**
 * Series per `product_id` dari master produk, untuk menampilkan series di daftar tunggu restock.
 * Nilai: string = nama series, null = produk tanpa series (Koko, Kandora, ...). Id yang tidak ditemukan TIDAK ada di map
 * (pemanggil memperlakukannya sebagai "series belum tercatat", tidak menebak). Gagal baca = map kosong.
 */
export async function seriesByProductId(ids: string[]): Promise<Map<string, string | null>> {
  const unik = [...new Set(ids.map((id) => String(id ?? "").trim()).filter(Boolean))];
  const map = new Map<string, string | null>();
  if (!unik.length) return map;
  const { data, error } = await getSupabaseAdmin().from("products").select("id, series").in("id", unik);
  if (error) return map;
  for (const p of (data ?? []) as { id: string; series: string | null }[]) map.set(String(p.id), String(p.series ?? "").trim() || null);
  return map;
}
