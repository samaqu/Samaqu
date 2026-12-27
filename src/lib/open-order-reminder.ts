/**
 * "Kabari saya" Open Order: aturan nomor, jam kirim, dan isi pesan. Fungsi murni, diuji di
 * open-order-reminder.test.mjs. I/O ada di /api/open-order/reminder dan /api/cron/open-order-notify.
 */

/** Jam kirim (WIB). Dibuka lewat jam ini = dikirim besok pagi. */
export const SEND_FROM_HOUR = 8;
export const SEND_UNTIL_HOUR = 22;

/** Nomor HP Indonesia → "628…"; `null` kalau bukan nomor HP yang masuk akal. */
export function normalizeReminderPhone(raw: string): string | null {
  const digits = String(raw ?? "").replace(/\D/g, "").replace(/^(?:0|62)?(?=8)/, "62");
  return /^628\d{8,11}$/.test(digits) ? digits : null;
}

/** "628123456789" → "0812 •••• 789". */
export function maskReminderPhone(phone: string): string {
  const local = phone.replace(/^62/, "0");
  return `${local.slice(0, 4)} •••• ${local.slice(-3)}`;
}

export function inReminderHours(now = Date.now()): boolean {
  const hour = new Date(now + 7 * 3_600_000).getUTCHours();
  return hour >= SEND_FROM_HOUR && hour < SEND_UNTIL_HOUR;
}

const HARI = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

/** "Minggu, 29 November jam 23.59" — kosong kalau tanggalnya belum diatur. */
export function closingLabel(date?: string | null, time?: string | null): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((date ?? "").trim());
  if (!match) return "";
  const day = new Date(Date.UTC(+match[1], +match[2] - 1, +match[3]));
  const clock = /^(\d{2}):(\d{2})/.exec((time ?? "").trim());
  const jam = clock ? `${clock[1]}.${clock[2]}` : "23.59";
  return `${HARI[day.getUTCDay()]}, ${day.getUTCDate()} ${BULAN[day.getUTCMonth()]} jam ${jam}`;
}

/** Selisih terbesar harga katalog dan harga Open Order; 0 kalau tidak ada yang lebih murah. */
export function maxSaving(
  products: {
    price: number | null;
    open_order_price: number | null;
    open_order_minimum_price: number | null;
    open_order_cyp_enabled: boolean | null;
  }[],
): number {
  return products.reduce((max, p) => {
    const special = (p.open_order_cyp_enabled ? p.open_order_minimum_price : null) ?? p.open_order_price;
    return special && p.price ? Math.max(max, p.price - special) : max;
  }, 0);
}

/** Dua kalimat yang bergantung data; kosong kalau datanya tidak ada (jangan mengarang klaim). */
export function reminderVariables(saving: number, closing: string) {
  return {
    kalimat_hemat:
      saving > 0
        ? `Harganya lebih murah dari katalog, tiap baju bisa hemat sampai Rp${saving.toLocaleString("id-ID")}.`
        : "",
    kalimat_tutup: closing ? `Bukanya cuma sampai ${closing}. Setelah itu balik ke harga normal.` : "",
  };
}

export const REMINDER_TEMPLATE = `Halo Ka, kabar yang ditunggu nih. Open Order SAMAQU sudah dibuka!

{kalimat_hemat} Bisa pilih harga sendiri juga, asal tidak di bawah harga minimum.

{kalimat_tutup}

Yuk pilih dulu sebelum ukurannya habis:
https://www.samaqu.id/id/open-order

Kalau bingung soal ukuran, balas aja di sini. Nanti saya bantu pilihkan.`;

/** Rapikan spasi dan baris kosong yang tersisa saat sebuah kalimat kosong. */
export function tidyMessage(text: string): string {
  return text.replace(/^[ \t]+|[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
}
