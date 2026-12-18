import { NextRequest, NextResponse } from "next/server";
import { isOpsAdmin, unauthorized } from "@/lib/ops-auth";
import { WILAYAH_PROVINSI, citiesOfProvince, districtsOfCity } from "@/lib/kota";

/**
 * Daftar wilayah untuk isian alamat di menu Transaksi.
 *
 * Sumbernya dataset area J&T yang sudah dipakai integrasi pengiriman
 * (`src/lib/jnt/area-data.json`) — jadi tidak butuh panggilan ke layanan luar dan
 * nama kota/kecamatan yang dipilih admin seragam.
 *
 *   GET /api/ops/wilayah                  → { provinces }
 *   GET /api/ops/wilayah?province=…       → { cities }
 *   GET /api/ops/wilayah?city=…           → { districts }
 *   GET /api/ops/wilayah?city=…&district=…→ { postal_codes } (bantuan isi kode pos)
 *   GET …&district=…&village=…            → { postal_codes } tingkat kelurahan
 *
 * Hemat CPU: datanya statis (hanya berubah saat deploy), jadi respons boleh disimpan browser, dan peta kode pos
 * (±2,4 MB JSON) baru dimuat saat benar-benar diminta, bukan di setiap instance baru.
 */
const CACHE = { "Cache-Control": "private, max-age=3600, stale-while-revalidate=86400" };
const json = (body: unknown) => NextResponse.json(body, { headers: CACHE });

export async function GET(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();

  const sp = new URL(req.url).searchParams;
  const province = String(sp.get("province") || "").trim();
  const city = String(sp.get("city") || "").trim();
  const district = String(sp.get("district") || "").trim();

  const village = String(sp.get("village") || "").trim();

  // Kode pos dari peta yang sama dengan fitur "tempel alamat" — tidak menebak kalau kosong.
  if (district && village) {
    const { kodePosDariKelurahan } = await import("@/lib/kodepos-kelurahan");
    return json({ postal_codes: kodePosDariKelurahan(city, district, village) });
  }
  if (district) {
    const { kodePosDariWilayah } = await import("@/lib/kodepos");
    return json({ postal_codes: kodePosDariWilayah(city, district) });
  }
  if (city) return json({ districts: districtsOfCity(city) });
  if (province) return json({ cities: citiesOfProvince(province) });
  return json({ provinces: WILAYAH_PROVINSI });
}
