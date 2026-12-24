import { supabase } from "@/lib/supabase";
import type { JntInvoiceHeader, JntInvoiceResponse, JntUploadResult } from "@/lib/jnt-invoice";

/**
 * Shim data-layer untuk dashboard internal (/ops).
 *
 * Halaman /ops di-port apa adanya dari app Base44, jadi bentuk `base44.entities.X.*`
 * dipertahankan di sini dan diteruskan ke API internal kita (/api/ops/...) yang
 * membaca/menulis DB SAMAQU yang sama dengan website (satu sumber kebenaran).
 */

export const SIZES = ["XS", "S", "M", "L", "XL", "XXL"];

async function authHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function call<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: { "Content-Type": "application/json", ...(await authHeaders()) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    // Pesan tetap sama seperti dulu; `status`/`code`/`data` ditambahkan supaya pemanggil bisa
    // mengenali kasus khusus (mis. 409 `possible_duplicate` dari pengaman order dobel).
    const error = new Error((json as any)?.error || `Request gagal (${res.status})`) as Error & {
      status?: number;
      code?: string;
      data?: any;
    };
    error.status = res.status;
    error.code = (json as any)?.code;
    error.data = json;
    throw error;
  }
  return json as T;
}

async function fetchVariants(for_?: string): Promise<any[]> {
  const qs = for_ ? `?for=${encodeURIComponent(for_)}` : "";
  const json = await call<{ items: any[] }>("GET", `${VARIANTS}${qs}`);
  return json.items ?? [];
}

const LEADS = "/api/ops/leads";
const PRODUCTS = "/api/ops/products";
const JENIS_KAIN = "/api/ops/jenis-kain";
const VARIANTS = "/api/ops/product-variants";
const STOCK_IN = "/api/ops/stock-in";
const TRANSACTIONS = "/api/ops/transactions";
/** Menu Transaksi: daftar per pesanan + pencatatan transaksi manual. */
const TRANSAKSI = "/api/ops/transaksi";
/** Menu Pre-Order: ringkasan antrean PO + aksi "stok sudah ready". */
const PREORDER = "/api/ops/preorder";
/** Retur & Tukar Size (tabel returns/return_items). */
const RETURNS = "/api/ops/returns";
/** Buku alamat pelanggan (tabel `saved_addresses` yang sama dengan checkout website). */
const ALAMAT = "/api/ops/alamat";
/** Provinsi/kota/kecamatan dari dataset area J&T (untuk isian alamat). */
const WILAYAH = "/api/ops/wilayah";
/** Deteksi alamat dari teks yang ditempel (tombol "Isi otomatis" di drawer Transaksi). */
const ALAMAT_TEBAK = "/api/ops/alamat-tebak";
/** Sebaran pesanan per kota (menu Database Kota). */
const KOTA = "/api/ops/kota";
/** Cek ongkir J&T: berat dihitung di server, tarifnya dari /api/shipping/jnt-cost (checkout). */
const ONGKIR = "/api/ops/ongkir";
/** Menu Keuangan → Ongkir J&T: tagihan bulanan J&T vs ongkir yang dibayar customer. */
const ONGKIR_JNT = "/api/ops/ongkir-jnt";
/** Pra-cek pembuatan resi (baca data pesanan + kode area J&T; tidak memanggil J&T). */
const RESI_CHECK = "/api/ops/resi-check";
/**
 * Pembuatan resi J&T memakai route admin apa adanya (`PATCH /api/admin/orders` aksi `createJnt`)
 * — guard-nya `isOpsAdmin`, sama dengan route ops lain, jadi tidak perlu route kedua.
 */
const ADMIN_ORDERS = "/api/admin/orders";
/** Void resi J&T tanpa membatalkan pesanan (resi terbuat padahal paket diambil sendiri). */
const VOID_RESI = "/api/ops/void-resi";
const CUSTOMERS = "/api/ops/customers";
/** Trafik web dari pencatat sisi server (tabel `web_visits`) — bukan Web Analytics Vercel. */
const ANALYTICS = "/api/ops/analytics";
/** Corong langkah checkout (tabel `checkout_events`). */
const CHECKOUT_FUNNEL = "/api/ops/checkout-funnel";

