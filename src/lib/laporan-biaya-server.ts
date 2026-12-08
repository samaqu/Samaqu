import type { getSupabaseAdmin } from "@/lib/supabase-admin";
import { SALE_STATUSES } from "@/lib/transaksi";
import { hitungBiayaPromoOngkir, type BiayaPromoOngkir, type PromoOngkirOrder } from "@/lib/promo-ongkir-report";
import { readPromoSettings } from "@/lib/promo/ongkir-promo-server";

/**
 * Pembaca biaya yang dipakai BERSAMA oleh Laporan Keuangan (`/api/ops/laporan`) dan Dashboard Ops
 * (`/api/ops/dashboard`), supaya Total Biaya kedua layar tidak bisa berbeda.
 *
 *  - Biaya Promosi Ongkir: bagian ongkir yang ditanggung SAMAQU lewat promo (di luar diskon akun J&T).
 *  - Pengeluaran operasional & packing: tabel `expenses` (menu Keuangan > Pengeluaran), basis kolom `tanggal`.
 *
 * Keduanya tidak pernah melempar error: gagal baca = Rp0 (dan `available: false` untuk pengeluaran), supaya satu
 * tabel yang belum ada tidak menjatuhkan seluruh laporan.
 */

type Admin = ReturnType<typeof getSupabaseAdmin>;

const PROMO_ONGKIR_NOL: BiayaPromoOngkir = {
  pesanan: 0,
  samaqu: 0,
  ditanggungJnt: 0,
  diberikan: 0,
  jabodetabek: { pesanan: 0, samaqu: 0 },
  luar: { pesanan: 0, samaqu: 0 },
};

/** Biaya promo ongkir periode ini (pesanan sah saja, dasar tanggal pesanan). Gagal = Rp0. */
export async function loadBiayaPromoOngkir(admin: Admin, startIso: string, endIso: string): Promise<BiayaPromoOngkir> {
  try {
    const { data, error } = await admin
      .from("orders")
      .select("id, status, shipping_cost, shipping_cost_original, shipping_discount, shipping_promo_kind, created_at")
      .gt("shipping_discount", 0)
      .gte("created_at", startIso)
      .lt("created_at", endIso)
      .limit(5000);
    if (error) {
      console.warn("[BIAYA] promo ongkir tidak terbaca, biaya promo dianggap Rp0:", error.message);
      return PROMO_ONGKIR_NOL;
    }
    const sah = ((data || []) as unknown as (PromoOngkirOrder & { status?: string | null })[]).filter((order) =>
      SALE_STATUSES.includes(String(order.status || "").toLowerCase()),
    );
    const settings = await readPromoSettings();
    return hitungBiayaPromoOngkir(sah, settings.jntDiscountPercent);
  } catch (error) {
    console.error("[BIAYA] gagal menghitung biaya promo ongkir:", error);
    return PROMO_ONGKIR_NOL;
  }
}

export interface BiayaPengeluaran {
  /** false = tabel pengeluaran belum ada / tidak terbaca (biaya JANGAN dianggap lengkap). */
  available: boolean;
  operasional: number;
  packing: number;
}

/** Pengeluaran operasional & packing pada rentang tanggal (YYYY-MM-DD, inklusif). */
export async function loadBiayaPengeluaran(admin: Admin, from: string, to: string): Promise<BiayaPengeluaran> {
  try {
    const { data, error } = await admin
      .from("expenses")
      .select("tipe, jumlah")
      .gte("tanggal", from)
      .lte("tanggal", to)
      .limit(5000);
    if (error) {
      console.warn("[BIAYA] pengeluaran tidak terbaca:", error.message);
      return { available: false, operasional: 0, packing: 0 };
    }
    const rows = (data || []) as Array<{ tipe?: string | null; jumlah?: number | string | null }>;
    const sum = (tipe: string) =>
      rows.filter((row) => row.tipe === tipe).reduce((total, row) => total + (Number(row.jumlah) || 0), 0);
    return { available: true, operasional: sum("operasional"), packing: sum("packing") };
  } catch (error) {
    console.error("[BIAYA] gagal membaca pengeluaran:", error);
    return { available: false, operasional: 0, packing: 0 };
  }
}
