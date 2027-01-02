/**
 * Satu alamat cuma dapat satu bonus Cover Hanger (keputusan Surya, 2 Jan 2027): ganti nomor WA dan akun
 * tidak cukup untuk dapat bonus lagi.
 */

export const BONUS_ALAMAT_MESSAGE =
  "Alamat ini sudah pernah dipakai untuk pesanan SAMAQU, jadi bonus Cover Hanger tidak berlaku lagi. Pesananmu tetap bisa dilanjutkan tanpa bonus.";

const rapat = (v: unknown) => String(v ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const nomor = (v: unknown) => String(v ?? "").replace(/\D/g, "").replace(/^(62|0)/, "");

export type PesananAlamat = {
  shipping_address?: string | null;
  customer_whatsapp?: string | null;
  status?: string | null;
};

/**
 * Alamat ini sudah dipakai pesanan lain? `pesanan` = pesanan di kecamatan yang sama, tanpa yang dibatalkan.
 * Pesanan belum dibayar ikut dihitung, kecuali dari nomor yang sama (dia cuma mengulang pesanannya sendiri).
 * shortcut: hanya tulisan yang sama persis (huruf besar, spasi, tanda baca diabaikan); "No 13" vs "Nomor 13A" lolos.
 */
export function alamatSudahDipakai(alamat: string, whatsapp: string, pesanan: PesananAlamat[]): boolean {
  const ini = rapat(alamat);
  if (ini.length < 12) return false; // terlalu pendek untuk menunjuk satu rumah, mis. "Depok"
  return pesanan.some(
    (o) =>
      o.status !== "dibatalkan" &&
      rapat(o.shipping_address) === ini &&
      !(o.status === "pending" && nomor(o.customer_whatsapp) === nomor(whatsapp)),
  );
}
