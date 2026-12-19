/**
 * Pre-Order (PO) — aturan bersama, MURNI (tanpa I/O), dipakai server dan layar.
 *
 * Konsep (lihat supabase/migrations/20261115_preorder_flags.sql):
 *  - PO = baris `orders` biasa + penanda `is_preorder`. Bukan tabel/status baru.
 *  - Selama `preorder_ready_at` kosong, PO "menunggu stok": stok TIDAK dipotong
 *    (`stock_reserved = false`), belum boleh dibuatkan resi, dan tidak masuk antrean packing.
 *  - Saat barang datang admin menandai ready: stok dipotong lalu `preorder_ready_at` terisi, dan
 *    sejak itu PO mengikuti alur pesanan reguler.
 *  - PO wajib Lunas atau DP 50% saat dicatat (bagian "DP" di bawah), tidak bisa dibatalkan ke customer; admin hanya boleh membatalkan
 *    dengan alasan wajib (tercatat di `orders.cancel_reason`).
 */

/** Hari kalender sejak pesanan dicatat. */
export const PREORDER_PRODUCTION_DAYS = 14;
export const PREORDER_CUSTOMER_DAYS = 21;
export const PREORDER_DEFAULT_ESTIMATE = "21 hari";

/** "YYYY-MM-DD" + n hari; "" kalau tanggalnya tidak sah. */
export function addDaysToDate(date: string, days: number): string {
  const ms = Date.parse(`${String(date).slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(ms) ? "" : new Date(ms + days * 86400000).toISOString().slice(0, 10);
}
const ESTIMATE_MAX_LENGTH = 60;

/** Kolom minimum untuk mengenali PO dari baris `orders`. */
export interface PreorderFlags {
  is_preorder?: boolean | null;
  preorder_ready_at?: string | null;
  status?: string | null;
}

/** Pesanan ini pre-order (menunggu stok ataupun sudah ready). */
export function isPreorder(order?: PreorderFlags | null): boolean {
  return order?.is_preorder === true;
}

/** PO yang masih menunggu stok: belum ready dan belum dibatalkan. */
export function isPreorderWaiting(order?: PreorderFlags | null): boolean {
  return isPreorder(order) && !order?.preorder_ready_at && String(order?.status || "") !== "dibatalkan";
}

export const PREORDER_NOT_READY_MESSAGE =
  "Pesanan pre-order ini masih menunggu stok. Tandai \"Stok sudah ready\" dulu sebelum membuat resi atau mengubah status pengiriman.";

export const PREORDER_MUST_BE_PAID_MESSAGE =
  "Pre-order wajib Lunas atau DP saat dicatat (customer transfer dulu). Pilih Lunas atau DP.";

/* ── DP (uang muka) ─────────────────────────────────────────────────────────────
 * PO boleh dicatat dengan DP (bawaan 50% dari total, nominalnya boleh diisi admin sendiri; pilihan lain: Lunas penuh).
 *  - `orders.preorder_dp_amount` = nominal DP yang diterima (null = PO Lunas penuh / bukan PO).
 *  - `orders.preorder_settled_at` = waktu admin mencatat pelunasan sisa (null = sisa belum dibayar).
 *  - Status pesanan TETAP `diproses` + `payment_status = "paid"` (DP sudah masuk), jadi omset dan
 *    laporan lama tidak berubah: omset = total pesanan saat dicatat. Yang membedakan hanya dua
 *    kolom di atas. Sisa tagihan = total - DP, sampai pelunasan dicatat.
 *  - Selama sisa belum lunas: resi/kirim/GoSend diblokir (server + layar). "Stok sudah ready"
 *    tetap boleh ditekan.
 *  - Uang tidak diurus sistem: kalau PO ber-DP dibatalkan, pengembalian DP dilakukan manual di
 *    luar sistem (dialog batal memberi peringatan). */

/** Persen DP bawaan (saat admin tidak mengisi nominal sendiri). Satu angka di satu tempat; UI dan server memakai fungsi di bawah. */
export const PREORDER_DP_PERCENT = 50;

/** Kolom minimum untuk membaca status DP dari baris `orders`. */
export interface PreorderDpFlags extends PreorderFlags {
  total?: number | string | null;
  preorder_dp_amount?: number | string | null;
  preorder_settled_at?: string | null;
}

/** Nominal DP untuk satu total: 50% dibulatkan ke rupiah penuh. Total tidak valid/<= 0 menghasilkan 0. */
export function preorderDpFor(total: unknown): number {
  const value = Math.round(Number(total) || 0);
  if (value <= 0) return 0;
  return Math.round((value * PREORDER_DP_PERCENT) / 100);
}

export type PreorderDpResult = { ok: true; value: number } | { ok: false; error: string };

/**
 * Nominal DP yang akan disimpan. Satu sumber untuk server (yang menentukan) dan form (pratinjau/validasi).
 * `raw` kosong (undefined/null/"") = pakai bawaan 50% dari total; selain itu harus angka rupiah bulat > 0.
 * DP wajib LEBIH KECIL dari total: DP sama dengan total berarti Lunas, dan sisa 0 tidak bisa dicatat pelunasan.
 */
export function parsePreorderDpAmount(raw: unknown, total: unknown): PreorderDpResult {
  const totalInt = Math.round(Number(total) || 0);
  if (totalInt <= 0) return { ok: false, error: "Total pesanan belum terisi, DP belum bisa dihitung." };
  const empty = raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "");
  let value: number;
  if (empty) {
    value = preorderDpFor(totalInt);
  } else if (typeof raw === "number" ? Number.isInteger(raw) : typeof raw === "string" && /^\d+$/.test(raw.trim())) {
    value = Number(raw);
  } else {
    return { ok: false, error: "Nominal DP harus berupa angka rupiah bulat, tanpa koma atau huruf." };
  }
  if (!Number.isSafeInteger(value) || value <= 0) return { ok: false, error: "Nominal DP harus lebih dari Rp 0." };
  if (value >= totalInt) {
    return {
      ok: false,
      error: `DP harus lebih kecil dari total pesanan (Rp ${totalInt.toLocaleString("id-ID")}). Kalau customer bayar penuh, pilih Lunas.`,
    };
  }
  return { ok: true, value };
}

/**
 * Nominal DP BARU saat admin mengoreksi DP PO yang sisanya belum lunas. Beda dengan `parsePreorderDpAmount`:
 * kosong TIDAK berarti "pakai 50%" (koreksi harus sengaja), dan nominal yang sama dengan yang tersimpan ditolak.
 */
export function parseEditedPreorderDp(raw: unknown, total: unknown, current: unknown): PreorderDpResult {
  const empty = raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "");
  if (empty) return { ok: false, error: "Isi nominal DP yang benar." };
  const parsed = parsePreorderDpAmount(raw, total);
  if (!parsed.ok) return parsed;
  if (parsed.value === Math.round(Number(current) || 0)) return { ok: false, error: "Nominal DP sama dengan yang sudah tersimpan." };
  return parsed;
}

/** PO ini dicatat dengan DP (bukan Lunas penuh): ada nominal DP yang tersimpan. */
export function hasPreorderDp(order?: PreorderDpFlags | null): boolean {
  return isPreorder(order) && (Number(order?.preorder_dp_amount) || 0) > 0;
}

/** PO ber-DP yang sisanya BELUM dilunasi dan belum dibatalkan. */
export function isPreorderDpPending(order?: PreorderDpFlags | null): boolean {
  return hasPreorderDp(order) && !order?.preorder_settled_at && String(order?.status || "") !== "dibatalkan";
}

/** Sisa tagihan (rupiah): total - DP selama belum lunas, 0 kalau sudah lunas/bukan PO ber-DP. */
export function preorderBalanceDue(order?: PreorderDpFlags | null): number {
  if (!isPreorderDpPending(order)) return 0;
  return Math.max(0, Math.round(Number(order?.total) || 0) - Math.round(Number(order?.preorder_dp_amount) || 0));
}

const rupiahText = (value: number) => `Rp ${Math.round(value).toLocaleString("id-ID")}`;

/** Pesan penolakan server untuk resi/kirim saat sisa DP belum dibayar. */
export function preorderUnsettledMessage(order?: PreorderDpFlags | null): string {
  return `Pre-order ini baru DP. Sisa ${rupiahText(preorderBalanceDue(order))} belum dibayar. Catat pelunasan dulu di menu Pre-Order sebelum membuat resi atau mengirim.`;
}

/** Label singkat DP di tabel/drawer: "DP" sampai lunas (nominalnya bebas, jadi tanpa persen). Null = bukan PO ber-DP atau sudah lunas. */
export function preorderDpLabel(order?: PreorderDpFlags | null): string | null {
  return isPreorderDpPending(order) ? "DP" : null;
}

/** Estimasi untuk customer: teks bebas pendek; kosong → bawaan "21 hari". */
export function normalizePreorderEstimate(value: unknown): string {
  const text = String(value ?? "").replace(/\s+/g, " ").trim().slice(0, ESTIMATE_MAX_LENGTH);
  return text || PREORDER_DEFAULT_ESTIMATE;
}

/* ── Deadline (tanggal barang harus siap untuk produksi) ────────────────────
 * Wajib diisi saat PO dicatat (beda dari `preorder_estimate` yang teks bebas dan boleh kosong).
 * Dipakai PDF "Export PDF Produksi" per pesanan dan form Transaksi/Pre-Order. */

export const PREORDER_DEADLINE_REQUIRED_MESSAGE = "Tanggal deadline wajib diisi untuk pre-order.";
export const PREORDER_DEADLINE_INVALID_MESSAGE = "Tanggal deadline tidak valid.";

/** Format "YYYY-MM-DD" valid (tanggal kalender nyata, bukan sekadar cocok pola). */
export function isValidPreorderDeadline(value: unknown): value is string {
  const text = String(value ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const d = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === text;
}

export type PreorderDeadlineResult = { ok: true; value: string } | { ok: false; error: string };

/** Validasi deadline PO: wajib diisi dan harus tanggal kalender yang sah. */
export function parsePreorderDeadline(value: unknown): PreorderDeadlineResult {
  const text = String(value ?? "").trim();
  if (!text) return { ok: false, error: PREORDER_DEADLINE_REQUIRED_MESSAGE };
  if (!isValidPreorderDeadline(text)) return { ok: false, error: PREORDER_DEADLINE_INVALID_MESSAGE };
  return { ok: true, value: text };
}

/* ── Pembatalan: alasan wajib ──────────────────────────────────────────────── */

export const PREORDER_CANCEL_REASONS = [
  { key: "salah_input", label: "Salah input" },
  { key: "duplikat", label: "Pesanan dobel" },
  { key: "data_uji", label: "Data uji" },
  { key: "lainnya", label: "Lainnya" },
] as const;

export type PreorderCancelReasonKey = (typeof PREORDER_CANCEL_REASONS)[number]["key"];

/** Awalan teks alasan batal PO; dipakai penjaga pusat untuk mengenali pembatalan yang sah. */
export const PREORDER_CANCEL_PREFIX = "Pre-order dibatalkan:";

/** Alasan batal ini berasal dari `parsePreorderCancelReason` (bukan teks bawaan pemanggil lain). */
export function isPreorderCancelRemark(remark: unknown): boolean {
  return String(remark ?? "").startsWith(PREORDER_CANCEL_PREFIX);
}

export const PREORDER_CANCEL_NEEDS_REASON_MESSAGE =
  "Pre-order tidak bisa dibatalkan tanpa alasan. Batalkan dari menu Transaksi/Pre-Order dengan memilih alasan.";

export type PreorderCancelReason =
  | { ok: true; key: PreorderCancelReasonKey; text: string }
  | { ok: false; error: string };

/**
 * Alasan batal/hapus PO. `reason` salah satu kunci di atas; "lainnya" wajib disertai catatan.
 * Teks hasilnya yang disimpan di `orders.cancel_reason` (dan terbaca di riwayat).
 */
export function parsePreorderCancelReason(input: { reason?: unknown; note?: unknown } | null | undefined): PreorderCancelReason {
  const key = String(input?.reason ?? "").trim();
  const note = String(input?.note ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  const found = PREORDER_CANCEL_REASONS.find((entry) => entry.key === key);
  if (!found) {
    return {
      ok: false,
      error:
        "Pre-order tidak bisa dibatalkan tanpa alasan. Pilih alasan: salah input, pesanan dobel, data uji, atau lainnya.",
    };
  }
  if (found.key === "lainnya" && note.length < 3) {
    return { ok: false, error: "Alasan \"Lainnya\" wajib diisi catatan singkat." };
  }
  return {
    ok: true,
    key: found.key,
    text: `${PREORDER_CANCEL_PREFIX} ${found.label}${note ? ` — ${note}` : ""}`,
  };
}

/* ── Stok: kebutuhan PO dan alokasi urut transfer (FIFO) ───────────────────── */

export interface PreorderLine {
  product_id: string;
  color?: string | null;
  size?: string | null;
  quantity: number;
}

export interface PreorderPlanOrder {
  id: string;
  order_number: string;
  created_at: string;
  items: PreorderLine[];
}

/** Kunci varian yang sama dengan pembacaan stok (`color` kosong = "default", size huruf besar). */
export function variantKey(line: { product_id: unknown; color?: unknown; size?: unknown }): string {
  const color = String(line.color ?? "").trim() || "default";
  const size = String(line.size ?? "").trim().toUpperCase();
  return `${String(line.product_id ?? "").trim()}||${color}||${size}`;
}

/** Baris yang punya stok: layanan (mis. jasa potong panjang) dan baris tanpa ukuran dilewati. */
function stocked(line: PreorderLine, isService?: (line: PreorderLine) => boolean): boolean {
  if (!String(line.product_id || "").trim()) return false;
  if (!String(line.size || "").trim()) return false;
  if (Number(line.quantity) <= 0) return false;
  return !(isService && isService(line));
}

/** Kebutuhan satu pesanan per varian (baris varian yang sama dijumlahkan). */
export function preorderNeeds(order: PreorderPlanOrder, isService?: (line: PreorderLine) => boolean): Map<string, number> {
  const needs = new Map<string, number>();
  for (const line of order.items || []) {
    if (!stocked(line, isService)) continue;
    const key = variantKey(line);
    needs.set(key, (needs.get(key) || 0) + Math.round(Number(line.quantity) || 0));
  }
  return needs;
}

export interface PreorderShortage {
  key: string;
  need: number;
  have: number;
}

export interface PreorderPlan {
  /** Pesanan yang stoknya cukup, urut siapa transfer duluan. */
  ready: PreorderPlanOrder[];
  /** Pesanan yang dilewati karena stoknya belum cukup (tidak menghalangi pesanan lain). */
  skipped: { order: PreorderPlanOrder; short: PreorderShortage[] }[];
}

/**
 * Susun pesanan mana yang bisa diproses dengan stok yang ada, urut `created_at` (siapa transfer
 * duluan). Pesanan yang stoknya belum cukup DILEWATI tanpa menghalangi pesanan sesudahnya.
 * Satu pesanan diproses seluruhnya atau tidak sama sekali (semua item dikirim bersamaan).
 * `stock` tidak diubah; alokasi dihitung di salinan.
 */
export function planPreorderReady(
  orders: PreorderPlanOrder[],
  stock: Map<string, number>,
  isService?: (line: PreorderLine) => boolean,
): PreorderPlan {
  const remaining = new Map(stock);
  const sorted = [...orders].sort(
    (a, b) => String(a.created_at).localeCompare(String(b.created_at)) || String(a.order_number).localeCompare(String(b.order_number)),
  );
  const plan: PreorderPlan = { ready: [], skipped: [] };
  for (const order of sorted) {
    const needs = preorderNeeds(order, isService);
    if (needs.size === 0) {
      // Tanpa barang bersetok (hanya layanan): tidak ada yang ditunggu.
      plan.ready.push(order);
      continue;
    }
    const short: PreorderShortage[] = [];
    for (const [key, need] of needs) {
      const have = remaining.get(key) ?? 0;
      if (have < need) short.push({ key, need, have });
    }
    if (short.length > 0) {
      plan.skipped.push({ order, short });
      continue;
    }
    for (const [key, need] of needs) remaining.set(key, (remaining.get(key) ?? 0) - need);
    plan.ready.push(order);
  }
  return plan;
}

export interface PreorderDemandRow {
  key: string;
  product_id: string;
  color: string;
  size: string;
  /** Total qty yang dibutuhkan semua PO yang menunggu. */
  needed: number;
  /** Jumlah pesanan PO yang menunggu varian ini. */
  orders: number;
}

/** Ringkasan kebutuhan PO per produk/warna/ukuran (untuk spanduk Barang Masuk dan menu Pre-Order). */
export function preorderDemand(orders: PreorderPlanOrder[], isService?: (line: PreorderLine) => boolean): PreorderDemandRow[] {
  const rows = new Map<string, PreorderDemandRow>();
  for (const order of orders) {
    for (const [key, need] of preorderNeeds(order, isService)) {
      const [product_id, color, size] = key.split("||");
      const row = rows.get(key) || { key, product_id, color, size, needed: 0, orders: 0 };
      row.needed += need;
      row.orders += 1;
      rows.set(key, row);
    }
  }
  return [...rows.values()].sort((a, b) => b.needed - a.needed || a.key.localeCompare(b.key));
}

/* ── Pesanan campuran (ready-stock + PO dalam satu pesanan) ──────────────────────────────────
 * Penanda PO sekarang per BARIS (`order_items.is_preorder_item`), bukan per pesanan. Baris
 * `is_preorder_item = false` (ready) stoknya dipotong langsung saat dicatat seperti pesanan
 * biasa; baris `true` (PO) menunggu stok seperti sebelumnya. `orders.is_preorder` tetap jadi
 * saklar utama (menentukan apakah pesanan ini ikut antrean Pre-Order), tapi KEBUTUHAN stok dan
 * PDF produksi hanya menghitung baris yang `is_preorder_item = true`.
 *
 * Tahap awal: pesanan yang punya CAMPURAN (ada baris ready DAN baris PO) tidak bisa diubah daftar
 * barangnya — baris ready dikunci persis seperti apa adanya, supaya stok yang sudah kepotong untuk
 * baris itu tidak ikut berubah tanpa penyesuaian stok (fungsi edit PO tidak menyentuh stok sama
 * sekali). Baris PO dan field pesanan (alamat/catatan/deadline) tetap boleh diubah. */

export const PREORDER_MIXED_READY_LOCKED_MESSAGE =
  "Pesanan ini punya barang ready-stock. Barang ready tidak bisa diubah dari sini (batalkan pesanan untuk koreksi, atau catat pesanan baru). Barang PO dan data lain tetap boleh diubah.";

export const PREORDER_NEEDS_PO_ITEM_MESSAGE =
  "Minimal satu barang harus ditandai \"Stok kosong (PO)\" kalau mode Pre-Order dinyalakan. Kalau semua barang sudah ready, matikan toggle Pre-Order.";

export interface ReadyLineKey {
  product_id: unknown;
  color?: unknown;
  size?: unknown;
  quantity: unknown;
}

function readyLineSignature(line: ReadyLineKey): string {
  const product = String(line.product_id ?? "").trim();
  const color = String(line.color ?? "default").trim() || "default";
  const size = String(line.size ?? "").trim().toUpperCase();
  const qty = Math.round(Number(line.quantity) || 0);
  return `${product}||${color}||${size}||${qty}`;
}

/**
 * Baris ready (bukan PO) di pesanan campuran harus persis sama sebelum/sesudah edit — produk,
 * warna, ukuran, dan qty (bukan multiset berurutan, jadi urutan baris boleh beda). Harga TIDAK
 * ikut dibandingkan (harga tidak mempengaruhi stok, boleh dikoreksi).
 */
export function preorderReadyLinesUnchanged(oldLines: ReadyLineKey[], newLines: ReadyLineKey[]): boolean {
  const a = oldLines.map(readyLineSignature).sort();
  const b = newLines.map(readyLineSignature).sort();
  if (a.length !== b.length) return false;
  return a.every((value, index) => value === b[index]);
}

/** Selisih hari (tanggal WIB) menuju deadline: 0 = hari ini, negatif = terlambat. */
export function daysToDeadline(deadline: string, now: Date = new Date()): number {
  const today = new Date(now.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
  return Math.round((Date.parse(`${deadline.slice(0, 10)}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
}

export function deadlineText(days: number): string {
  return days > 0 ? `Sisa ${days} hari` : days === 0 ? "Hari ini" : `Terlambat ${-days} hari`;
}

/** Hari pengingat tim produksi: H-3, H-1, hari H, lalu tiap hari selama terlambat. */
export const isReminderDay = (days: number) => days === 3 || days === 1 || days <= 0;

export type DemandLine = {
  product_name: string;
  series?: string | null;
  color: string;
  size: string;
  needed: number;
  /** Stok efektif kolam stok baris ini. */
  stock: number;
  /** Kunci kolam stok: series yang berbagi stok punya kunci yang sama. */
  pool: string;
  poolProduct: string;
};

const SIZE_ORDER = ["XS", "S", "M", "L", "XL", "XXL", "3XL"];
const sizeRank = (s: string) => (SIZE_ORDER.indexOf(s) + 1 || SIZE_ORDER.length + 1);

/** Satu baris per produk+warna; series yang berbagi stok digabung dan stoknya dihitung sekali. */
export function groupDemand(lines: DemandLine[]) {
  const rows = new Map<string, { key: string; name: string; series: string[]; color: string; pools: Map<string, { size: string; need: number; stock: number }> }>();
  for (const line of lines) {
    const key = `${line.poolProduct}||${line.color}`;
    const row = rows.get(key) || { key, name: line.product_name, series: [] as string[], color: line.color, pools: new Map<string, { size: string; need: number; stock: number }>() };
    rows.set(key, row);
    if (line.series && !row.series.includes(line.series)) row.series.push(line.series);
    const cell = row.pools.get(line.pool) || { size: line.size, need: 0, stock: line.stock };
    cell.need += line.needed;
    row.pools.set(line.pool, cell);
  }
  const list = [...rows.values()].map(({ pools, ...row }) => {
    const cells = [...pools.values()]
      .map((c) => ({ ...c, short: Math.max(0, c.need - c.stock) }))
      .sort((a, b) => sizeRank(a.size) - sizeRank(b.size));
    return { ...row, cells, total: cells.reduce((n, c) => n + c.need, 0), short: cells.reduce((n, c) => n + c.short, 0) };
  });
  const sizes = [...new Set(list.flatMap((r) => r.cells.map((c) => c.size)))].sort((a, b) => sizeRank(a) - sizeRank(b));
  return { sizes, rows: list.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)) };
}
