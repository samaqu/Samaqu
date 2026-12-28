/**
 * Notifikasi WhatsApp SAMAQU lewat Fonnte (https://fonnte.com).
 *
 * Fonnte menerima POST ke /send dengan header `Authorization` berisi token mentah
 * (tanpa "Bearer") dan body form-urlencoded. Modul ini server-only karena memakai
 * token rahasia, jadi jangan diimpor dari komponen client.
 *
 * DUA JALUR TERPISAH (diatur admin lewat Pengaturan, disimpan di tabel `fonnte_settings`):
 * - **customer** — token device sendiri, untuk SEMUA pesan ke pembeli;
 * - **admin** — token device sendiri + nomor tujuan, untuk pesan internal.
 * Kalau kolom barunya masih kosong, masing-masing jatuh ke kolom lama `token` lalu ke
 * environment `FONNTE_TOKEN`, supaya notifikasi tidak mendadak berhenti saat transisi.
 * Token dan pengirimannya terpisah: kegagalan satu jalur tidak memengaruhi jalur lain.
 *
 * Prinsip penting: notifikasi adalah efek samping. Kegagalan mengirim pesan tidak boleh
 * menggagalkan checkout, pembayaran, pembatalan, atau pembaruan tracking — semua fungsi di
 * sini menelan error-nya sendiri dan mengembalikan `false` kalau benar-benar tidak terkirim.
 *
 * Semua template pesan ke customer memakai sapaan "Ka <nama depan>" (atau gelar pelanggan
 * kalau namanya diawali gelar, mis. "Ust. Irsan" — lihat `greeting.ts`) dan TANPA emoji.
 */

import { getSupabaseAdmin } from "./supabase-admin";
import { SITE_URL } from "./site-config";
import { formatWhatsAppProductLine } from "./item-label";
import { buildNotifikasi, isiVariabel } from "./notifikasi-template";
import { REMINDER_TEMPLATE, reminderVariables, tidyMessage } from "./open-order-reminder";
import { greetingName } from "./greeting";
import { GOSEND_SAMAQU, gosendDriverInfo } from "./gosend";

const FONNTE_ENDPOINT = "https://api.fonnte.com/send";
const REQUEST_TIMEOUT_MS = 8000;

/** Satu device pengirim Fonnte. `enabled` mengikuti saklar global di pengaturan. */
export interface FonnteChannel {
  enabled: boolean;
  token: string;
}

export interface FonnteConfigs {
  /** Semua pesan ke pembeli. */
  customer: FonnteChannel & { senderNumber: string };
  /** Semua pesan internal. */
  admin: FonnteChannel & { adminNumber: string };
}

/** Bentuk lama (satu token untuk dua-duanya) — masih dipakai modul chat internal. */
export interface FonnteConfig {
  enabled: boolean;
  token: string;
  adminNumber: string;
}

/** "0812…", "+62 812…", "812…" → "62812…" (format nomor yang diterima Fonnte). */
export function normalizeWhatsappTarget(raw: string): string {
  const digits = raw.replace(/[^0-9]/g, "");
  if (!digits) return "";
  if (digits.startsWith("0")) return `62${digits.slice(1)}`;
  if (digits.startsWith("62")) return digits;
  if (digits.startsWith("8")) return `62${digits}`;
  return digits;
}

interface SettingsRow {
  enabled: boolean;
  legacyToken: string;
  customerToken: string;
  customerNumber: string;
  adminToken: string;
  adminNumber: string;
}

function envDefaults(): SettingsRow {
  const legacy = process.env.FONNTE_TOKEN || "";
  return {
    enabled: true,
    legacyToken: legacy,
    customerToken: "",
    customerNumber: "",
    adminToken: "",
    adminNumber: process.env.ADMIN_WHATSAPP_NUMBER || "",
  };
}

/**
 * Baris `fonnte_settings` (satu baris, id = 1). Tabel ini tanpa policy RLS, jadi hanya service
 * role yang bisa membacanya. Mengembalikan null kalau tabelnya belum dibuat
 * (jalankan supabase/fonnte-settings.sql).
 */
async function dbSettings(): Promise<SettingsRow | null> {
  try {
    const { data, error } = await getSupabaseAdmin()
      .from("fonnte_settings")
      .select("*")
      .eq("id", 1)
      .maybeSingle();

    if (error || !data) return null;

    const row = data as Record<string, unknown>;
    return {
      enabled: row.enabled !== false,
      legacyToken: (row.token as string) || "",
      customerToken: (row.customer_token as string) || "",
      customerNumber: (row.customer_number as string) || "",
      adminToken: (row.admin_token as string) || "",
      adminNumber: (row.admin_number as string) || "",
    };
  } catch (e) {
    console.error("[FONNTE] Gagal membaca fonnte_settings, pakai environment variable:", e);
    return null;
  }
}

let cached: { configs: FonnteConfigs; ts: number } | null = null;
const CACHE_TTL_MS = 60_000;

/** Dipanggil setelah admin menyimpan pengaturan supaya nilai baru langsung dipakai. */
export function clearFonnteConfigCache() {
  cached = null;
}

/**
 * Konfigurasi aktif kedua jalur. Urutan prioritas token: kolom khusus (customer/admin) →
 * kolom lama `token` → environment `FONNTE_TOKEN`.
 */
export async function getFonnteConfigs(): Promise<FonnteConfigs> {
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) return cached.configs;

  const fromEnv = envDefaults();
  const row = (await dbSettings()) ?? fromEnv;
  const fallbackToken = row.legacyToken || fromEnv.legacyToken;

  const configs: FonnteConfigs = {
    customer: {
      enabled: row.enabled !== false,
      token: row.customerToken || fallbackToken,
      senderNumber: row.customerNumber || fromEnv.customerNumber,
    },
    admin: {
      enabled: row.enabled !== false,
      token: row.adminToken || fallbackToken,
      adminNumber: row.adminNumber || fromEnv.adminNumber,
    },
  };

  cached = { configs, ts: Date.now() };
  return configs;
}

/** Bentuk lama — dipakai modul chat internal. Setara dengan jalur admin. */
export async function getFonnteConfig(): Promise<FonnteConfig> {
  const configs = await getFonnteConfigs();
  return {
    enabled: configs.admin.enabled,
    token: configs.admin.token || configs.customer.token,
    adminNumber: configs.admin.adminNumber,
  };
}

/**
 * Nomor admin penerima notifikasi: nomor dari pengaturan admin (boleh beberapa, dipisah
 * koma) → kalau kosong, jatuh ke nomor toko di `store_settings.whatsapp`.
 */
export async function resolveAdminTargets(configuredNumber?: string): Promise<string> {
  const fromConfig = (configuredNumber || "")
    .split(",")
    .map(normalizeWhatsappTarget)
    .filter(Boolean);
  if (fromConfig.length) return fromConfig.join(",");

  try {
    const { data } = await getSupabaseAdmin()
      .from("store_settings")
      .select("whatsapp")
      .eq("id", 1)
      .maybeSingle();
    return normalizeWhatsappTarget((data?.whatsapp as string) || "");
  } catch {
    return "";
  }
}

/** Dipanggil saat pengiriman gagal; arti alasannya di `wa-status.ts`. */
export type OnGagal = (alasan: string) => void;

/** Error yang pasti terjadi SEBELUM pesan sampai ke Fonnte, jadi aman dikirim ulang. */
const BELUM_SAMPAI = /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|UND_ERR_CONNECT_TIMEOUT/;

/**
 * Kirim satu pesan via Fonnte. `countryCode` "62" membuat Fonnte ikut menormalkan nomor
 * lokal Indonesia. Mengembalikan false kalau token/target kosong atau Fonnte menolak.
 */
