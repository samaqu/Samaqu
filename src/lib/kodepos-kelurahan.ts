/**
 * Kode pos per kelurahan/desa, dipakai bot WA saat customer tidak tahu kode posnya.
 * Data: github.com/rfahmi/kode-pos-indonesia (2019), dibuat ulang dengan
 * `scripts/buat-kodepos-kelurahan.mjs`. Server saja (file datanya besar).
 */
import data from "./kodepos-kelurahan.json";
import { normal } from "./kodepos";

const PETA = data as unknown as Record<string, Record<string, string[]>>;

/** Kosong = tidak ketemu; lebih dari satu = ambigu. Keduanya tidak boleh ditebak pemanggil. */
export function kodePosDariKelurahan(city?: string | null, kecamatan?: string | null, kelurahan?: string | null): string[] {
  const kunci = `${normal(city)}|${normal(kecamatan)}`;
  if (!Object.hasOwn(PETA, kunci)) return [];
  const kel = normal(String(kelurahan ?? "").replace(/^\s*(desa|kelurahan|kel\.?|ds\.?)\s+/i, "")).replace(/ /g, "");
  return Object.hasOwn(PETA[kunci], kel) ? PETA[kunci][kel] : [];
}
