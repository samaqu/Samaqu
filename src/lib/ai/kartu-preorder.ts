/**
 * Susun kartu Pre-Order dari arahan admin + payload draft Perlu Review (kolomnya sama dengan POST /api/ops/transaksi,
 * yang dipanggil saat draft disetujui).
 * Harga dan stok dari database, bukan karangan model. Murni, diuji di scripts/test-asisten-preorder.mts.
 */
import { WEB_PO_COLORS } from "@/lib/preorder-web";
import { pilihBarang, rp, sama, teks, WAJIB_ALAMAT, type Produk, type Varian } from "@/lib/ai/kartu-closing";
import { PREORDER_CUSTOMER_DAYS, PREORDER_PRODUCTION_DAYS, addDaysToDate, isValidPreorderDeadline, preorderDpFor, variantKey } from "@/lib/preorder";

/** Warna thobe yang boleh Pre-Order, sama dengan website (dan PO_WARNA di bot). Kain C-01 tidak termasuk. */
const WARNA_PO = WEB_PO_COLORS.map((w) => w.toLowerCase());

const bolehPo = (p: Produk) =>
  sama(p.category, "thobe") &&
  !/^c-?0?1$/i.test(teks(p.kain)) &&
  WARNA_PO.some((w) => p.name.toLowerCase().includes(w));

const tanggalWib = (iso: string) => new Date(Date.parse(iso) + 7 * 3600_000).toISOString().slice(0, 10);

export function susunPreorder(
  input: Record<string, unknown>,
  produk: Produk[],
  varian: Varian[],
  stok: Map<string, number>,
  sekarang: string,
): { error: string } | { args: Record<string, unknown>; ringkas: string } {
  const kurang: string[] = WAJIB_ALAMAT.filter((k) => !teks(input[k]));
  const nominal = Math.round(Number(input.nominal) || 0);
  if (nominal <= 0) kurang.push("nominal");
  const barang = Array.isArray(input.barang) ? (input.barang as Record<string, unknown>[]) : [];
  if (!barang.length) kurang.push("barang");
  const hp = teks(input.nomor).replace(/\D/g, "").replace(/^62/, "0").replace(/^8/, "08");
  if (!/^08\d{7,12}$/.test(hp)) kurang.push("nomor WA");
  if (kurang.length) return { error: `Data belum lengkap: ${kurang.join(", ")}. Tanyakan ke admin, jangan dikarang.` };
  if (!/^\d{5}$/.test(teks(input.kode_pos))) return { error: "Kode pos harus 5 angka." };

  const hariIni = tanggalWib(sekarang);
  const deadline = teks(input.deadline) || addDaysToDate(hariIni, PREORDER_PRODUCTION_DAYS);
  if (!isValidPreorderDeadline(deadline) || deadline < hariIni) return { error: "Deadline produksi harus tanggal YYYY-MM-DD, hari ini atau sesudahnya." };

  const items: Record<string, unknown>[] = [];
  const baris: string[] = [];
  let subtotal = 0;
  let adaPo = false;
  for (const b of barang) {
    const pilih = pilihBarang(b, produk, varian);
    if ("error" in pilih) return pilih;
    const { p, size, color, quantity, harga } = pilih;
    const nama = [p.name, p.series].filter(Boolean).join(" ");
    const jasa = sama(p.category, "jasa");
    const sisa = stok.get(variantKey({ product_id: p.id, color, size })) ?? 0;
    const kosong = !jasa && sisa < quantity;
    if (kosong && !bolehPo(p)) {
      return { error: `${nama} size ${size} kosong dan tidak bisa Pre-Order. Yang bisa: thobe ${WEB_PO_COLORS.join(", ")} (bukan kain C-01).` };
    }
    if (kosong) adaPo = true;
    subtotal += harga * quantity;
    // Baris jasa ikut nilai bawaan form (true): tidak punya stok, jadi tidak ada yang dipotong.
    items.push({ product_id: p.id, product_name: p.name, color, size, quantity, is_preorder_item: jasa || kosong });
    baris.push(`${nama} size ${size} x${quantity} - ${rp(harga * quantity)} (${jasa ? "jasa" : kosong ? `**Pre-Order**${sisa > 0 ? `, stok sekarang ${sisa}` : ""}` : "ready, stok dipotong"})`);
  }
  if (!adaPo) return { error: "Semua barang ini masih ada stoknya, jadi bukan Pre-Order. Pakai usul_closing." };

  const ongkir = Math.max(0, Math.round(Number(input.ongkir) || 0));
  const diskon = Math.max(0, Math.round(Number(input.diskon) || 0));
  if (diskon > subtotal) return { error: "Diskon lebih besar dari harga barang. Cek lagi ke admin." };
  const total = subtotal - diskon + ongkir;
  const dp = nominal < total ? nominal : 0;
  const dpBiasa = preorderDpFor(total);
  const bayar = dp
    ? `DP ${rp(dp)} · Sisa ${rp(total - dp)}${dp === dpBiasa ? "" : ` · **BEDA dari DP 50% (${rp(dpBiasa)})**`}`
    : `Lunas ${rp(nominal)}${nominal > total ? ` · **LEBIH ${rp(nominal - total)}**` : ""}`;

  const kelurahan = teks(input.kelurahan);
  const alamat = teks(input.alamat);
  const args = {
    customer_name: teks(input.nama),
    customer_whatsapp: hp,
    source: "whatsapp",
    created_at: sekarang,
    payment_status: "paid",
    shipping: {
      address: kelurahan && !alamat.toLowerCase().includes(kelurahan.toLowerCase()) ? `${alamat}, ${kelurahan}` : alamat,
      province: teks(input.provinsi),
      city: teks(input.kota),
      kecamatan: teks(input.kecamatan),
      postal_code: teks(input.kode_pos),
    },
    shipping_cost: ongkir,
    discount: diskon,
    items,
    is_preorder: true,
    preorder_deadline: deadline,
    preorder_nominal: nominal,
    ...(dp ? { preorder_dp: true, preorder_dp_amount: dp } : {}),
  };
  const ringkas = [
    `${args.customer_name} · ${hp}`,
    [args.shipping.address, args.shipping.kecamatan, args.shipping.city, args.shipping.province, args.shipping.postal_code].join(", "),
    ...baris,
    `Ongkir: ${rp(ongkir)}${diskon ? ` · Diskon ${rp(diskon)}` : ""}`,
    `Total ${rp(total)}`,
    bayar,
    `Deadline produksi ${deadline} · janji ke customer ${PREORDER_CUSTOMER_DAYS} hari (${addDaysToDate(hariIni, PREORDER_CUSTOMER_DAYS)})`,
  ].join("\n");
  return { args, ringkas };
}
