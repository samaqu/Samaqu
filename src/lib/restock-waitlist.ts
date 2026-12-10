/**
 * Daftar tunggu restock (tabel `restock_waitlist` di database Academy; diisi bot atau admin).
 * Logika murni di sini supaya mudah diuji; I/O ada di route API dan cron.
 */

export type WaitRow = {
  id: string;
  created_at: string;
  nomor: string;
  nama: string | null;
  product_id: string;
  produk: string;
  warna: string | null;
  size: string;
  sumber: "bot" | "admin";
  status: "menunggu" | "dikabari" | "batal" | "kedaluwarsa";
  notified_at: string | null;
};

export const WAIT_EXPIRE_DAYS = 30;
/** Jam kirim notif (WIB), supaya customer tidak dikabari tengah malam. */
export const SEND_FROM_HOUR = 8;
export const SEND_UNTIL_HOUR = 21;

const effKey = (p: string, c: string | null | undefined, s: string) =>
  `${String(p).trim().toLowerCase()}|${String(c ?? "").trim().toLowerCase()}|${String(s).trim().toLowerCase()}`;

/**
 * Stok efektif satu baris tunggu: warna persis → warna "default" → (hanya kalau warna kosong) terbesar
 * dari semua warna produk itu. Warna terisi tapi tidak ada di produk = 0, supaya customer tidak dikabari
 * barang yang warnanya beda (mis. bot salah pasang product_id).
 */
export function stockFor(row: Pick<WaitRow, "product_id" | "warna" | "size">, stock: Map<string, number>): number {
  const exact = stock.get(effKey(row.product_id, row.warna, row.size));
  if (exact !== undefined) return exact;
  const def = stock.get(effKey(row.product_id, "default", row.size));
  if (def !== undefined) return def;
  if (String(row.warna ?? "").trim()) return 0;
  const prefix = `${row.product_id.trim().toLowerCase()}|`;
  const suffix = `|${row.size.trim().toLowerCase()}`;
  let best = 0;
  for (const [k, v] of stock) if (k.startsWith(prefix) && k.endsWith(suffix)) best = Math.max(best, v);
  return best;
}

/**
 * Siapa yang dikabari: yang mendaftar paling dulu, sebanyak stok yang ada (stok 2 = 2 orang pertama,
 * supaya yang lain tidak dikabari lalu kecewa). Sisanya tetap menunggu untuk restock berikutnya.
 */
export function pickToNotify(rows: WaitRow[], stock: Map<string, number>): WaitRow[] {
  const left = new Map<string, number>();
  const out: WaitRow[] = [];
  const waiting = rows.filter((r) => r.status === "menunggu").sort((a, b) => a.created_at.localeCompare(b.created_at));
  for (const row of waiting) {
    const key = effKey(row.product_id, row.warna, row.size);
    const remaining = left.has(key) ? (left.get(key) as number) : stockFor(row, stock);
    if (remaining >= 1) {
      out.push(row);
      left.set(key, remaining - 1);
    } else left.set(key, remaining);
  }
  return out;
}

export function isExpired(row: Pick<WaitRow, "created_at">, nowMs = Date.now()): boolean {
  const t = Date.parse(row.created_at);
  return Number.isFinite(t) && nowMs - t > WAIT_EXPIRE_DAYS * 86400000;
}

/** Jam WIB (0-23) dari epoch ms. */
export const wibHour = (nowMs = Date.now()) => new Date(nowMs + 7 * 3600000).getUTCHours();
export const inSendWindow = (nowMs = Date.now()) => wibHour(nowMs) >= SEND_FROM_HOUR && wibHour(nowMs) < SEND_UNTIL_HOUR;

export function restockMessage(row: Pick<WaitRow, "nama" | "produk" | "warna" | "size">): string {
  const sapa = row.nama ? `Halo Ka ${row.nama.split(/\s+/)[0]}, ada kabar baik nih!` : "Halo Ka, ada kabar baik nih!";
  const warna = String(row.warna ?? "").trim();
  // warna tidak ditempel lagi kalau sudah ada di nama produk (hindari "putih Putih")
  const pakaiWarna = warna && !row.produk.toLowerCase().includes(warna.toLowerCase());
  const barang = `${row.produk}${pakaiWarna ? ` ${warna}` : ""} size ${row.size}`;
  return (
    `${sapa}\n\n` +
    `Sesuai permintaan Ka sebelumnya, saya mau mengabari kalau ${barang} sudah tersedia kembali.\n\n` +
    "Kalau Ka masih berminat, boleh langsung kabari saya ya. Nanti saya bantu amankan stoknya sekaligus proses pesanannya.\n\n" +
    "Terima kasih sudah menunggu, Ka. Ditunggu kabarnya!"
  );
}

/* ───────────── akses tabel di database Academy (service role, hanya dari server) ───────────── */

function academyCfg() {
  const base = String(process.env.ACADEMY_SUPABASE_URL || "").replace(/\/+$/, "");
  const key = String(process.env.ACADEMY_SERVICE_ROLE_KEY || "");
  return base && key ? { base: `${base}/rest/v1`, key } : null;
}

export async function waitlistRest(path: string, init: RequestInit = {}): Promise<{ ok: boolean; status: number; json: any }> {
  const cfg = academyCfg();
  if (!cfg) return { ok: false, status: 503, json: { message: "ACADEMY_SUPABASE_URL / ACADEMY_SERVICE_ROLE_KEY belum diatur" } };
  const res = await fetch(`${cfg.base}/restock_waitlist${path}`, {
    ...init,
    headers: { apikey: cfg.key, Authorization: `Bearer ${cfg.key}`, "Content-Type": "application/json", Prefer: "return=representation", ...(init.headers || {}) },
  });
  const json = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, json };
}