export async function sendFonnteMessage(
  token: string,
  target: string,
  message: string,
  opts: { url?: string; filename?: string; inboxid?: string; onGagal?: OnGagal } = {}
): Promise<boolean> {
  if (!token || !target) return false;

  try {
    const form = new URLSearchParams({ target, message, countryCode: "62" });
    if (opts.url) form.set("url", opts.url);
    if (opts.filename) form.set("filename", opts.filename);
    // Id pesan masuk Fonnte (fitur Inbox device): balasan tampil sebagai kutipan pesan itu.
    if (opts.inboxid) form.set("inboxid", opts.inboxid);

    const response = await fetch(FONNTE_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: token,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form.toString(),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    const result = (await response.json().catch(() => null)) as
      | { status?: boolean; reason?: string }
      | null;

    if (!response.ok || result?.status === false) {
      console.error("[FONNTE] Gagal mengirim pesan:", result?.reason || response.status);
      // Tanpa jawaban `status: false` yang jelas (mis. 502/504) pesannya mungkin sudah diterima.
      opts.onGagal?.(result?.status === false ? `ditolak:${String(result.reason || "tanpa alasan").slice(0, 120)}` : "telat");
      return false;
    }

    console.log("[FONNTE] Notifikasi terkirim ke", target);
    return true;
  } catch (error) {
    console.error("[FONNTE] Error saat mengirim pesan:", error);
    const kode = String((error as { cause?: { code?: string } })?.cause?.code || "");
    opts.onGagal?.(BELUM_SAMPAI.test(kode) ? "putus" : "telat");
    return false;
  }
}

function rupiah(value: number): string {
  return `Rp ${Math.round(Number(value) || 0).toLocaleString("id-ID")}`;
}

function safeName(name?: string | null): string {
  return String(name ?? "").trim() || "Pelanggan";
}

/** Baris produk WA tanpa harga — satu baris per item, diawali "- ". */
function whatsAppItemLines(items: NewOrderNotificationItem[]): string {
  return (items || [])
    .map((item) => formatWhatsAppProductLine(item))
    .filter(Boolean)
    .map((line) => `- ${line}`)
    .join("\n");
}

/** Baris produk WA dengan total per baris (admin & invoice). */
function whatsAppItemLinesWithPrice(items: NewOrderNotificationItem[]): string {
  return (items || [])
    .map((item) => {
      const line = formatWhatsAppProductLine(item);
      if (!line) return "";
      return `- ${line} — ${rupiah((Number(item.price) || 0) * (Number(item.quantity) || 1))}`;
    })
    .filter(Boolean)
    .join("\n");
}

/**
 * Blok "Produk:" untuk pesan customer. Satu item tetap satu baris ("Produk: … x1");
 * beberapa item jadi daftar "- …" di bawah label.
 */
function productSection(items: NewOrderNotificationItem[]): string[] {
  const lines = (items || []).map((item) => formatWhatsAppProductLine(item)).filter(Boolean);
  if (lines.length === 0) return ["Produk: -"];
  if (lines.length === 1) return [`Produk: ${lines[0]}`];
  return ["Produk:", ...lines.map((line) => `- ${line}`)];
}

/* ══════════════════════════════════════════
   Notifikasi ke ADMIN (token device admin)
   ══════════════════════════════════════════ */

export interface NewOrderNotificationItem {
  name: string;
  /** Series dari `order_items.series` (mis. "Jiharkah"). */
  series?: string | null;
  /** Kode kain dari `order_items.kain` (mis. "A-02"). */
  kain?: string | null;
  color?: string | null;
  size?: string | null;
  quantity: number;
  price: number;
  category?: string | null;
}

export interface NewOrderNotification {
  orderNumber: string;
  customerName: string;
  customerWhatsapp: string;
  total: number;
  paymentType: string;
  items: NewOrderNotificationItem[];
  shippingCity?: string | null;
  notes?: string | null;
  /** Asal pesanan (mis. "Open Order (Create Your Price)") — hanya ditampilkan kalau diisi. */
  source?: string | null;
}

/** Ringkasan pesanan untuk admin — nomor pesanan, pemesan, item, dan tautan kelola. */
export function buildNewOrderMessage(order: NewOrderNotification): string {
  const itemLines = whatsAppItemLinesWithPrice(order.items);

  const lines = [
    "\u{1F514} *PESANAN BARU \u2014 SAMAQU*",
    "",
    `No. Pesanan: ${order.orderNumber}`,
    `Nama: ${order.customerName}`,
    `WhatsApp: ${order.customerWhatsapp}`,
    `Pembayaran: ${order.paymentType}`,
    `Total: ${rupiah(order.total)}`,
    "",
    "Item:",
    itemLines,
  ];

  if (order.shippingCity) lines.push("", `Tujuan: ${order.shippingCity}`);
  if (order.source) lines.push(`Sumber: ${order.source}`);
  if (order.notes) lines.push(`Catatan: ${order.notes}`);

  lines.push("", `Kelola pesanan: ${SITE_URL}/admin?panel=orders`);
  return lines.join("\n");
}

export interface AdminOrderCancelledNotification {
  orderNumber: string;
  customerName?: string | null;
  reason: string;
}

/** Pemberitahuan pembatalan untuk admin. */
export function buildAdminOrderCancelledMessage(order: AdminOrderCancelledNotification): string {
  return [
    "PEMBATALAN PESANAN SAMAQU",
    "",
    `Nomor Pesanan: ${order.orderNumber}`,
    `Customer: ${safeName(order.customerName)}`,
    `Alasan Pembatalan: ${order.reason}`,
    "",
    "Status: Pesanan berhasil dibatalkan.",
  ].join("\n");
}

/**
 * Kirim notifikasi pesanan baru ke admin. Dilewati diam-diam kalau token/nomor belum ada atau
 * notifikasi dimatikan. Semua error ditelan di sini supaya alur checkout tetap aman.
 */
export async function notifyAdminNewOrder(order: NewOrderNotification): Promise<boolean> {
  const { admin } = await getFonnteConfigs();
  if (!admin.enabled || !admin.token) return false;

  const target = await resolveAdminTargets(admin.adminNumber);
  if (!target) {
    console.warn(
      "[FONNTE] Tidak ada nomor admin. Isi lewat Pengaturan admin atau environment variable."
    );
    return false;
  }

  return sendFonnteMessage(
    admin.token,
    target,
    await buildNotifikasi("pesanan-baru-admin", buildNewOrderMessage(order), {
      nama: order.customerName,
      nomor: order.orderNumber,
      wa: order.customerWhatsapp,
      pembayaran: order.paymentType,
      total: rupiah(order.total),
      daftar_produk: whatsAppItemLinesWithPrice(order.items),
      info_tambahan: [
        order.shippingCity ? `Tujuan: ${order.shippingCity}` : "",
        order.source ? `Sumber: ${order.source}` : "",
        order.notes ? `Catatan: ${order.notes}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
      tautan_admin: `${SITE_URL}/admin?panel=orders`,
    }),
  );
}

/** Kabari admin bahwa sebuah pesanan dibatalkan. */
export async function notifyAdminOrderCancelled(
  order: AdminOrderCancelledNotification
): Promise<boolean> {
  const { admin } = await getFonnteConfigs();
  if (!admin.enabled || !admin.token) return false;

  const target = await resolveAdminTargets(admin.adminNumber);
  if (!target) return false;

  return sendFonnteMessage(
    admin.token,
    target,
    await buildNotifikasi("pesanan-dibatalkan-admin", buildAdminOrderCancelledMessage(order), {
      nomor: order.orderNumber,
      nama: String(order.customerName || ""),
      alasan: order.reason,
    }),
  );
}

/* ══════════════════════════════════════════
   Notifikasi ke CUSTOMER (token device customer)
   ══════════════════════════════════════════ */

/**
 * Ringkasan metode pembayaran untuk pesan customer — bentuk struktural dari baris
 * `payment_methods` (dikelola dari dashboard admin), sengaja tidak mengimpor tipe client-nya.
 */
export interface PaymentInstruction {
  label: string;
  /** `bank` | `qris` | `ewallet` | `cod` | `mayar` | `other` */
  type: string;
  bankName?: string | null;
  accountName?: string | null;
  accountNumber?: string | null;
  accountInfo?: string | null;
  instructions?: string | null;
}

export interface CustomerOrderNotification {
  orderNumber: string;
  customerName: string;
  customerWhatsapp: string;
  items: NewOrderNotificationItem[];
  total: number;
  paymentMethod?: PaymentInstruction | null;
  isOpenOrder?: boolean;
  /** Link pembayaran online — HANYA diisi kalau invoice benar-benar berhasil dibuat. */
  paymentUrl?: string | null;
}

export interface OrderPaidNotification {
  orderNumber: string;
  customerName: string;
  customerWhatsapp: string;
  total: number;
}

/** WA pembayaran diterima untuk PO dari website: menyebut barang dan estimasi, supaya tidak dikira langsung dikirim. */
export interface PreorderPaidNotification extends OrderPaidNotification {
  items: NewOrderNotificationItem[];
  /** Teks estimasi, mis. "21 hari". */
  estimate: string;
}

/** WA saat pre-order (PO) yang sudah Lunas dicatat. Satu pesan; tidak ada pesan "stok ready" terpisah. */
export interface PreorderCreatedNotification {
  orderNumber: string;
  customerName: string;
  customerWhatsapp: string;
  items: NewOrderNotificationItem[];
  /** Teks estimasi, mis. "21 hari" (bisa diedit per pesanan). */
  estimate: string;
  /** Terisi bila PO dicatat dengan DP: nominal DP yang diterima, sisa yang harus dibayar, dan total. */
  dp?: { amount: number; balance: number; total: number };
  /** Paragraf tambahan di akhir pesan (mis. tautan akun). */
  footer?: string;
}

export interface ShippedNotification {
  orderNumber: string;
  customerName: string;
  customerWhatsapp: string;
  /** Nomor resi J&T yang tersimpan di pesanan (kolom `orders.awb_no`). */
  awbNo: string;
}

export interface DeliveredNotification {
  orderNumber: string;
  customerName: string;
  customerWhatsapp: string;
}

/** Pesanan GoSend ditandai dikirim (tanpa nomor resi). */
export interface GosendShippedNotification {
  orderNumber: string;
  customerName: string;
  customerWhatsapp: string;
  /** Teks `orders.shipping_method` ("GoSend SAMAQU" / "GoSend Customer") — menentukan info driver. */
  shippingMethod: string;
}

export interface ReviewReminderNotification {
  orderNumber: string;
  customerName: string;
  customerWhatsapp: string;
}

export interface PaymentReminderNotification {
  orderNumber: string;
  customerName: string;
  customerWhatsapp: string;
  total: number;
  paymentMethod?: PaymentInstruction | null;
  /** Link pembayaran online yang SUDAH diverifikasi masih berlaku. */
  paymentUrl?: string | null;
}

export interface OrderCancelledNotification {
  orderNumber: string;
  customerName: string;
  customerWhatsapp: string;
  reason: string;
  /** Baris refund — hanya diisi kalau informasinya benar-benar tersedia. */
  refundInfo?: string | null;
}

/** Jenis metode pembayaran yang dikenali pesan (selain ini dianggap transfer bank). */
const KNOWN_METHOD_TYPES = ["qris", "ewallet", "cod", "other", "mayar"];

/**
 * Baris tabel `payment_methods` → struktur instruksi pembayaran untuk pesan customer.
 * Satu sumber untuk checkout website maupun Open Order supaya instruksinya tidak beda.
 */
export function paymentInstructionFrom(row: {
  label?: string | null;
  method_type?: string | null;
  bank_name?: string | null;
  account_name?: string | null;
  account_number?: string | null;
  account_info?: string | null;
  instructions?: string | null;
}): PaymentInstruction {
  const rawType = row.method_type ?? "";
  const type = KNOWN_METHOD_TYPES.includes(rawType) ? rawType : "bank";
  const label =
    row.label?.trim() || (row.bank_name ? `Transfer Bank (${row.bank_name})` : "Transfer Bank");

  return {
    label,
    type,
    bankName: row.bank_name ?? null,
    accountName: row.account_name ?? null,
    accountNumber: row.account_number ?? null,
    accountInfo: row.account_info ?? null,
    instructions: row.instructions ?? null,
  };
}

/** Link http(s) yang benar-benar bisa dipakai (bukan string kosong/palsu). */
function usablePaymentUrl(url?: string | null): string | null {
  const value = String(url ?? "").trim();
  if (!value) return null;
  return /^https?:\/\/\S+$/i.test(value) ? value : null;
}

/**
 * Blok instruksi pembayaran sesuai metode: transfer bank, pembayaran online (Mayar),
 * QRIS/e-wallet, atau COD (tanpa permintaan transfer).
 */
function paymentInstructionBlock(
  payment?: PaymentInstruction | null,
  paymentUrl?: string | null
): string[] {
  const type = payment?.type || "bank";

  if (type === "cod") {
    return [
      "Pesanan Ka akan diproses sesuai prosedur Bayar di Tempat (COD). Pembayaran dilakukan saat paket diterima, jadi tidak perlu transfer sekarang.",
    ];
  }

  if (type === "mayar") {
    const link = usablePaymentUrl(paymentUrl);
    if (!link) {
      // Invoice gagal dibuat: jangan pernah menampilkan link kosong atau link pesanan lain.
      return [
        "Link pembayaran belum tersedia. Silakan hubungi admin untuk mendapatkan link pembayaran.",
      ];
    }
    return ["Link Pembayaran:", link, "", "Silakan selesaikan pembayaran melalui link di atas."];
  }

  if (type === "qris") {
    return ["Silakan scan QRIS pembayaran (admin kirim QR-nya di chat ini)."];
  }

  const bankName = (payment?.bankName || payment?.label || "").trim();
  const accountNumber = (payment?.accountNumber || "").trim();
  const accountName = (payment?.accountName || "").trim();

  if (type === "ewallet") {
    const lines = [`Silakan kirim ke${payment?.label ? ` ${payment.label}` : " e-wallet"}:`];
    if (payment?.accountInfo) lines.push(payment.accountInfo);
    else if (accountNumber) lines.push(accountNumber);
    lines.push("", "Setelah transfer, silakan kirim bukti pembayaran kepada admin.");
    return lines;
  }

  // Transfer bank (default)
  if (!accountNumber) {
    const lines = ["Silakan hubungi admin untuk informasi rekening pembayaran."];
    if (payment?.instructions) lines.push(payment.instructions);
    return lines;
  }

  const lines = ["Silakan transfer ke rekening berikut:"];
  if (bankName) lines.push(bankName);
  lines.push(`Nomor Rekening: ${accountNumber}`);
  if (accountName) lines.push(`Atas Nama: ${accountName}`);
  if (payment?.accountInfo) lines.push(payment.accountInfo);
  lines.push("", "Setelah transfer, silakan kirim bukti pembayaran kepada admin.");
  return lines;
}

/** Pesan "pesanan sudah kami terima" + ringkasan produk + instruksi pembayaran. */
export function buildCustomerOrderMessage(order: CustomerOrderNotification): string {
  const type = order.paymentMethod?.type || "bank";
  const isCod = type === "cod";
  const ka = greetingName(order.customerName);

  const lines: string[] = [
    `Halo ${ka},`,
    "",
    "Terima kasih telah berbelanja di SAMAQU.",
    "",
    `Pesanan ${ka} sudah berhasil kami terima.`,
    "",
    `Nomor Pesanan: ${order.orderNumber}`,
    ...productSection(order.items),
    `Total Pembayaran: ${rupiah(order.total)}`,
    "",
    ...paymentInstructionBlock(order.paymentMethod, order.paymentUrl),
  ];

  // COD tidak butuh transfer, jadi tidak ada ajakan menyelesaikan pembayaran.
  if (!isCod) {
    lines.push(
      "",
      `Silakan selesaikan pembayaran sesuai instruksi di atas agar pesanan ${ka} dapat segera kami proses.`,
    );
  }

  lines.push("", "Terima kasih telah memilih SAMAQU.");
  return lines.join("\n");
}

/** Pesan "pembayaran sudah kami terima dan diverifikasi". */
export function buildOrderPaidMessage(order: OrderPaidNotification): string {
  const ka = greetingName(order.customerName);
  return [
    `Halo ${ka},`,
    "",
    `Pembayaran untuk pesanan ${ka} telah kami terima dan berhasil diverifikasi.`,
    "",
    `Nomor Pesanan: ${order.orderNumber}`,
    `Total Pembayaran: ${rupiah(order.total)}`,
    "",
    `Pesanan ${ka} akan segera kami proses. Kami akan mengirimkan informasi nomor resi setelah pesanan dikirim.`,
    "",
    "Terima kasih telah berbelanja di SAMAQU.",
  ].join("\n");
}

/** Pesan "pembayaran pre-order sudah kami terima" (PO yang dipesan sendiri lewat website). */
export function buildPreorderPaidMessage(order: PreorderPaidNotification): string {
  const ka = greetingName(order.customerName);
  return [
    `Halo ${ka},`,
    "",
    `Pembayaran pre-order ${ka} sudah kami terima.`,
    "",
    `Nomor Pesanan: ${order.orderNumber}`,
    "Pesanan:",
    whatsAppItemLines(order.items),
    `Total Pembayaran: ${rupiah(order.total)}`,
    "",
    `Estimasi barang siap: ${order.estimate} sejak pembayaran diterima`,
    "",
    "Barangnya kami siapkan dulu, lalu semua item dikirim sekaligus. Nomor resi kami kirim di sini setelah paketnya jalan.",
    "",
    "Mohon diperhatikan, pesanan pre-order tidak dapat dibatalkan.",
    "",
    "Terima kasih telah berbelanja di SAMAQU.",
  ].join("\n");
}

/**
 * Pesan "pre-order sudah dicatat". Kalimat penutup SENGAJA tanpa sapaan "Ka" (permintaan owner).
 * Estimasi memakai teks bebas (bukan tanggal hitungan) karena jadwal produksi belum pasti.
 */
export function buildPreorderCreatedMessage(order: PreorderCreatedNotification): string {
  const ka = greetingName(order.customerName);
  return [
    `Halo ${ka},`,
    "",
    "Terima kasih, pembayaran pre-order Ka sudah kami terima.",
    "",
    `Nomor Pesanan: ${order.orderNumber}`,
    "Pesanan:",
    whatsAppItemLines(order.items),
    "",
    `Estimasi barang siap: ${order.estimate}`,
    "",
    "Pesanan akan kami proses dan kirim setelah barangnya tersedia, dan semua item dikirim sekaligus.",
    "",
    "Mohon diperhatikan, pesanan pre-order tidak dapat dibatalkan.",
    "",
    "Terima kasih telah mempercayakan pesanan ini kepada SAMAQU.",
  ].join("\n");
}

/**
 * Pesan "pre-order sudah dicatat" untuk PO yang dibayar dengan DP: menyebut DP yang diterima, sisa
 * yang harus dilunasi sebelum dikirim, dan total. Template terpisah dari pre-order Lunas supaya
 * teks Lunas yang sudah disesuaikan admin tidak ikut berubah.
 */
export function buildPreorderDpCreatedMessage(order: PreorderCreatedNotification): string {
  const ka = greetingName(order.customerName);
  const dp = order.dp ?? { amount: 0, balance: 0, total: 0 };
  return [
    `Halo ${ka},`,
    "",
    "Terima kasih, DP pre-order Ka sudah kami terima.",
    "",
    `Nomor Pesanan: ${order.orderNumber}`,
    "Pesanan:",
    whatsAppItemLines(order.items),
    "",
    `Total pesanan: ${rupiah(dp.total)}`,
    `DP diterima: ${rupiah(dp.amount)}`,
    `Sisa pembayaran: ${rupiah(dp.balance)}`,
    "",
    "Sisa pembayaran dilunasi sebelum pesanan dikirim. Kami akan menghubungi Ka saat barangnya sudah tersedia.",
    "",
    `Estimasi barang siap: ${order.estimate}`,
    "",
    "Pesanan akan kami kirim setelah barangnya tersedia dan pembayaran lunas, dan semua item dikirim sekaligus.",
    "",
    "Mohon diperhatikan, pesanan pre-order tidak dapat dibatalkan.",
    "",
    "Terima kasih telah mempercayakan pesanan ini kepada SAMAQU.",
  ].join("\n");
}

/**
 * Link publik Cek Resi untuk pesan WA. Fonnte tidak menyediakan tombol interaktif yang
 * reliable (fitur button-nya deprecated), jadi link ini yang bisa langsung diketuk pembeli.
 * Placeholder `{resi}` dibiarkan utuh supaya editor template di panel admin tetap valid.
 */
function trackingUrl(awb: string): string {
  const safe = encodeURIComponent(String(awb ?? "")).replace(/%7B/gi, "{").replace(/%7D/gi, "}");
  return `${SITE_URL}/cek-resi?awb=${safe}`;
}

/** Pesan "pesanan sudah dikirim lewat J&T Express" + nomor resi. */
export function buildOrderShippedMessage(order: ShippedNotification): string {
  const ka = greetingName(order.customerName);
  return [
    `Halo ${ka},`,
    "",
    `Pesanan ${ka} telah dikirim melalui J&T Express.`,
    "",
    `Nomor Pesanan: ${order.orderNumber}`,
    `Nomor Resi: ${order.awbNo}`,
    "",
    `Silakan gunakan nomor resi tersebut untuk memantau perjalanan paket ${ka}.`,
    "",
    `Lacak resi: ${trackingUrl(order.awbNo)}`,
    "",
    `Terima kasih telah mempercayakan kebutuhan ${ka} kepada SAMAQU.`,
  ].join("\n");
}

/** Pesan "paket sudah diterima" (dari status delivered J&T yang valid). */
export function buildOrderDeliveredMessage(order: DeliveredNotification): string {
  // Sapaan + sebutan pelanggan di badan pesan selalu "Ka <nama>" (mis. "Halo Ka Lea," lalu
  // "paket pesanan Ka Lea telah diterima").
  const ka = greetingName(order.customerName);
  return [
    `Halo ${ka},`,
    "",
    `Berdasarkan informasi pengiriman J&T Express, paket pesanan ${ka} telah diterima.`,
    "",
    `Nomor Pesanan: ${order.orderNumber}`,
    "",
    `Semoga produk yang ${ka} terima sesuai dengan harapan dan bermanfaat.`,
    "",
    // Ajakan ulasan: status pesanan sudah `selesai` tepat saat pesan ini dikirim, jadi
    // halaman ulasan sudah bisa dipakai (satu ulasan per item, masuk moderasi admin).
    "Kalau berkenan, bantu kami dengan ulasan singkat:",
    `${SITE_URL}/id/akun/ulasan`,
    "",
    "Terima kasih telah berbelanja di SAMAQU. Kami menghargai kepercayaan Ka kepada kami.",
  ].join("\n");
}

/** Pesan "pesanan dikirim lewat GoSend" — tanpa nomor resi; info driver berbeda per mode. */
export function buildGosendShippedMessage(order: GosendShippedNotification): string {
  const ka = greetingName(order.customerName);
  return [
    `Halo ${ka},`,
    "",
    `Pesanan ${ka} telah dikirim melalui GoSend.`,
    "",
    `Nomor Pesanan: ${order.orderNumber}`,
    "",
    gosendDriverInfo(order.shippingMethod, ka),
    "",
    "Terima kasih telah mempercayakan pesanan ini kepada SAMAQU.",
  ].join("\n");
}

/** Pesan "paket sudah diterima" untuk GoSend (ditandai admin, bukan dari tracking J&T). */
export function buildGosendDeliveredMessage(order: DeliveredNotification): string {
  const ka = greetingName(order.customerName);
  return [
    `Halo ${ka},`,
    "",
    `Paket pesanan ${ka} sudah kami tandai telah diterima.`,
    "",
    `Nomor Pesanan: ${order.orderNumber}`,
    "",
    `Semoga produk yang ${ka} terima sesuai dengan harapan dan bermanfaat.`,
    "",
    "Kalau berkenan, bantu kami dengan ulasan singkat:",
    `${SITE_URL}/id/akun/ulasan`,
    "",
    "Terima kasih telah berbelanja di SAMAQU.",
  ].join("\n");
}

/** Pesan pengingat ulasan (2 hari setelah paket diterima, maksimal sekali per pesanan). */
export function buildReviewReminderMessage(order: ReviewReminderNotification): string {
  const ka = greetingName(order.customerName);
  return [
    `Halo ${ka},`,
    "",
    `Paket pesanan ${order.orderNumber} sudah sampai beberapa hari lalu.`,
    "",
    "Kalau berkenan, bantu kami dengan ulasan singkat. Pengalaman Ka sangat membantu pembeli lain memilih produk yang tepat.",
    "",
    "Tulis ulasan di sini:",
    `${SITE_URL}/id/akun/ulasan`,
    "",
    "Terima kasih telah berbelanja di SAMAQU.",
  ].join("\n");
}

/** Pesan pengingat pembayaran (maksimal sekali per pesanan). */
export function buildPaymentReminderMessage(order: PaymentReminderNotification): string {
  const ka = greetingName(order.customerName);
  return [
    `Halo ${ka},`,
    "",
    `Kami ingin mengingatkan bahwa pesanan ${ka} masih menunggu pembayaran.`,
    "",
    `Nomor Pesanan: ${order.orderNumber}`,
    `Total Pembayaran: ${rupiah(order.total)}`,
    "",
    ...paymentInstructionBlock(order.paymentMethod, order.paymentUrl),
    "",
    `Silakan selesaikan pembayaran apabila ${ka} masih ingin melanjutkan pesanan tersebut.`,
    "",
    "Jika pembayaran telah dilakukan, pesan ini dapat diabaikan.",
    "",
    "Terima kasih,",
    "SAMAQU",
  ].join("\n");
}

/** Pesan pemberitahuan pembatalan untuk customer. */
export function buildOrderCancelledMessage(order: OrderCancelledNotification): string {
  const ka = greetingName(order.customerName);
  const lines = [
    `Halo ${ka},`,
    "",
    `Kami informasikan bahwa pesanan ${ka} telah dibatalkan.`,
    "",
    `Nomor Pesanan: ${order.orderNumber}`,
    `Alasan Pembatalan: ${order.reason}`,
  ];

  // Refund hanya disebut kalau informasinya memang tersedia (tidak menjanjikan apa pun).
  const refund = String(order.refundInfo ?? "").trim();
  if (refund) lines.push("", refund);

  lines.push(
    "",
    "Mohon maaf atas ketidaknyamanan yang terjadi. Terima kasih atas pengertian Ka.",
    "",
    "SAMAQU"
  );
  return lines.join("\n");
}

/**
 * Kirim, lalu coba SEKALI lagi kalau pesannya pasti belum terkirim (ditolak Fonnte / tidak terhubung).
 * "telat" tidak diulang: customer bisa menerima pesan dobel.
 */
export async function kirimDenganUlang(
  token: string,
  target: string,
  message: string,
  opts: Parameters<typeof sendFonnteMessage>[3] = {},
  jedaMs = 1500,
): Promise<boolean> {
  let alasan = "";
  const coba = () => sendFonnteMessage(token, target, message, { ...opts, onGagal: (a) => { alasan = a; } });
  if (await coba()) return true;
  if (alasan === "putus" || alasan.startsWith("ditolak:")) {
    await new Promise((r) => setTimeout(r, jedaMs));
    if (await coba()) return true;
  }
  opts.onGagal?.(alasan);
  return false;
}

/** Kirim satu pesan ke customer memakai token jalur customer. Tidak pernah melempar error. */
async function sendToCustomer(
  customerWhatsapp: string | null | undefined,
  message: string,
  opts: { url?: string; filename?: string; onGagal?: OnGagal } = {}
): Promise<boolean> {
  const { customer } = await getFonnteConfigs();
  const target = normalizeWhatsappTarget(String(customerWhatsapp ?? ""));
  if (!customer.enabled || !customer.token || !target) {
    opts.onGagal?.("mati");
    return false;
  }

  return kirimDenganUlang(customer.token, target, message, opts);
}

/**
 * Kode OTP reset password ke WhatsApp customer.
 *
 * Sengaja TIDAK lewat `buildNotifikasi`: teks OTP tidak boleh bisa diubah dari panel admin,
 * karena salah edit bisa menghilangkan kodenya. Memakai jalur customer (device Lite) supaya
 * tidak ber-watermark.
 */
export async function notifyCustomerPasswordResetOtp(
  customerWhatsapp: string | null | undefined,
  code: string
): Promise<boolean> {
  const { customer } = await getFonnteConfigs();
  if (!customer.enabled || !customer.token) return false;

  const target = normalizeWhatsappTarget(String(customerWhatsapp ?? ""));
  if (!target) return false;

  const message = [
    "SAMAQU",
    "",
    `Kode verifikasi kamu: ${code}`,
    "Berlaku 5 menit.",
    "",
    "Jangan bagikan kode ini ke siapa pun, termasuk admin SAMAQU.",
    "",
    "Bukan kamu? Abaikan pesan ini.",
  ].join("\n");

  return sendFonnteMessage(customer.token, target, message);
}

export async function notifyCustomerOrderCreated(
  order: CustomerOrderNotification
): Promise<boolean> {
  return sendToCustomer(
    order.customerWhatsapp,
    await buildNotifikasi("pesanan-diterima", buildCustomerOrderMessage(order), {
      nama: greetingName(order.customerName),
      nomor: order.orderNumber,
      wa: order.customerWhatsapp,
      total: rupiah(order.total),
      daftar_produk: whatsAppItemLines(order.items),
      instruksi_pembayaran: paymentInstructionBlock(order.paymentMethod, order.paymentUrl).join("\n"),
    }),
  );
}

export async function notifyCustomerOrderPaid(order: OrderPaidNotification): Promise<boolean> {
  return sendToCustomer(
    order.customerWhatsapp,
    await buildNotifikasi("pembayaran-diterima", buildOrderPaidMessage(order), {
      nama: greetingName(order.customerName),
      nomor: order.orderNumber,
      total: rupiah(order.total),
    }),
  );
}

/** Bubble kedua sesudah "pembayaran diterima": video cara buat password dan pantau pesanan, dengan link akunnya. */
export async function notifyCustomerAccountVideo(customerWhatsapp: string, activationUrl: string, preorder = false): Promise<boolean> {
  const pembuka = preorder
    ? "Ini cara pantau pre-ordernya ya Ka, dari barangnya disiapkan sampai dikirim."
    : "Ini cara pantau pesanannya ya Ka.";
  return sendToCustomer(
    customerWhatsapp,
    `${pembuka} Buat password dulu di sini, cukup sekali (berlaku 7 hari):\n${activationUrl}`,
    { url: `${SITE_URL}/video/habis-order.mp4`, filename: "habis-order.mp4" },
  );
}

/** WA "pembayaran pre-order diterima". Dipanggil lewat `kabariPembayaranDiterima` (order-paid-notify.ts). */
export async function notifyCustomerPreorderPaid(order: PreorderPaidNotification): Promise<boolean> {
  return sendToCustomer(
    order.customerWhatsapp,
    await buildNotifikasi("pre-order-dibayar", buildPreorderPaidMessage(order), {
      nama: greetingName(order.customerName),
      nomor: order.orderNumber,
      daftar_produk: whatsAppItemLines(order.items),
      total: rupiah(order.total),
      estimasi: order.estimate,
    }),
  );
}

/** WA "pre-order dicatat" (sekali, lewat klaim `notify_created_at` di pemanggil). */
export async function notifyCustomerPreorderCreated(order: PreorderCreatedNotification, onGagal?: OnGagal): Promise<boolean> {
  // PO ber-DP memakai template sendiri (menyebut DP dan sisa); PO Lunas persis seperti sebelumnya.
  if (order.dp && order.dp.amount > 0) {
    return sendToCustomer(
      order.customerWhatsapp,
      (await buildNotifikasi("pre-order-dp-dicatat", buildPreorderDpCreatedMessage(order), {
        nama: greetingName(order.customerName),
        nomor: order.orderNumber,
        daftar_produk: whatsAppItemLines(order.items),
        estimasi: order.estimate,
        total: rupiah(order.dp.total),
        dp: rupiah(order.dp.amount),
        sisa: rupiah(order.dp.balance),
      })) + withFooter(order.footer),
      { onGagal },
    );
  }
  return sendToCustomer(
    order.customerWhatsapp,
    (await buildNotifikasi("pre-order-dicatat", buildPreorderCreatedMessage(order), {
      nama: greetingName(order.customerName),
      nomor: order.orderNumber,
      daftar_produk: whatsAppItemLines(order.items),
      estimasi: order.estimate,
    })) + withFooter(order.footer),
    { onGagal },
  );
}

export interface PreorderDpUpdatedNotification {
  customerName?: string | null;
  customerWhatsapp?: string | null;
  orderNumber: string;
  total: number;
  dp: number;
  balance: number;
}

export function buildPreorderDpUpdatedMessage(order: PreorderDpUpdatedNotification): string {
  return [
    `Halo ${greetingName(order.customerName)},`,
    "",
    "Ada pembaruan nominal DP pre-order Ka, ya.",
    "",
    `Nomor Pesanan: ${order.orderNumber}`,
    `Total pesanan: ${rupiah(order.total)}`,
    `DP diterima: ${rupiah(order.dp)}`,
    `Sisa pembayaran: ${rupiah(order.balance)}`,
    "",
    "Sisa pembayaran dilunasi sebelum pesanan dikirim. Kami akan menghubungi Ka saat barangnya sudah tersedia.",
    "",
    "Terima kasih telah mempercayakan pesanan ini kepada SAMAQU.",
  ].join("\n");
}

/** WA "DP diperbarui" ke pembeli. Dikirim hanya atas perintah admin (tidak ada klaim sekali-kirim). */
export async function notifyCustomerPreorderDpUpdated(order: PreorderDpUpdatedNotification): Promise<boolean> {
  return sendToCustomer(order.customerWhatsapp, buildPreorderDpUpdatedMessage(order));
}

const withFooter = (footer?: string) => (footer ? `\n\n${footer}` : "");

/** Akun yang belum punya password: tautan ulasan diganti tautan buat password. Gagal = pesan apa adanya. */
async function withActivationLink(whatsapp: string, message: string): Promise<string> {
  try {
    const { activationLinkIfPending } = await import("./customer-activation"); // dinamis: hindari impor melingkar
    const url = await activationLinkIfPending(whatsapp);
    return url ? message.replaceAll(`${SITE_URL}/id/akun/ulasan`, `${url}\n(Buat password dulu, lalu buka menu Ulasan Saya)`) : message;
  } catch (error) {
    console.error("[AKUN] link aktivasi untuk pesan ulasan gagal:", error);
    return message;
  }
}

/** WA "pesanan diproses" untuk transaksi yang diinput admin (sudah lunas). */
export function buildOrderProcessingMessage(order: { orderNumber: string; customerName: string; items: NewOrderNotificationItem[]; total: number; footer?: string }): string {
  return [
    `Halo, ${greetingName(order.customerName)}.`,
    "",
    "Pesanan kamu sedang kami proses.",
    "",
    "*Detail Pesanan*",
    `Nomor Pesanan: ${order.orderNumber}`,
    "",
    ...order.items.map((item) => `• ${formatWhatsAppProductLine(item)}`),
    "",
    `*Total Pembayaran: Rp${Math.round(order.total).toLocaleString("id-ID")}*`,
    ...(order.footer ? ["", order.footer] : []),
    "",
    "Nomor resi akan kami kirim ke WhatsApp ini setelah pesanan diserahkan ke ekspedisi.",
    "",
    "Terima kasih sudah berbelanja di SAMAQU.",
  ].join("\n");
}

export async function notifyCustomerOrderProcessing(order: Parameters<typeof buildOrderProcessingMessage>[0] & { customerWhatsapp: string }, onGagal?: OnGagal): Promise<boolean> {
  return sendToCustomer(order.customerWhatsapp, buildOrderProcessingMessage(order), { onGagal });
}

export async function notifyCustomerActivationLink(name: string, whatsapp: string, url: string): Promise<boolean> {
  return sendToCustomer(
    whatsapp,
    `Halo, ${greetingName(name)}.\n\nAkun SAMAQU kamu sudah siap. Buat password di sini (berlaku 7 hari):\n${url}`,
  );
}

/** WA "pesanan dikirim" untuk kurir lain (Paxel dsb.): tanpa sebutan J&T dan tanpa link Cek Resi. */
export async function notifyCustomerOrderShippedOther(order: ShippedNotification & { courier: string }): Promise<boolean> {
  const ka = greetingName(order.customerName);
  const message = [
    `Halo ${ka},`,
    "",
    `Pesanan ${ka} telah dikirim melalui ${order.courier}.`,
    "",
    `Nomor Pesanan: ${order.orderNumber}`,
    `Nomor Resi: ${order.awbNo}`,
    "",
    `Paket bisa dipantau lewat aplikasi atau situs ekspedisinya.`,
    "",
    `Terima kasih telah mempercayakan kebutuhan ${ka} kepada SAMAQU.`,
  ].join("\n");
  return sendToCustomer(order.customerWhatsapp, message);
}

export async function notifyCustomerOrderShipped(order: ShippedNotification): Promise<boolean> {
  const link = trackingUrl(order.awbNo);
  const message = await buildNotifikasi("pesanan-dikirim", buildOrderShippedMessage(order), {
    nama: greetingName(order.customerName),
    nomor: order.orderNumber,
    resi: order.awbNo,
  });
  // Template custom dari admin mungkin belum memuat link. Pastikan pembeli selalu punya
  // jalan untuk membuka Cek Resi, tanpa menggandakan link kalau template sudah memuatnya.
  const finalMessage = message.includes(link) ? message : `${message}\n\nLacak resi: ${link}`;
  return sendToCustomer(order.customerWhatsapp, finalMessage);
}

export async function notifyCustomerOrderDelivered(order: DeliveredNotification): Promise<boolean> {
  const reviewLink = `${SITE_URL}/id/akun/ulasan`;
  const message = await buildNotifikasi("pesanan-sampai", buildOrderDeliveredMessage(order), {
    nama: greetingName(order.customerName),
    nomor: order.orderNumber,
    tautan_ulasan: reviewLink,
  });
  // Template custom dari admin mungkin belum memuat tautan ulasan. Pastikan tetap ada,
  // tanpa menggandakannya kalau template sudah memuat.
  const finalMessage = message.includes(reviewLink)
    ? message
    : `${message}\n\nBantu kami dengan ulasan singkat:\n${reviewLink}`;
  return sendToCustomer(order.customerWhatsapp, await withActivationLink(order.customerWhatsapp, finalMessage));
}

/** WA "pesanan dikirim" untuk GoSend. Tidak ada nomor resi dan tidak ada link lacak J&T. */
export async function notifyCustomerOrderShippedGosend(order: GosendShippedNotification): Promise<boolean> {
  const message = await buildNotifikasi("pesanan-dikirim-gosend", buildGosendShippedMessage(order), {
    nama: greetingName(order.customerName),
    nomor: order.orderNumber,
    info_driver: gosendDriverInfo(order.shippingMethod, greetingName(order.customerName)),
  });
  return sendToCustomer(order.customerWhatsapp, message);
}

/** WA "paket diterima" untuk GoSend (admin menekan Tandai Selesai). */
export async function notifyCustomerOrderDeliveredGosend(order: DeliveredNotification): Promise<boolean> {
  const reviewLink = `${SITE_URL}/id/akun/ulasan`;
  const message = await buildNotifikasi("pesanan-sampai-gosend", buildGosendDeliveredMessage(order), {
    nama: greetingName(order.customerName),
    nomor: order.orderNumber,
    tautan_ulasan: reviewLink,
  });
  const finalMessage = message.includes(reviewLink)
    ? message
    : `${message}\n\nBantu kami dengan ulasan singkat:\n${reviewLink}`;
  return sendToCustomer(order.customerWhatsapp, await withActivationLink(order.customerWhatsapp, finalMessage));
}

export async function notifyCustomerReviewReminder(
  order: ReviewReminderNotification,
): Promise<boolean> {
  const reviewLink = `${SITE_URL}/id/akun/ulasan`;
  const message = await buildNotifikasi("pengingat-ulasan", buildReviewReminderMessage(order), {
    nama: greetingName(order.customerName),
    nomor: order.orderNumber,
    tautan_ulasan: reviewLink,
  });
  // Template custom mungkin belum memuat tautannya; pastikan tetap ada, tanpa menggandakan.
  const finalMessage = message.includes(reviewLink)
    ? message
    : `${message}\n\nTulis ulasan:\n${reviewLink}`;
  return sendToCustomer(order.customerWhatsapp, await withActivationLink(order.customerWhatsapp, finalMessage));
}

/** Kabar restock dari daftar tunggu (teks sudah jadi; lihat lib/restock-waitlist.ts). */
export async function notifyCustomerRestock(customerWhatsapp: string, message: string): Promise<boolean> {
  return sendToCustomer(customerWhatsapp, message);
}

/** Kabar "Open Order sudah dibuka" ke pendaftar tombol "Kabari saya". */
export async function notifyCustomerOpenOrder(phone: string, saving: number, closing: string): Promise<boolean> {
  const variabel = reminderVariables(saving, closing);
  return sendToCustomer(
    phone,
    tidyMessage(await buildNotifikasi("open-order-dibuka", isiVariabel(REMINDER_TEMPLATE, variabel), variabel)),
  );
}

export async function notifyCustomerPaymentReminder(
  order: PaymentReminderNotification
): Promise<boolean> {
  return sendToCustomer(
    order.customerWhatsapp,
    await buildNotifikasi("pengingat-bayar", buildPaymentReminderMessage(order), {
      nama: greetingName(order.customerName),
      nomor: order.orderNumber,
      total: rupiah(order.total),
      instruksi_pembayaran: paymentInstructionBlock(order.paymentMethod, order.paymentUrl).join("\n"),
    }),
  );
}

export async function notifyCustomerOrderCancelled(
  order: OrderCancelledNotification
): Promise<boolean> {
  return sendToCustomer(
    order.customerWhatsapp,
    await buildNotifikasi("pesanan-dibatalkan-pembeli", buildOrderCancelledMessage(order), {
      nama: greetingName(order.customerName),
      nomor: order.orderNumber,
      alasan: order.reason,
      info_refund: String(order.refundInfo || ""),
    }),
  );
}

/* ── Retur: tagihan tukar series + pengganti diterima ── */

export interface ReturnBillingNotification {
  returnNumber: string;
  customerName?: string | null;
  customerWhatsapp?: string | null;
  orderNumber?: string | null;
  originalItem: string;
  replacementItem: string;
  /** Selisih harga produk (bisa negatif = refund). */
  priceDifference: number;
  /** Ongkir pengiriman pengganti yang ditagihkan. */
  shippingCost: number;
  /** priceDifference + shippingCost. Positif = customer kurang, negatif = refund. */
  total: number;
}

export interface ReplacementDeliveredNotification {
  returnNumber: string;
  customerName?: string | null;
  customerWhatsapp?: string | null;
  itemLabel?: string | null;
}

/**
 * Tagihan/refund tukar (series maupun ukuran). Dikirim **manual** oleh admin dari detail retur,
 * bukan otomatis — supaya admin bisa memastikan angka dan ongkirnya dulu.
 */
export async function notifyCustomerReturnBilling(
  data: ReturnBillingNotification
): Promise<boolean> {
  const total = Number(data.total) || 0;
  const body =
    total < 0
      ? [
          `Halo Ka ${greetingName(data.customerName)},`,
          "",
          "Tukar series-mu sudah kami setujui ya.",
          "",
          `Pesanan: ${data.orderNumber || "-"}`,
          `Barang awal: ${data.originalItem}`,
          `Barang pengganti: ${data.replacementItem}`,
          "",
          `Kelebihan bayar kamu: ${rupiah(Math.abs(total))}`,
          "",
          "Dana ini kami kembalikan ke rekening kamu ya Ka.",
          "Mohon balas chat ini dengan nama bank, nomor rekening, dan nama pemilik rekening.",
          "",
          "Terima kasih,",
          "SAMAQU",
        ].join("\n")
      : [
          `Halo Ka ${greetingName(data.customerName)},`,
          "",
          "Tukar series-mu sudah kami setujui ya.",
          "",
          `Pesanan: ${data.orderNumber || "-"}`,
          `Barang awal: ${data.originalItem}`,
          `Barang pengganti: ${data.replacementItem}`,
          "",
          "Rincian biaya:",
          `- Selisih harga series: ${rupiah(Number(data.priceDifference) || 0)}`,
          `- Ongkir pengiriman pengganti: ${rupiah(Number(data.shippingCost) || 0)}`,
          `Total kekurangan: ${rupiah(total)}`,
          "",
          "Kekurangan ini bisa ditransfer ya Ka, biar paket penggantinya bisa langsung kami kirim",
          "begitu barang awal sampai di gudang.",
          "",
          "Kalau sudah transfer, tinggal balas chat ini dengan buktinya.",
          "",
          "Terima kasih,",
          "SAMAQU",
        ].join("\n");

  return sendToCustomer(
    data.customerWhatsapp,
    await buildNotifikasi("retur-tagihan", body, {
      nama: greetingName(data.customerName),
      nomor_retur: data.returnNumber,
      nomor: String(data.orderNumber || "-"),
      barang_awal: data.originalItem,
      barang_pengganti: data.replacementItem,
      selisih: rupiah(Number(data.priceDifference) || 0),
      ongkir: rupiah(Number(data.shippingCost) || 0),
      total: rupiah(Math.abs(total)),
    }),
  );
}

/** Dikirim otomatis saat tracking J&T menyatakan paket pengganti diterima. */
export async function notifyCustomerReplacementDelivered(
  data: ReplacementDeliveredNotification
): Promise<boolean> {
  const body = [
    `Halo Ka ${greetingName(data.customerName)},`,
    "",
    "Kabar baik! Barang pengganti untuk tukar-mu sudah sampai.",
    "",
    `Nomor Retur: ${data.returnNumber}`,
    ...(data.itemLabel ? [`Produk: ${data.itemLabel}`] : []),
    "",
    "Semoga pas dan cocok ya. Kalau ada kendala, balas chat ini aja, kami bantu.",
    "",
    "Terima kasih,",
    "SAMAQU",
  ].join("\n");

  return sendToCustomer(
    data.customerWhatsapp,
    await buildNotifikasi("retur-pengganti-tiba", body, {
      nama: greetingName(data.customerName),
      nomor_retur: data.returnNumber,
      produk: String(data.itemLabel || "-"),
    }),
  );
}

/* ── Invoice transaksi manual ("Belum Lunas") ── */

/** Batas waktu pembayaran yang disebut di invoice. */
export const INVOICE_DUE_HOURS = 3;

/** Item invoice = item notifikasi order (`series`/`kain` sudah ada di tipe dasar). */
export type InvoiceItem = NewOrderNotificationItem;

export interface InvoiceNotification {
  orderNumber: string;
  customerName?: string | null;
  customerWhatsapp?: string | null;
  items: InvoiceItem[];
  subtotal: number;
  discount?: number | null;
  shippingCost?: number | null;
  total: number;
  /** false = belum lunas → invoice memuat nomor rekening + batas waktu pembayaran. */
  paid: boolean;
  hours?: number | null;
  /** Paragraf tambahan di akhir pesan (mis. tautan akun). */
  footer?: string;
}

/** Rupiah rapat tanpa spasi, mengikuti contoh invoice: "Rp389.000". */
function rupiahRapat(value: number): string {
  return `Rp${Math.round(Number(value) || 0).toLocaleString("id-ID")}`;
}

/** Satu baris item invoice: "Thobe … size L x1 — Rp389.000". */
function invoiceItemLine(item: InvoiceItem): string {
  const lineTotal = (Number(item.price) || 0) * (Number(item.quantity) || 1);
  return `- ${formatWhatsAppProductLine(item)} — ${rupiahRapat(lineTotal)}`;
}

/**
 * Invoice satu pesanan untuk pembeli. Belum lunas → memuat daftar rekening aktif dari
 * Pengaturan (tabel `payment_methods`) + batas waktu transfer; lunas → cukup nota.
 */
export function buildInvoiceMessage(invoice: InvoiceNotification, banks: PaymentInstruction[] = []): string {
  const ka = greetingName(invoice.customerName);
  const lines: string[] = [
    "🧾 *INVOICE SAMAQU*",
    `No. ${invoice.orderNumber}`,
    "",
    `Halo ${ka},`,
    "",
    "Berikut rincian pesanan Ka di SAMAQU:",
    "",
    ...invoice.items.map((item) => invoiceItemLine(item)),
    "",
    `Subtotal: ${rupiahRapat(invoice.subtotal)}`,
  ];
  if ((invoice.shippingCost ?? 0) > 0) lines.push(`Ongkir: ${rupiahRapat(Number(invoice.shippingCost))}`);
  if ((invoice.discount ?? 0) > 0) lines.push(`Diskon: -${rupiahRapat(Number(invoice.discount))}`);
  lines.push(`*TOTAL: ${rupiahRapat(invoice.total)}*`, "", `Status: *${invoice.paid ? "LUNAS" : "Belum Lunas"}*`);

  if (!invoice.paid) {
    for (const bank of banks) {
      const namaBank = (bank.bankName || bank.label || "Transfer Bank").toUpperCase();
      lines.push("", `*Pembayaran ${namaBank}*`);
      if (bank.accountNumber) lines.push(bank.accountNumber);
      if (bank.accountName) lines.push(`a.n. ${bank.accountName}`);
      if (bank.accountInfo) lines.push(bank.accountInfo);
    }
    const jam = Number(invoice.hours) > 0 ? Number(invoice.hours) : INVOICE_DUE_HOURS;
    lines.push(
      "",
      `Mohon lakukan pembayaran maksimal ${jam} jam setelah invoice diterima ya, Ka. Jika sudah transfer, kirim bukti pembayarannya ke chat ini untuk kami verifikasi.`,
    );
  }

  lines.push("", "Terima kasih sudah berbelanja di SAMAQU.");
  return lines.join("\n");
}

/** Rekening bank aktif dari Pengaturan → Payment Methods (satu baris = satu rekening). */
async function activeBankInstructions(): Promise<PaymentInstruction[]> {
  try {
    const admin = getSupabaseAdmin();
    const { data, error } = await admin
      .from("payment_methods")
      .select("label, method_type, bank_name, account_name, account_number, account_info, instructions, is_active, display_order")
      .eq("is_active", true)
      .order("display_order");
    if (error) {
      console.error("[FONNTE] Gagal membaca payment_methods:", error.message);
      return [];
    }
    return (data || []).map((row) => paymentInstructionFrom(row)).filter((item) => item.type === "bank");
  } catch (error) {
    console.error("[FONNTE] Gagal menyiapkan rekening invoice:", error);
    return [];
  }
}

/** Kirim invoice ke WA pembeli. Tidak pernah melempar error (kontrak modul ini). */
export async function notifyCustomerInvoice(invoice: InvoiceNotification, onGagal?: OnGagal): Promise<boolean> {
  const banks = invoice.paid ? [] : await activeBankInstructions();
  const bawaan = buildInvoiceMessage(invoice, banks);
  return sendToCustomer(
    invoice.customerWhatsapp,
    (await buildNotifikasi("invoice-belum-lunas", bawaan, {
      nama: greetingName(invoice.customerName),
      nomor: invoice.orderNumber,
      daftar_produk: invoice.items.map(invoiceItemLine).join("\n"),
      subtotal: rupiahRapat(invoice.subtotal),
      ongkir: rupiahRapat(Number(invoice.shippingCost) || 0),
      diskon: rupiahRapat(Number(invoice.discount) || 0),
      total: rupiahRapat(invoice.total),
      status: invoice.paid ? "LUNAS" : "Belum Lunas",
      blok_rekening: banks
        .map((bank) =>
          [
            `*Pembayaran ${(bank.bankName || bank.label || "Transfer Bank").toUpperCase()}*`,
            bank.accountNumber || "",
            bank.accountName ? `a.n. ${bank.accountName}` : "",
            bank.accountInfo || "",
          ]
            .filter(Boolean)
            .join("\n"),
        )
        .join("\n\n"),
    })) + withFooter(invoice.footer),
    { onGagal },
  );
}

/* ── Template mentah (placeholder) untuk editor di panel Pengaturan ── */

/** Nilai placeholder yang dipakai sebagai "data" saat menyusun template mentah. */
function tpl(nama: string): string {
  return `{${nama}}`;
}

/** Ganti nilai contoh dengan penandanya (nilai terpanjang lebih dulu supaya tidak saling menimpa). */
function gantiDenganPenanda(teks: string, peta: Record<string, string>): string {
  let hasil = teks;
  for (const [nilai, penanda] of Object.entries(peta).sort((a, b) => b[0].length - a[0].length)) {
    if (!nilai) continue;
    hasil = hasil.split(nilai).join(penanda);
  }
  return hasil;
}

const blokRekening = (bank: PaymentInstruction): string =>
  [
    `*Pembayaran ${(bank.bankName || bank.label || "Transfer Bank").toUpperCase()}*`,
    bank.accountNumber || "",
    bank.accountName ? `a.n. ${bank.accountName}` : "",
    bank.accountInfo || "",
  ]
    .filter(Boolean)
    .join("\n");

/**
 * Template MENTAH (placeholder, bukan data contoh) untuk tiap notifikasi — dipakai panel
 * Pengaturan sebagai isi awal editor. Disusun dari penyusun pesan yang SAMA dengan yang
 * mengirim, jadi teks dan penandanya tidak mungkin beda dengan yang benar-benar dikirim.
 */
export function templateBawaanNotifikasi(): Record<string, string> {
  const p = tpl;
  const hasil: Record<string, string> = {};

  const pesananAdmin = buildNewOrderMessage({
    orderNumber: p("nomor"),
    customerName: p("nama"),
    customerWhatsapp: p("wa"),
    total: 567000,
    paymentType: p("pembayaran"),
    items: SAMPEL_ITEM,
    shippingCity: "MANGGALA, KOTA MAKASSAR",
    source: "Website",
  });
  hasil["pesanan-baru-admin"] = gantiDenganPenanda(pesananAdmin, {
    [whatsAppItemLinesWithPrice(SAMPEL_ITEM)]: p("daftar_produk"),
    ["Tujuan: MANGGALA, KOTA MAKASSAR\nSumber: Website"]: p("info_tambahan"),
    [`${SITE_URL}/admin?panel=orders`]: p("tautan_admin"),
    [rupiah(567000)]: p("total"),
  });

  const diterima = buildCustomerOrderMessage({
    orderNumber: p("nomor"),
    customerName: p("nama"),
    customerWhatsapp: p("wa"),
    items: SAMPEL_ITEM,
    total: 567000,
    paymentMethod: SAMPEL_BANK,
  });
  hasil["pesanan-diterima"] = gantiDenganPenanda(diterima, {
    [whatsAppItemLines(SAMPEL_ITEM)]: p("daftar_produk"),
    [paymentInstructionBlock(SAMPEL_BANK, null).join("\n")]: p("instruksi_pembayaran"),
    [rupiah(567000)]: p("total"),
  });

  const invoice = buildInvoiceMessage(
    {
      orderNumber: p("nomor"),
      customerName: p("nama"),
      customerWhatsapp: p("wa"),
      items: SAMPEL_ITEM,
      subtotal: 567000,
      discount: 0,
      shippingCost: 22000,
      total: 589000,
      paid: false,
    },
    [SAMPEL_BANK],
  );
  hasil["invoice-belum-lunas"] = gantiDenganPenanda(invoice, {
    [SAMPEL_ITEM.map(invoiceItemLine).join("\n")]: p("daftar_produk"),
    [blokRekening(SAMPEL_BANK)]: p("blok_rekening"),
    [rupiahRapat(567000)]: p("subtotal"),
    [rupiahRapat(22000)]: p("ongkir"),
    [rupiahRapat(589000)]: p("total"),
    ["Belum Lunas"]: p("status"),
  });

  const dibayar = buildOrderPaidMessage({
    orderNumber: p("nomor"),
    customerName: p("nama"),
    customerWhatsapp: p("wa"),
    total: 589000,
  });
  hasil["pembayaran-diterima"] = gantiDenganPenanda(dibayar, {
    [rupiah(589000)]: p("total"),
  });

  const preorderDibayar = buildPreorderPaidMessage({
    orderNumber: p("nomor"),
    customerName: p("nama"),
    customerWhatsapp: p("wa"),
    items: SAMPEL_ITEM,
    total: 589000,
    estimate: p("estimasi"),
  });
  hasil["pre-order-dibayar"] = gantiDenganPenanda(preorderDibayar, {
    [whatsAppItemLines(SAMPEL_ITEM)]: p("daftar_produk"),
    [rupiah(589000)]: p("total"),
  });

  const preorder = buildPreorderCreatedMessage({
    orderNumber: p("nomor"),
    customerName: p("nama"),
    customerWhatsapp: p("wa"),
    items: SAMPEL_ITEM,
    estimate: p("estimasi"),
  });
  hasil["pre-order-dicatat"] = gantiDenganPenanda(preorder, {
    [whatsAppItemLines(SAMPEL_ITEM)]: p("daftar_produk"),
  });

  // Nilai contoh sengaja tidak sama (total, DP, sisa) supaya tiap nilai punya penandanya sendiri.
  const preorderDp = buildPreorderDpCreatedMessage({
    orderNumber: p("nomor"),
    customerName: p("nama"),
    customerWhatsapp: p("wa"),
    items: SAMPEL_ITEM,
    estimate: p("estimasi"),
    dp: { total: 607000, amount: 300000, balance: 307000 },
  });
  hasil["pre-order-dp-dicatat"] = gantiDenganPenanda(preorderDp, {
    [whatsAppItemLines(SAMPEL_ITEM)]: p("daftar_produk"),
    [rupiah(607000)]: p("total"),
    [rupiah(300000)]: p("dp"),
    [rupiah(307000)]: p("sisa"),
  });

  const reminder = buildPaymentReminderMessage({
    orderNumber: p("nomor"),
    customerName: p("nama"),
    customerWhatsapp: p("wa"),
    total: 338000,
    paymentMethod: SAMPEL_BANK,
  });
  hasil["pengingat-bayar"] = gantiDenganPenanda(reminder, {
    [paymentInstructionBlock(SAMPEL_BANK, null).join("\n")]: p("instruksi_pembayaran"),
    [rupiah(338000)]: p("total"),
  });

  const dikirim = buildOrderShippedMessage({
    orderNumber: p("nomor"),
    customerName: p("nama"),
    customerWhatsapp: p("wa"),
    awbNo: p("resi"),
  });
  hasil["pesanan-dikirim"] = dikirim;

  // Tautan ulasan ditampilkan sebagai penanda `{tautan_ulasan}` (bukan URL mentah) supaya
  // admin bisa memindahkan/menghapusnya dari editor template.
  hasil["pesanan-sampai"] = gantiDenganPenanda(
    buildOrderDeliveredMessage({
      orderNumber: p("nomor"),
      customerName: p("nama"),
      customerWhatsapp: p("wa"),
    }),
    { [`${SITE_URL}/id/akun/ulasan`]: p("tautan_ulasan") },
  );

  hasil["pesanan-dikirim-gosend"] = gantiDenganPenanda(
    buildGosendShippedMessage({
      orderNumber: p("nomor"),
      customerName: p("nama"),
      customerWhatsapp: p("wa"),
      shippingMethod: GOSEND_SAMAQU,
    }),
    { [gosendDriverInfo(GOSEND_SAMAQU, greetingName(p("nama")))]: p("info_driver") },
  );

  hasil["pesanan-sampai-gosend"] = gantiDenganPenanda(
    buildGosendDeliveredMessage({
      orderNumber: p("nomor"),
      customerName: p("nama"),
      customerWhatsapp: p("wa"),
    }),
    { [`${SITE_URL}/id/akun/ulasan`]: p("tautan_ulasan") },
  );

  hasil["pengingat-ulasan"] = gantiDenganPenanda(
    buildReviewReminderMessage({
      orderNumber: p("nomor"),
      customerName: p("nama"),
      customerWhatsapp: p("wa"),
    }),
    { [`${SITE_URL}/id/akun/ulasan`]: p("tautan_ulasan") },
  );

  hasil["pesanan-dibatalkan-pembeli"] = buildOrderCancelledMessage({
    orderNumber: p("nomor"),
    customerName: p("nama"),
    customerWhatsapp: p("wa"),
    reason: p("alasan"),
  });

  hasil["pesanan-dibatalkan-admin"] = buildAdminOrderCancelledMessage({
    orderNumber: p("nomor"),
    customerName: p("nama"),
    reason: p("alasan"),
  });

  // Notifikasi yang belum dikirim sistem: format usulannya sudah berbentuk penanda.
  hasil["nota-transaksi-lunas"] = [
    "USULAN FORMAT (belum jalan):",
    "",
    "Halo {nama},",
    "",
    "Pesanan {nomor} sudah kami catat dan berstatus LUNAS.",
    "",
    "{daftar_produk}",
    "",
    "*TOTAL: {total}*",
    "",
    "Terima kasih sudah berbelanja di SAMAQU.",
  ].join("\n");

  // Jaring pengaman: nilai contoh yang belum tergantikan (mis. karena format teks berbeda)
  // diganti penandanya juga, supaya editor TIDAK PERNAH menampilkan data contoh.
  const jaringPengaman: Record<string, string> = {
    "Contoh Pembeli": "{nama}",
    "Contoh Nama Pemilik Rekening": "{nama_rekening}",
    "Contoh": "{nama}",
    "SMQ-20261017-000": "{nomor}",
    "08123456789": "{wa}",
    "JP0000000000": "{resi}",
    "Rp 567.000": "{total}",
    "Rp 589.000": "{total}",
    "Rp 338.000": "{total}",
    "Rp567.000": "{subtotal}",
    "Rp589.000": "{total}",
    "Rp22.000": "{ongkir}",
    "MANGGALA, KOTA MAKASSAR": "{tujuan}",
    "Transfer Bank (BSI)": "{pembayaran}",
    "0000000000": "{nomor_rekening}",
    "Belum dibayar 24 jam": "{alasan}",
    "Belum Lunas": "{status}",
  };
  for (const key of Object.keys(hasil)) {
    hasil[key] = gantiDenganPenanda(hasil[key], jaringPengaman);
  }
  hasil["open-order-dibuka"] = REMINDER_TEMPLATE;

  return hasil;
}

/* ── Katalog notifikasi (dibaca panel Pengaturan admin supaya semua pesan kelihatan) ── */

export type NotifikasiInfo = {
  key: string;
  label: string;
  /** Siapa penerimanya: pembeli atau admin toko. */
  ke: "Pembeli" | "Admin";
  /** Kapan pesan ini benar-benar dikirim (termasuk pintu masuknya: website, Open Order, atau transaksi manual). */
  kapan: string;
  /** Contoh isi pesan (data karangan) untuk pratinjau di panel. */
  isi: string;
  /** `false` = belum dikirim oleh sistem (masih rencana) — supaya jelas mana yang sudah jalan. */
  aktif: boolean;
};

/** Data karangan untuk pratinjau — TIDAK pernah dipakai untuk mengirim pesan sungguhan. */
const SAMPEL_BANK: PaymentInstruction = {
  label: "Transfer Bank (BSI)",
  type: "bank",
  bankName: "BSI",
  accountName: "Contoh Nama Pemilik Rekening",
  accountNumber: "0000000000",
  accountInfo: null,
  instructions: null,
};

const SAMPEL_ITEM: NewOrderNotificationItem[] = [
  { name: "Thobe Soft Grey", series: "Jiharkah", kain: "A-02", color: "default", size: "L", quantity: 1, price: 389000 },
  { name: "Cover Hanger", color: "Hanger saja", size: "ALL SIZE", quantity: 2, price: 89000 },
];

/**
 * Daftar SEMUA notifikasi WhatsApp yang dikirim aplikasi, lengkap dengan pratinjau isinya.
 * Satu sumber: kalau template di atas berubah, pratinjau di panel Pengaturan ikut berubah —
 * jadi tidak ada notifikasi "hantu" yang jalan tanpa kelihatan di UI.
 */
export function katalogNotifikasi(): NotifikasiInfo[] {
  const pembeli = { orderNumber: "SMQ-20261017-000", customerName: "Contoh Pembeli", customerWhatsapp: "08123456789" };
  return [
    {
      key: "pesanan-baru-admin",
      label: "Pesanan baru",
      ke: "Admin",
      aktif: true,
      kapan: "Pesanan masuk dari checkout website atau Open Order",
      isi: buildNewOrderMessage({
        ...pembeli,
        total: 567000,
        paymentType: "Transfer Bank (BSI)",
        items: SAMPEL_ITEM,
        shippingCity: "MANGGALA, KOTA MAKASSAR",
        source: "Website",
      }),
    },
    {
      key: "pesanan-diterima",
      label: "Pesanan diterima + instruksi bayar",
      ke: "Pembeli",
      aktif: true,
      kapan: "Begitu pembeli selesai checkout (website atau Open Order)",
      isi: buildCustomerOrderMessage({ ...pembeli, items: SAMPEL_ITEM, total: 567000, paymentMethod: SAMPEL_BANK }),
    },
    {
      key: "invoice-belum-lunas",
      label: "Invoice pesanan belum lunas",
      ke: "Pembeli",
      aktif: true,
      kapan: 'Transaksi manual yang diinput admin/ops disimpan dengan status "Belum Lunas"',
      isi: buildInvoiceMessage(
        {
          ...pembeli,
          items: SAMPEL_ITEM,
          subtotal: 567000,
          discount: 0,
          shippingCost: 22000,
          total: 589000,
          paid: false,
        },
        [SAMPEL_BANK],
      ),
    },
    {
      key: "nota-transaksi-lunas",
      label: "Nota transaksi manual (Lunas)",
      ke: "Pembeli",
      aktif: false,
      kapan:
        "BELUM AKTIF. Sekarang transaksi manual yang Lunas tidak mengirim pesan apa pun ke pembeli — hanya transaksi Belum Lunas yang dapat invoice.",
      isi: [
        "USULAN FORMAT (belum jalan):",
        "",
        "Halo Ka {nama depan},",
        "",
        "Pesanan {nomor pesanan} sudah kami catat dan berstatus LUNAS.",
        "",
        "{nama produk} {series} {warna} {kain} size {ukuran} x{qty} — Rp{total baris}",
        "Subtotal: Rp{subtotal}",
        "Ongkir: Rp{ongkir}",
        "*TOTAL: Rp{total}*",
        "",
        "Terima kasih sudah berbelanja di SAMAQU.",
      ].join("\n"),
    },
    {
      key: "pembayaran-diterima",
      label: "Pembayaran diterima",
      ke: "Pembeli",
      aktif: true,
      kapan: "Setelah pembayaran terverifikasi (webhook Mayar atau verifikasi admin)",
      isi: buildOrderPaidMessage({ ...pembeli, total: 589000 }),
    },
    {
      key: "pre-order-dibayar",
      label: "Pembayaran pre-order diterima (website)",
      ke: "Pembeli",
      aktif: true,
      kapan: "Setelah pembayaran pre-order dari website terverifikasi (webhook Mayar atau verifikasi admin). Menggantikan \"Pembayaran diterima\" khusus pre-order",
      isi: buildPreorderPaidMessage({ ...pembeli, items: SAMPEL_ITEM, total: 589000, estimate: "21 hari" }),
    },
    {
      key: "pre-order-dicatat",
      label: "Pre-order dicatat",
      ke: "Pembeli",
      aktif: true,
      kapan: "Admin mencatat pre-order (sudah Lunas) di menu Transaksi atau Pre-Order; dikirim sekali",
      isi: buildPreorderCreatedMessage({ ...pembeli, items: SAMPEL_ITEM, estimate: "21 hari" }),
    },
    {
      key: "pre-order-dp-dicatat",
      label: "Pre-order dicatat (DP)",
      ke: "Pembeli",
      aktif: true,
      kapan: "Admin mencatat pre-order dengan DP di menu Transaksi atau Pre-Order; dikirim sekali. Menyebut DP yang diterima dan sisa pembayaran",
      isi: buildPreorderDpCreatedMessage({
        ...pembeli,
        items: SAMPEL_ITEM,
        estimate: "21 hari",
        dp: { total: 607000, amount: 303500, balance: 303500 },
      }),
    },
    {
      key: "pengingat-bayar",
      label: "Pengingat pembayaran",
      ke: "Pembeli",
      aktif: true,
      kapan: "20–23 jam setelah pesanan website/Open Order dibuat, maksimal sekali (cron auto-cancel)",
      isi: buildPaymentReminderMessage({ ...pembeli, total: 338000, paymentMethod: SAMPEL_BANK }),
    },
    {
      key: "pesanan-dikirim",
      label: "Pesanan dikirim + nomor resi",
      ke: "Pembeli",
      aktif: true,
      kapan: "Saat resi J&T terbit atau status pesanan naik ke dikirim",
      isi: buildOrderShippedMessage({ ...pembeli, awbNo: "JP0000000000" }),
    },
    {
      key: "pesanan-sampai",
      label: "Pesanan sampai",
      ke: "Pembeli",
      aktif: true,
      kapan: "Saat tracking J&T menandai paket terkirim",
      isi: buildOrderDeliveredMessage({ ...pembeli }),
    },
    {
      key: "pesanan-dikirim-gosend",
      label: "Pesanan dikirim lewat GoSend",
      ke: "Pembeli",
      aktif: true,
      kapan: "Saat admin menekan Tandai Dikirim pada pesanan GoSend (tanpa nomor resi; penanda {info_driver} berbeda untuk GoSend SAMAQU dan GoSend Customer)",
      isi: buildGosendShippedMessage({ ...pembeli, shippingMethod: GOSEND_SAMAQU }),
    },
    {
      key: "pesanan-sampai-gosend",
      label: "Pesanan sampai (GoSend)",
      ke: "Pembeli",
      aktif: true,
      kapan: "Saat admin menekan Tandai Selesai pada pesanan GoSend",
      isi: buildGosendDeliveredMessage({ ...pembeli }),
    },
    {
      key: "open-order-dibuka",
      label: "Open Order dibuka",
      ke: "Pembeli",
      aktif: true,
      kapan: 'Saat Open Order dibuka, ke nomor yang mendaftar lewat "Kabari saya" (jam 08.00-22.00 WIB, bertahap)',
      isi: tidyMessage(isiVariabel(REMINDER_TEMPLATE, reminderVariables(30000, "Minggu, 29 November jam 23.59"))),
    },
    {
      key: "pengingat-ulasan",
      label: "Pengingat ulasan",
      ke: "Pembeli",
      aktif: true,
      kapan: "2 hari setelah paket diterima (status selesai), sekali saja, kalau belum ada ulasan",
      isi: buildReviewReminderMessage({ ...pembeli }),
    },
    {
      key: "pesanan-dibatalkan-pembeli",
      label: "Pesanan dibatalkan",
      ke: "Pembeli",
      aktif: true,
      kapan: "Saat pesanan dibatalkan (pembeli, admin, atau cron)",
      isi: buildOrderCancelledMessage({ ...pembeli, reason: "Belum dibayar 24 jam" }),
    },
    {
      key: "pesanan-dibatalkan-admin",
      label: "Pesanan dibatalkan (pemberitahuan internal)",
      ke: "Admin",
      aktif: true,
      kapan: "Saat pesanan dibatalkan",
      isi: buildAdminOrderCancelledMessage({ orderNumber: pembeli.orderNumber, customerName: pembeli.customerName, reason: "Belum dibayar 24 jam" }),
    },
  ];
}
