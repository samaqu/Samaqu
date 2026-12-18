/**
 * Ringkasan coaching pemakaian draf pesan follow-up per admin (MURNI, tanpa akses database: dipakai server dan diuji).
 *
 * Satuan hitung = pasangan (admin, lead): beberapa kali "Buat ulang draf" untuk lead yang sama dihitung SATU,
 * memakai draf terakhir. "Dikirim" berarti admin menekan Chat WA dengan draf itu, BUKAN bukti pesan terkirim.
 */

export const NOTE_DRAF_APA_ADANYA = "Dengan draf (apa adanya)";
export const NOTE_DRAF_DIEDIT = "Dengan draf (diedit)";

const rapikan = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** Bandingkan teks yang dikirim dengan draf asli; spasi dan huruf besar/kecil diabaikan. */
export function bandingkanDraf(final: string, asli: string): "apa_adanya" | "diedit" {
  return rapikan(final) === rapikan(asli) ? "apa_adanya" : "diedit";
}

export type DraftAct = { lead_id: string; actor: string; action: string; note: string | null; outcome: string | null; created_at: string };
export type CoachingRow = {
  actor: string;
  name: string;
  draf: number;
  apaAdanya: number;
  diedit: number;
  disalin: number;
  tidakDipakai: number;
  membalas: number;
  closing: number;
};

const MEMBALAS = new Set(["replied", "interested", "buy"]);

export function buildCoaching(
  drafts: DraftAct[],
  acts: DraftAct[],
  leadStatus: Map<string, string | null>,
  nameOf: (actor: string) => string,
): CoachingRow[] {
  // Draf terakhir tiap pasangan (admin, lead).
  const latest = new Map<string, DraftAct>();
  for (const d of drafts) {
    const key = `${d.actor}|${d.lead_id}`;
    const cur = latest.get(key);
    if (!cur || d.created_at > cur.created_at) latest.set(key, d);
  }

  const rows = new Map<string, CoachingRow>();
  for (const d of latest.values()) {
    const row =
      rows.get(d.actor) ||
      { actor: d.actor, name: nameOf(d.actor), draf: 0, apaAdanya: 0, diedit: 0, disalin: 0, tidakDipakai: 0, membalas: 0, closing: 0 };
    rows.set(d.actor, row);
    row.draf += 1;

    const sesudah = acts.filter((a) => a.lead_id === d.lead_id && a.created_at > d.created_at);
    const kirim = sesudah
      .filter((a) => a.action === "open_wa" && a.actor === d.actor && (a.note === NOTE_DRAF_APA_ADANYA || a.note === NOTE_DRAF_DIEDIT))
      .sort((x, y) => (x.created_at < y.created_at ? 1 : -1))[0];
    // Draf yang disimpan admin dan BEDA dari draf AI = diedit, walau pesannya dikirim dari tempat lain (WA langsung).
    const disimpanBeda = sesudah.some(
      (a) => a.action === "draft_saved" && a.actor === d.actor && (a.note || "").trim() && bandingkanDraf(a.note || "", d.note || "") === "diedit",
    );
    if (kirim) {
      if (kirim.note === NOTE_DRAF_APA_ADANYA) row.apaAdanya += 1;
      else row.diedit += 1;
    } else if (disimpanBeda) {
      row.diedit += 1;
    } else if (sesudah.some((a) => a.action === "draft_copy" && a.actor === d.actor)) {
      row.disalin += 1;
    } else {
      row.tidakDipakai += 1;
    }

    const hasil = sesudah.filter((a) => (a.action === "result" || a.action === "auto_result") && a.outcome);
    if (hasil.some((a) => MEMBALAS.has(String(a.outcome)))) row.membalas += 1;
    if (hasil.some((a) => a.outcome === "buy") || leadStatus.get(d.lead_id) === "closing") row.closing += 1;
  }
  return [...rows.values()].sort((a, b) => b.draf - a.draf);
}
