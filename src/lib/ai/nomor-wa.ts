/** Nomor yang diketik admin (08…, 62…, +62 …) → bentuk yang mungkin tersimpan. Kosong kalau bukan nomor. */
export function variasiNomor(raw: unknown): string[] {
  const inti = String(raw ?? "").replace(/\D/g, "").replace(/^(62|0)/, "");
  return /^8\d{7,12}$/.test(inti) ? [`62${inti}`, `0${inti}`] : [];
}
