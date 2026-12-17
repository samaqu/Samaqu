/** Nama dan HP penerima yang diedit admin di Perlu Review. Murni, diuji di scripts/test-draft-kontak.mts. */
export function normalisasiHp(raw: unknown): string | null {
  const digit = String(raw ?? "").replace(/\D/g, "").replace(/^(62|0)/, "");
  return /^8\d{7,12}$/.test(digit) ? `0${digit}` : null;
}

const samaHp = (a: unknown, b: unknown) => normalisasiHp(a) !== null && normalisasiHp(a) === normalisasiHp(b);

export function terapkanKontak(
  draft: { customer_name: string | null; customer_whatsapp: string | null },
  payload: { customer_name?: unknown; customer_whatsapp?: unknown; chat_whatsapp?: unknown; notes?: unknown },
): { error: string } | { nama: string | null; hp: string | null; payload: Record<string, unknown> } {
  const nama = String(payload.customer_name ?? draft.customer_name ?? "").trim().replace(/\s+/g, " ").slice(0, 80) || null;
  const diminta = String(payload.customer_whatsapp ?? "").trim();
  let hp = draft.customer_whatsapp;
  if (diminta && !samaHp(diminta, draft.customer_whatsapp)) {
    const baru = normalisasiHp(diminta);
    if (!baru) return { error: "Nomor HP tidak valid. Pakai format 08… atau 62…" };
    hp = baru;
  }
  // Nomor chat asli disimpan sekali, supaya jejak ke percakapan tidak hilang.
  const chat = String(payload.chat_whatsapp || draft.customer_whatsapp || "").trim();
  const berubah = hp !== draft.customer_whatsapp && !samaHp(chat, hp);
  const catatan = String(payload.notes ?? "");
  const baris = `Nomor kontak penerima ${hp} (chat dari ${chat})`;
  return {
    nama,
    hp,
    payload: {
      customer_name: nama,
      customer_whatsapp: hp,
      ...(berubah ? { chat_whatsapp: chat, notes: catatan.includes("Nomor kontak penerima") ? catatan : [catatan, baris].filter(Boolean).join(" - ") } : {}),
    },
  };
}
