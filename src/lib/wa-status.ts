/**
 * Alasan WA gagal, disimpan di `orders.created_notify_status` sebagai "failed:<alasan>" (lama: "failed" saja).
 *  - "telat"         = Fonnte tidak menjawab dengan jelas; pesannya MUNGKIN sudah masuk, jadi tidak dikirim ulang.
 *  - "putus"         = Fonnte tidak bisa dihubungi, pesan pasti belum terkirim.
 *  - "ditolak:<teks>" = Fonnte menolak, teks aslinya dari Fonnte.
 *  - "mati"          = notifikasi dimatikan atau nomor/token kosong.
 * Aman diimpor komponen client.
 */
export function teksWaPembeli(status?: string | null): string {
  const s = String(status || "");
  if (s === "sent") return "Terkirim";
  const alasan = s.replace(/^failed:?/, "");
  if (alasan === "telat") return "Belum pasti terkirim. Fonnte telat menjawab, cek dulu chat customer sebelum kirim manual";
  if (alasan === "putus") return "Gagal terkirim. Fonnte tidak bisa dihubungi, kirim manual";
  if (alasan === "mati") return "Gagal terkirim. Notifikasi WA sedang mati atau nomornya kosong";
  if (alasan.startsWith("ditolak:")) return `Gagal terkirim. Ditolak Fonnte: ${alasan.slice(8)}`;
  return "Gagal terkirim";
}
