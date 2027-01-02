import { supabase } from "@/lib/supabase";

/** Hanya kolom yang nilainya berubah, supaya simpan tidak menimpa perubahan admin lain di kolom lain. */
export function kolomBerubah(baru: Record<string, unknown>, lama: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(baru).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(lama[k])));
}

/** Tulis kolom ke `store_settings`. Mengembalikan pesan gagal, atau null kalau tersimpan. */
export async function simpanPengaturanToko(kolom: Record<string, unknown>): Promise<string | null> {
  if (Object.keys(kolom).length === 0) return null;
  const { data, error } = await supabase.from("store_settings").update(kolom).eq("id", 1).select("id");
  if (error) return error.message;
  // Ditolak aturan akses database = 0 baris tanpa error.
  return data?.length ? null : "akun ini tidak punya izin mengubah promo.";
}
