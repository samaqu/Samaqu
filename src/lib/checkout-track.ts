/**
 * Pelacakan langkah checkout (corong). Tanpa data pribadi: hanya nama kejadian, id sesi acak per
 * tab (sessionStorage), dan detail ringan. Dikirim lewat sendBeacon supaya tidak hilang saat
 * halaman berpindah (mis. ke halaman bayar Mayar). Gagal mengirim tidak pernah mengganggu checkout.
 */

/** Kejadian yang diterima server → nomor langkah di corong (null = kejadian samping). */
export const CHECKOUT_EVENTS = {
  lihat_checkout: 1,
  kontak_terisi: 2,
  wilayah_dipilih: 3,
  ongkir_tampil: 4,
  ongkir_dipilih: 5,
  bayar_dipilih: 6,
  klik_buat_pesanan: 7,
  pesanan_jadi: 8,
  cover_on: null,
  cover_off: null,
  gagal_buat_pesanan: null,
  login_klik: null,
} as const;

export type CheckoutEvent = keyof typeof CHECKOUT_EVENTS;
export type CheckoutDetail = Record<string, string | number | boolean>;

const SESI_KEY = "smq_co_sesi";
const sudahTerkirim = new Set<string>();

function sesiId(): string {
  try {
    let id = sessionStorage.getItem(SESI_KEY);
    if (!id) {
      id = (crypto.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`);
      sessionStorage.setItem(SESI_KEY, id);
    }
    return id;
  } catch {
    return "tanpa-storage";
  }
}

/** Kirim satu kejadian. `sekali`: kejadian yang sama hanya dikirim sekali per pemuatan halaman. */
export function trackCheckout(kejadian: CheckoutEvent, detail?: CheckoutDetail, sekali = false) {
  if (typeof window === "undefined") return;
  if (sekali) {
    if (sudahTerkirim.has(kejadian)) return;
    sudahTerkirim.add(kejadian);
  }
  try {
    const body = JSON.stringify({ sesi: sesiId(), kejadian, detail });
    if (navigator.sendBeacon?.("/api/track", new Blob([body], { type: "application/json" }))) return;
    void fetch("/api/track", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => undefined);
  } catch {
    /* pelacakan tidak boleh mengganggu checkout */
  }
}
