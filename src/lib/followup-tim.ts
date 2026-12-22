import type { getSupabaseAdmin } from "@/lib/supabase-admin";

export type ProgresAdmin = { nama: string; selesai: number };

/**
 * Progres follow-up SEMUA admin hari ini (WIB), untuk Owner/Leader (penanggung jawab). Satu angka = jumlah lead berbeda yang
 * hasilnya dicatat admin itu hari ini. `jalur` memisahkan lead jalur Agent dari lead biasa, sama dengan bar di tiap halaman.
 * Admin aktif tanpa catatan tetap tampil dengan 0 supaya "belum mulai" juga terlihat. Gagal baca = daftar kosong.
 */
export async function progresTimHariIni(
  admin: ReturnType<typeof getSupabaseAdmin>,
  startIso: string,
  endIso: string,
  jalur: "agent" | "biasa",
): Promise<ProgresAdmin[]> {
  try {
    const [{ data: staff }, { data: acts }] = await Promise.all([
      admin.from("admins").select("email, display_name").eq("active", true).eq("is_bot", false),
      admin
        .from("lead_activities")
        .select("actor, lead_id, leads(pic)")
        .eq("action", "result")
        .gte("created_at", startIso)
        .lt("created_at", endIso)
        .limit(5000),
    ]);
    const perAdmin = new Map<string, Set<string>>();
    for (const row of (acts || []) as any[]) {
      const isAgent = row.leads?.pic === "Agent";
      if ((jalur === "agent") !== isAgent) continue;
      const key = String(row.actor || "").toLowerCase();
      if (!perAdmin.has(key)) perAdmin.set(key, new Set());
      perAdmin.get(key)!.add(row.lead_id);
    }
    return (staff || [])
      .map((s: any) => ({ nama: String(s.display_name || s.email).split(/\s+/)[0], selesai: perAdmin.get(String(s.email || "").toLowerCase())?.size || 0 }))
      .sort((a, b) => b.selesai - a.selesai || a.nama.localeCompare(b.nama));
  } catch {
    return [];
  }
}