/** Base44 memakai sort "-created_date" (desc). Kita terjemahkan ke parameter API. */
function sortParam(sort?: string) {
  if (!sort) return "created_at:asc";
  return sort.startsWith("-") ? "created_at:desc" : "created_at:asc";
}

export const base44 = {
  entities: {
    Lead: {
      async filter(query: any = {}, opts: any = {}) {
        const base = new URLSearchParams();
        if (query?.tanggal?.$gte) base.set("start", String(query.tanggal.$gte));
        if (query?.tanggal?.$lte) base.set("end", String(query.tanggal.$lte));
        if (query?.kontak?.$regex) base.set("search", String(query.kontak.$regex));
        base.set("sort", String(opts?.sort ?? "tanggal"));

        const pageSize = Math.min(Math.max(Number(opts?.limit) || 1000, 1), 2000);
        const items: any[] = [];
        for (let offset = 0; ; ) {
          const params = new URLSearchParams(base);
          params.set("limit", String(pageSize));
          params.set("offset", String(offset));
          const json = await call<{ items: any[]; next_cursor: string | null }>("GET", `${LEADS}?${params.toString()}`);
          const batch = json.items ?? [];
          items.push(...batch);
          offset += batch.length;
          if (!json.next_cursor || batch.length === 0) break;
        }
        return { items };
      },
      async list(opts: any = {}) {
        const params = new URLSearchParams();
        params.set("limit", String(opts?.limit ?? 500));
        if (opts?.cursor) params.set("offset", String(opts.cursor));
        const json = await call<{ items: any[]; next_cursor: string | null }>("GET", `${LEADS}?${params.toString()}`);
        return { items: json.items ?? [], next_cursor: json.next_cursor ?? null };
      },
      /** Info customer repeat + riwayat order per lead (read-only; gagal tidak mengganggu daftar). */
      async repeat(start: string, end: string) {
        const params = new URLSearchParams({ start, end });
        return call<{
          histories: Record<string, any>;
          repeat_orders: Array<{ date: string; total: number; phone: string }>;
          repeat_customers: Array<import("@/lib/leads-repeat").RepeatCustomer>;
        }>("GET", `${LEADS}/repeat?${params.toString()}`);
      },
      async create(data: any) {
        const json = await call<{ items: any[] }>("POST", LEADS, { rows: [data], blockDuplicates: true });
        return json.items?.[0] ?? null;
      },
      async bulkCreate(rows: any[]) {
        return call<{ inserted: number }>("POST", LEADS, { rows });
      },
      async update(id: string, data: any) {
        const json = await call<{ item: any }>("PATCH", LEADS, { id, ...data });
        return json.item ?? null;
      },
      async delete(id: string) {
        return call<{ deleted: number }>("DELETE", LEADS, { id });
      },
    },

    Product: {
      async list(_sort?: string) {
        const json = await call<{ items: any[] }>("GET", PRODUCTS);
        return json.items ?? [];
      },
      async create(data: any) {
        const json = await call<{ item: any }>("POST", PRODUCTS, data);
        return json.item ?? null;
      },
      async update(id: string, data: any) {
        const json = await call<{ item: any }>("PATCH", PRODUCTS, { id, ...data });
        return json.item ?? null;
      },
      async delete(id: string) {
        return call<{ deleted: number }>("DELETE", PRODUCTS, { id });
      },
    },

    JenisKain: {
      async list() {
        const json = await call<{ items: any[] }>("GET", JENIS_KAIN);
        return json.items ?? [];
      },
    },

    ProductVariant: {
      /**
       * `for` = "sale" → hanya produk yang boleh DIJUAL.
       *
       * Produk yang berperan sebagai komponen (mis. Box Kabak) disembunyikan dari pemilih
       * produk jual. Tanpa argumen, perilakunya sama seperti dulu (semua varian tampil),
       * karena halaman Barang Masuk / Laporan Stok / Retur memang perlu melihat komponen.
       */
      async list(for_?: "sale" | string) {
        return fetchVariants(for_);
      },
      /** Varian milik satu produk (dipakai form edit produk). */
      async filter(query: any = {}) {
        const items = await fetchVariants();
        return query?.product_id ? items.filter((v) => v.product_id === query.product_id) : items;
      },
      /** Simpan varian baru: satu baris = satu (produk, warna) + stok per ukuran. */
      async bulkCreate(rows: any[]) {
        return call<{ saved: number }>("POST", VARIANTS, { rows });
      },
      /** Update varian lama; `id`-nya bentuk "product_id||color" dari list(). */
      async bulkUpdate(rows: any[]) {
        return call<{ saved: number }>("PATCH", VARIANTS, { rows });
      },
      async deleteMany(query: any = {}) {
        return call<{ deleted: number }>("DELETE", VARIANTS, query);
      },
    },

    StockIn: {
      async list(sort?: string, opts: any = {}) {
        const params = new URLSearchParams({ sort: sortParam(sort), limit: String(opts?.limit ?? 1000) });
        const json = await call<{ items: any[] }>("GET", `${STOCK_IN}?${params.toString()}`);
        return json.items ?? [];
      },
      async create(data: any) {
        const json = await call<{ item: any }>("POST", STOCK_IN, data);
        return json.item ?? null;
      },
      /** Satu paket barang masuk (banyak produk) — atomik & idempoten lewat request_id. */
      async createBatch(data: any) {
        return call<Record<string, any>>("POST", STOCK_IN, data);
      },
      async delete(id: string) {
        return call<{ deleted: number }>("DELETE", STOCK_IN, { id });
      },
    },

    /** Menu Pre-Order: antrean PO yang menunggu stok dan tombol "stok sudah ready". */
    Preorder: {
      async summary() {
        return call<{
          waiting_count: number;
          ready_now_count: number;
          orders: Array<{
            id: string;
            order_number: string;
            created_at: string;
            customer_name: string;
            preorder_estimate: string | null;
            can_ready: boolean;
            short: Array<{ key: string; need: number; have: number }>;
          }>;
          demand: Array<{
            key: string;
            product_id: string;
            product_name: string;
            series: string | null;
            color: string;
            size: string;
            needed: number;
            orders: number;
            stock: number;
          }>;
        }>("GET", PREORDER);
      },
      /** Tandai satu PO "stok sudah ready" (potong stok, lalu ikut alur reguler). */
      async ready(orderNumber: string) {
        return call<{ ok: boolean; order_number: string }>("POST", PREORDER, { action: "ready", order_number: orderNumber });
      },
      /** Catat pelunasan sisa DP satu PO (resi/kirim dibuka sesudahnya). Tidak memproses uang. */
      async settle(orderNumber: string) {
        return call<{ ok: boolean; order_number: string; balance_paid: number }>("POST", PREORDER, {
          action: "settle",
          order_number: orderNumber,
        });
      },
      /** Koreksi nominal DP satu PO yang sisanya belum lunas. Tidak memproses uang. */
      async setDp(orderNumber: string, dpAmount: number) {
        return call<{ ok: boolean; order_number: string; dp_amount: number; balance_due: number }>("POST", PREORDER, {
          action: "set_dp",
          order_number: orderNumber,
          dp_amount: dpAmount,
        });
      },
      /** Kirim WA "DP diperbarui" ke pembeli (nominal terbaru dari database). */
      async notifyDp(orderNumber: string) {
        return call<{ ok: boolean; order_number: string }>("POST", PREORDER, { action: "notify_dp", order_number: orderNumber });
      },
      /** Proses semua PO yang stoknya cukup, urut siapa transfer duluan; yang belum cukup dilewati. */
      async readyAll() {
        return call<{
          ok: boolean;
          readied: string[];
          failed: Array<{ order_number: string; message: string }>;
          skipped: Array<{ order_number: string; short: Array<{ key: string; need: number; have: number }> }>;
        }>("POST", PREORDER, { action: "ready_all" });
      },
    },

    Transaction: {
      async list(sort?: string, opts: any = {}) {
        const params = new URLSearchParams({ sort: sortParam(sort), limit: String(opts?.limit ?? 2000) });
        const json = await call<{ items: any[] }>("GET", `${TRANSACTIONS}?${params.toString()}`);
        return json.items ?? [];
      },

      /** Daftar transaksi per PESANAN untuk menu Transaksi (bulan terpilih). */
      async orders(range: { start: string; end: string }) {
        const params = new URLSearchParams({ start: range.start, end: range.end });
        const json = await call<{ items: any[] }>("GET", `${TRANSAKSI}?${params.toString()}`);
        return json.items ?? [];
      },

      /** Satu pesanan menurut nomornya, bentuk SAMA dengan baris daftar Transaksi (untuk drawer Detail). */
      async orderByNumber(orderNumber: string) {
        const params = new URLSearchParams({ order_number: orderNumber });
        const json = await call<{ items: any[] }>("GET", `${TRANSAKSI}?${params.toString()}`);
        return (json.items ?? [])[0] ?? null;
      },

      /**
       * Catat transaksi manual (langsung Lunas, stok langsung terpotong). Dengan `is_preorder: true`
       * dicatat sebagai pre-order: stok TIDAK dipotong, wajib Lunas, dan estimasi (`preorder_estimate`).
       */
      async createManual(data: any) {
        return call<{ order_number: string; total: number; is_preorder?: boolean }>("POST", TRANSAKSI, data);
      },

      /** Simpan perubahan transaksi manual. */
      async updateManual(data: any) {
        return call<{ order_number: string; total: number }>("PATCH", TRANSAKSI, { action: "update", ...data });
      },

      /** Cek kode affiliate (valid/aktif, nama pemilik, aturan pembelian sendiri) untuk isian di form Transaksi. */
      async checkAffiliate(code: string, phone?: string) {
        const params = new URLSearchParams({ code });
        if (phone) params.set("phone", phone);
        return call<{ ok: boolean; error?: string; code?: string; name?: string; selfAllowed?: boolean }>("GET", `${TRANSAKSI}/affiliate?${params.toString()}`);
      },

      /** Pasang kode affiliate pada pesanan yang sudah tercatat (belum punya affiliate). */
      async setAffiliate(orderNumber: string, affiliateCode: string) {
        return call<{ order_number: string; affiliate: { code: string; name: string; commission: number | null } }>("PATCH", TRANSAKSI, {
          action: "set_affiliate",
          order_number: orderNumber,
          affiliate_code: affiliateCode,
        });
      },

      /** Tandai/batalkan "Sudah dicek" di antrean Belum di packing. */
      async packingCheck(orderNumber: string, checked: boolean, packingKey = "") {
        return call<{ order_number: string; packing_checked_at: string | null; packing_checked_by: string }>("PATCH", TRANSAKSI, {
          action: "packing_check",
          order_number: orderNumber,
          checked,
          packing_key: packingKey,
        });
      },

      /** Batalkan transaksi (stok dikembalikan lewat jalur pembatalan yang sama dengan admin). */
      async cancel(orderNumber: string, why?: { reason?: string; reason_note?: string }) {
        // `why` wajib untuk pre-order (server menolak tanpa alasan); pesanan reguler mengabaikannya.
        return call<{ order_number: string; cancelled: boolean }>("PATCH", TRANSAKSI, {
          action: "cancel",
          order_number: orderNumber,
          ...(why || {}),
        });
      },

      /**
       * Alamat pelanggan untuk form transaksi: alamat tersimpan (`addresses`) + alamat
       * pesanan terakhirnya (`last`) supaya isian alamat bisa langsung terisi.
       */
      async addresses(params: { customer_id?: string; whatsapp?: string; name?: string }) {
        const search = new URLSearchParams();
        if (params?.customer_id) search.set("customer_id", params.customer_id);
        if (params?.whatsapp) search.set("whatsapp", params.whatsapp);
        if (params?.name) search.set("name", params.name);
        if ([...search.keys()].length === 0) return { addresses: [], last: null };
        const json = await call<{ items: any[]; last: any }>("GET", `${ALAMAT}?${search.toString()}`);
        return { addresses: json.items ?? [], last: json.last ?? null };
      },

      /** Simpan alamat baru ke buku alamat pelanggan. */
      async saveAddress(data: any) {
        const json = await call<{ item: any }>("POST", ALAMAT, data);
        return json.item ?? null;
      },

      /**
       * Hapus transaksi manual (untuk membuang data uji). Server menolak kalau pesanan sudah
       * punya resi J&T atau kalau itu pesanan website, dan mengembalikan stok lebih dulu.
       */
      async deleteOrder(orderNumber: string, why?: { reason?: string; reason_note?: string }) {
        // `why` wajib untuk pre-order (server menolak tanpa alasan); pesanan reguler mengabaikannya.
        return call<{ order_number: string; deleted: boolean }>("DELETE", TRANSAKSI, {
          order_number: orderNumber,
          ...(why || {}),
        });
      },

      /**
       * Buat resi J&T untuk satu pesanan (aksi sungguhan ke J&T). Memakai route admin apa
       * adanya: `PATCH /api/admin/orders { orderNumber, action: "createJnt" }`.
       * Kontrak responsnya dipertahankan: sukses `{ success, awbNo, status, shippingStatus }`,
       * gagal melempar Error dengan pesan server apa adanya.
       */
      async createResi(orderNumber: string, packaging?: any) {
        return call<{ success: boolean; awbNo: string; status: string; shippingStatus: string; serviceCode?: string; packagingWarning?: boolean }>(
          "PATCH",
          ADMIN_ORDERS,
          { orderNumber, action: "createJnt", packaging },
        );
      },

      /** Paket kemasan default/sudah tersimpan untuk satu pesanan. */
      async packaging(orderNumber: string) {
        return call<any>("GET", `/api/ops/orders/${encodeURIComponent(orderNumber)}/packaging`);
      },

      /**
       * Simpan nomor resi pesanan HBO (dibuat manual di J&T VIP). `shipped` true = paket sudah
       * dikirim (status langsung `dikirim` + notifikasi), false = resi dibuat, menunggu pickup.
       * Memakai route admin yang sama: `PATCH /api/admin/orders { action: "manualResi" }`.
       */
      async createManualResi(
        orderNumber: string,
        awbNo: string,
        shipped: boolean,
        packaging?: any,
        /** Ekspedisi lain (mis. Baraka Express). Dikosongkan = perilaku lama (J&T HBO, atau tetap kurir lain yang sudah tersimpan). */
        courier?: { name?: string; service?: string },
      ) {
        return call<{ success: boolean; awbNo: string; status: string; shippingStatus: string; serviceCode?: string | null; shippingMethod?: string; packagingWarning?: boolean }>(
          "PATCH",
          ADMIN_ORDERS,
          {
            orderNumber,
            action: "manualResi",
            awbNo,
            shipped,
            packaging,
            ...(courier?.name?.trim() ? { courierName: courier.name.trim(), courierService: (courier.service || "").trim() } : {}),
          },
        );
      },

      /** "Tandai Dikirim" untuk resi HBO yang masih menunggu pickup. */
      async markShipped(orderNumber: string) {
        return call<{ success: boolean; awbNo: string; status: string; shippingStatus: string }>(
          "PATCH",
          ADMIN_ORDERS,
          { orderNumber, action: "markShipped" },
        );
      },

      /**
       * GoSend: "Tandai Dikirim". Tanpa resi J&T. Server memotong kemasan (idempoten), mengirim WA
       * khusus GoSend sekali saja, dan menyelaraskan komisi. `alreadyDone` true = sudah pernah
       * ditandai (tidak ada efek samping yang diulang).
       * Memakai route admin: `PATCH /api/admin/orders { action: "gosendShip" }`.
       */
      async gosendShip(orderNumber: string, packaging?: any) {
        return call<{ success: boolean; status: string; shippingStatus: string; packagingWarning?: boolean; alreadyDone?: boolean }>(
          "PATCH",
          ADMIN_ORDERS,
          { orderNumber, action: "gosendShip", packaging },
        );
      },

      /** GoSend: "Tandai Selesai" (paket sudah diterima). Hanya dari status dikirim. */
      async gosendDone(orderNumber: string) {
        return call<{ success: boolean; status: string; shippingStatus: string; alreadyDone?: boolean }>(
          "PATCH",
          ADMIN_ORDERS,
          { orderNumber, action: "gosendDone" },
        );
      },

      /**
       * Void RESI J&T saja (pesanan tidak dibatalkan, stok tidak berubah). `markDone` → status jadi selesai.
       * Server menolak kalau resi sudah dijemput/dikirim atau bukan resi API J&T.
       */
      async voidResi(orderNumber: string, markDone = false) {
        return call<{ success: boolean; awb_no: string; status: string }>("POST", VOID_RESI, {
          order_number: orderNumber,
          mark_done: markDone,
        });
      },

      /** Detail pesanan + item (dipakai form pengajuan retur). */
      async getOrder(orderNumber: string) {
        const params = new URLSearchParams({ order_number: orderNumber });
        const json = await call<{ order: any }>("GET", `/api/ops/orders?${params.toString()}`);
        return json.order ?? null;
      },

      /** Daftar pesanan terbaru untuk dropdown pengajuan retur. */
      async recentOrders(limit = 60) {
        const params = new URLSearchParams({ limit: String(limit) });
        const json = await call<{ orders: any[] }>("GET", `/api/ops/orders?${params.toString()}`);
        return json.orders ?? [];
      },
    },

    /** Retur & Tukar Size. */
    Return: {
      async list(params: { type?: string; status?: string; q?: string; limit?: number } = {}) {
        const search = new URLSearchParams();
        if (params.type) search.set("type", params.type);
        if (params.status) search.set("status", params.status);
        if (params.q) search.set("q", params.q);
        if (params.limit) search.set("limit", String(params.limit));
        const suffix = search.toString();
        const json = await call<{ items: any[] }>("GET", suffix ? `${RETURNS}?${suffix}` : RETURNS);
        return json.items ?? [];
      },

      async get(returnNumber: string) {
        const params = new URLSearchParams({ return_number: returnNumber });
        const json = await call<{ item: any }>("GET", `${RETURNS}?${params.toString()}`);
        return json.item ?? null;
      },

      async create(data: any) {
        const json = await call<{ item: any }>("POST", RETURNS, data);
        return json.item ?? null;
      },

      async update(returnNumber: string, action: string, data: any = {}) {
        const json = await call<{ item: any }>("PATCH", RETURNS, { return_number: returnNumber, action, ...data });
        return json.item ?? null;
      },

      /** Hapus permanen (koreksi/reset data uji). Stok dibalik dulu di server. */
      async remove(returnNumber: string) {
        return call<{ deleted: boolean }>("DELETE", `${RETURNS}?return_number=${encodeURIComponent(returnNumber)}`);
      },

      async createResi(returnNumber: string) {
        return call<{ item: any; awbNo: string; weightGrams?: number }>("POST", `${RETURNS}/resi`, {
          return_number: returnNumber,
        });
      },

      /**
       * Aksi tambahan retur (lacak J&T, kirim tagihan WA). WAJIB lewat `call()` supaya
       * header Authorization ikut — tanpa itu endpoint ber-guard membalas 401 dan pesannya
       * ("Tidak diizinkan") terbaca seolah penolakan dari J&T.
       */
      async action(returnNumber: string, action: string) {
        return call<{ awb?: string; detail?: any; history?: any[]; sent?: boolean }>(
          "POST",
          `${RETURNS}/action`,
          { return_number: returnNumber, action },
        );
      },
    },

    /** Pra-cek pembuatan resi (hanya membaca; tidak memanggil J&T dan tidak menulis apa pun). */
    Resi: {
      async check(orderNumber: string) {
        return call<{
          ok: boolean;
          checks: { key: string; label: string; ok: boolean; detail?: string }[];
          weight_grams: number;
          receiver: { name: string; phone: string; address: string; kecamatan: string; city: string; postal_code: string };
          awb_no: string;
          status: string;
        }>("POST", RESI_CHECK, { order_number: orderNumber });
      },
    },

    /** Cek ongkir J&T dari drawer Transaksi (berat dihitung di server). */
    Ongkir: {
      async check(body: { city: string; kecamatan: string; items: unknown[] }) {
        return call<{ data: any[]; weight_grams: number; city: string; kecamatan: string }>("POST", ONGKIR, body);
      },
    },

    /** Tagihan bulanan J&T (menu Keuangan → Ongkir J&T). */
    OngkirJnt: {
      get(period: string) {
        return call<JntInvoiceResponse>("GET", `${ONGKIR_JNT}?period=${encodeURIComponent(period)}`);
      },
      /** Simpan angka invoice J&T: bruto, diskon, PPN, total bayar, jatuh tempo, status. */
      async simpan(body: Record<string, unknown>) {
        const json = await call<{ invoice: JntInvoiceHeader }>("POST", ONGKIR_JNT, body);
        return json.invoice;
      },
      /** Upload ekspor "Resi Saya" J&T — idempoten per nomor resi. */
      async upload(file: File, period: string) {
        const form = new FormData();
        form.append("file", file);
        form.append("period", period);
        const res = await fetch(`${ONGKIR_JNT}/upload`, {
          method: "POST",
          headers: await authHeaders(),
          body: form,
        });
        const json = await res.json().catch(() => null);
        if (!res.ok) throw new Error((json as any)?.error || `Upload gagal (${res.status})`);
        return json as JntUploadResult;
      },
    },

    /** Provinsi/kota/kecamatan (sumbernya dataset area J&T yang sudah ada). */
    Wilayah: {
      async provinces() {
        const json = await call<{ provinces: string[] }>("GET", WILAYAH);
        return json.provinces ?? [];
      },
      async cities(province: string) {
        const params = new URLSearchParams({ province });
        const json = await call<{ cities: string[] }>("GET", `${WILAYAH}?${params.toString()}`);
        return json.cities ?? [];
      },
      async districts(city: string) {
        const params = new URLSearchParams({ city });
        const json = await call<{ districts: string[] }>("GET", `${WILAYAH}?${params.toString()}`);
        return json.districts ?? [];
      },
      /** Kode pos yang mungkin untuk kota + kecamatan (bantuan isi alamat). */
      async postalCodes(city: string, district: string) {
        const params = new URLSearchParams({ city, district });
        return call<{ postal_codes: string[] }>("GET", `${WILAYAH}?${params.toString()}`);
      },
    },

    /**
     * "Tempel alamat lengkap, isi otomatis": kirim teks mentah, server mendeteksi
     * nama/nomor HP + provinsi/kota/kecamatan/kode pos dari data wilayah yang dipakai
     * dropdown. Bagian yang tidak dikenali dibiarkan kosong (tidak ditebak).
     */
    AlamatTebak: {
      async deteksi(text: string) {
        return call<{
          name: string;
          whatsapp: string;
          street: string;
          province: string;
          city: string;
          kecamatan: string;
          postal_code: string;
          missing: string[];
          filled: string[];
        }>("POST", ALAMAT_TEBAK, { text });
      },
    },

    /** Menu Database Kota: sebaran pesanan per kota beserta rinciannya. */
    Kota: {
      async list(params: { start?: string; end?: string; source?: string; province?: string; q?: string }) {
        const search = new URLSearchParams();
        if (params?.start) search.set("start", params.start);
        if (params?.end) search.set("end", params.end);
        if (params?.source && params.source !== "all") search.set("source", params.source);
        if (params?.province && params.province !== "all") search.set("province", params.province);
        if (params?.q) search.set("q", params.q);
        const json = await call<{ items: any[]; totals: any; options: any }>(
          "GET",
          `${KOTA}?${search.toString()}`,
        );
        return { items: json.items ?? [], totals: json.totals ?? null, options: json.options ?? { provinces: [], sources: [] } };
      },
    },

    Customer: {
      async list() {
        const json = await call<{ items: any[] }>("GET", CUSTOMERS);
        return json.items ?? [];
      },
    },

    /**
     * Trafik web publik dari pencatat SISI SERVER (`web_visits`). Angkanya tidak bisa
     * diblokir ad blocker; halaman internal tidak pernah ikut dihitung.
     */
    Analytics: {
      async checkoutFunnel(days = 7) {
        return call<{
          days: number;
          langkah: Array<{ kejadian: string; sesi: number }>;
          cover: { on: number; off: number };
          loginKlik: number;
          tamu: { ya: number; tidak: number };
          gagal: Array<{ alasan: string; jumlah: number }>;
        }>("GET", `${CHECKOUT_FUNNEL}?days=${days}`);
      },
      async traffic(days = 7) {
        return call<{
          days: number;
          since: string;
          until: string;
          today: { day: string; pageviews: number; visitors: number };
          totals: { pageviews: number; visitors: number };
          series: Array<{ day: string; pageviews: number; visitors: number }>;
          top: Array<{ path: string; pageviews: number; visitors: number }>;
          /** Rincian per dimensi: path, referrer, country, city, device, browser, os, utm_source. */
          breakdowns: Record<string, Array<{ value: string; pageviews: number; visitors: number }>>;
          /** Sebaran per jam WIB untuk hari terakhir di rentang. */
          hourly: Array<{ hour: number; pageviews: number; visitors: number }>;
          /** Pesan kalau migrasi detail (20261026_web_analytics_detail.sql) belum dijalankan. */
          advancedError: string | null;
        }>("GET", `${ANALYTICS}?days=${days}`);
      },
    },
  },
};
