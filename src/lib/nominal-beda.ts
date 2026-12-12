import type { getSupabaseAdmin } from "@/lib/supabase-admin";

/**
 * Eskalasi bot "nominal bukti transfer beda dengan total pesanan" (lebih bayar di atas batas, atau kurang bayar).
 *
 * Bot sengaja TIDAK mencatat closing untuk kasus ini, jadi tidak ada draft di Perlu Review dan kasusnya hanya
 * ada di `wa_escalations`. Supaya tidak nyangkut diam-diam, yang masih `open`/`claimed` ikut tampil di menu
 * Perlu Review dan badge-nya. Alasan baku dari bot: `ALASAN_NOMINAL_BEDA` di Academy (`wa-agent/nominal-guard.ts`);
 * kolom `reason` teks bebas, jadi dicocokkan dengan beberapa kata kunci.
 */

const OPEN_STATUSES = ["open", "claimed"];
const REASON_FILTER = "reason.ilike.%nominal%,reason.ilike.%lebih bayar%,reason.ilike.%kurang bayar%";
const LIST_LIMIT = 20;

export type NominalBedaCase = {
  id: string;
  sender: string | null;
  sender_name: string | null;
  summary: string | null;
  reason: string | null;
  status: string;
  created_at: string;
};

type Admin = ReturnType<typeof getSupabaseAdmin>;

/** Kasus nominal beda yang belum selesai, terbaru dulu. Gagal membaca = daftar kosong (tidak mengganggu halaman). */
export async function loadNominalBedaCases(admin: Admin): Promise<NominalBedaCase[]> {
  const { data, error } = await admin
    .from("wa_escalations")
    .select("id, sender, sender_name, summary, reason, status, created_at")
    .in("status", OPEN_STATUSES)
    .or(REASON_FILTER)
    .order("created_at", { ascending: false })
    .limit(LIST_LIMIT);
  return error ? [] : ((data || []) as NominalBedaCase[]);
}

/** Jumlah kasus nominal beda yang belum selesai (untuk badge menu). Gagal membaca = 0. */
export async function countNominalBeda(admin: Admin): Promise<number> {
  const { count, error } = await admin
    .from("wa_escalations")
    .select("id", { count: "exact", head: true })
    .in("status", OPEN_STATUSES)
    .or(REASON_FILTER);
  return error ? 0 : count || 0;
}
