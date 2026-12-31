/**
 * Susun argumen closing + teks kartu dari arahan admin. Harga, nama barang, warna, dan ukuran diambil dari
 * katalog (bukan karangan model). Murni, diuji di scripts/test-asisten-closing.mts.
 */
export interface Produk { id: string; name: string; price: number; series?: string | null; category?: string | null; kain?: string | null }
export interface Varian { product_id: string; color: string | null; size: string | null; price_override?: number | null }

export const rp = (n: number) => "Rp" + Math.round(n).toLocaleString("id-ID");
export const teks = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();
export const sama = (a: unknown, b: unknown) => teks(a).toLowerCase() === teks(b).toLowerCase();

export const WAJIB_ALAMAT = ["nama", "alamat", "kecamatan", "kota", "provinsi", "kode_pos"] as const;

/**
 * Kode pos kosong dicari dari data wilayah. Hanya hasil tunggal yang dipakai; kosong atau ganda tetap ditanyakan ke admin.
 * `cari` mengembalikan kode pos untuk (kota, kecamatan, kelurahan); kelurahan kosong = tingkat kecamatan.
 */
export function lengkapiKodePos(
  input: Record<string, unknown>,
  cari: (kota: string, kecamatan: string, kelurahan: string) => string[],
): { error: string } | { input: Record<string, unknown>; catatan: string } {
  if (teks(input.kode_pos)) return { input, catatan: "" };
  const kota = teks(input.kota);
  const kecamatan = teks(input.kecamatan);
  const kelurahan = teks(input.kelurahan);
  const hasil = [...new Set((kelurahan && cari(kota, kecamatan, kelurahan)) || [])];
  const daftar = hasil.length ? hasil : [...new Set(cari(kota, kecamatan, ""))];
  if (daftar.length === 1) {
    return { input: { ...input, kode_pos: daftar[0] }, catatan: `Kode pos ${daftar[0]} dicari dari ${hasil.length ? `kelurahan ${kelurahan}` : `kecamatan ${kecamatan}`}, bukan dari customer` };
  }
  if (!daftar.length) return { input, catatan: "" };
  return {
    error: kelurahan
      ? `Kode pos ${kelurahan}, ${kecamatan} tidak pasti. Pilihannya: ${daftar.join(", ")}. Tanyakan ke admin, jangan dikarang.`
      : `Kelurahan belum diisi, padahal ${kecamatan} punya beberapa kode pos (${daftar.join(", ")}). Ambil kelurahan dari alamat lalu ulangi; kalau tidak ada, tanyakan ke admin.`,
  };
}

/** Cocokkan satu barang usulan ke katalog: produk, ukuran, dan warna yang benar-benar ada. */
export function pilihBarang(
  b: Record<string, unknown>,
  produk: Produk[],
  varian: Varian[],
): { error: string } | { p: Produk; size: string; color: string; quantity: number; harga: number } {
  const p = produk.find((x) => x.id === teks(b.product_id));
  if (!p) return { error: `product_id "${teks(b.product_id)}" tidak ada. Pakai cari_produk_closing.` };
  const size = teks(b.size).toUpperCase().replace(/^2XL$/, "XXL") || "ALL SIZE";
  const milik = varian.filter((v) => v.product_id === p.id && sama(v.size || "ALL SIZE", size));
  const warna = [...new Set(milik.map((v) => teks(v.color) || "default"))];
  const color = warna.find((w) => sama(w, b.color)) ?? (warna.length === 1 ? warna[0] : null);
  if (!color) {
    return { error: warna.length ? `${p.name} ${size}: pilih warna (${warna.join(", ")}).` : `${p.name} tidak punya ukuran ${size}.` };
  }
  // Harga khusus per ukuran (mis. 3XL) menang atas harga produk, sama dengan website.
  const harga = Number(milik.find((v) => sama(v.color || "default", color))?.price_override) || p.price;
  return { p, size, color, quantity: Math.max(1, Math.trunc(Number(b.quantity) || 1)), harga };
}

export function susunClosing(
  input: Record<string, unknown>,
  produk: Produk[],
  varian: Varian[],
): { error: string } | { args: Record<string, unknown>; ringkas: string } {
  const wajib = WAJIB_ALAMAT;
  const kurang: string[] = wajib.filter((k) => !teks(input[k]));
  const nominal = Math.round(Number(input.nominal) || 0);
  if (nominal <= 0) kurang.push("nominal");
  const barang = Array.isArray(input.barang) ? (input.barang as Record<string, unknown>[]) : [];
  if (!barang.length) kurang.push("barang");
  if (kurang.length) return { error: `Data belum lengkap: ${kurang.join(", ")}. Tanyakan ke admin, jangan dikarang.` };
  if (!/^\d{5}$/.test(teks(input.kode_pos))) return { error: "Kode pos harus 5 angka." };

  const items: Record<string, unknown>[] = [];
  const baris: string[] = [];
  let total = 0;
  for (const b of barang) {
    const pilih = pilihBarang(b, produk, varian);
    if ("error" in pilih) return pilih;
    const { p, size, color, quantity, harga } = pilih;
    total += harga * quantity;
    items.push({ product_id: p.id, product_name: p.name, color, size, quantity });
    baris.push(`${p.name} size ${size} x${quantity} - ${rp(harga * quantity)}`);
  }

  const ongkir = Math.max(0, Math.round(Number(input.ongkir) || 0));
  const diskon = Math.max(0, Math.round(Number(input.diskon) || 0));
  if (diskon > total) return { error: "Diskon lebih besar dari harga barang. Cek lagi ke admin." };
  const tagihan = total - diskon + ongkir;
  const selisih = nominal - tagihan;
  const catatan = selisih
    ? `Catatan: ${selisih < 0 ? "kurang" : "lebih"} bayar ${rp(Math.abs(selisih))} (transfer ${rp(nominal)}, tagihan ${rp(tagihan)}), disetujui admin`
    : "";
  const kurir = teks(input.kurir);
  const args = {
    ...Object.fromEntries(wajib.map((k) => [k, teks(input[k])])),
    kelurahan: teks(input.kelurahan),
    nominal,
    ongkir,
    diskon,
    kurir,
    items,
    pesanan: [...baris, diskon ? `Diskon - ${rp(diskon)}` : "", catatan].filter(Boolean).join("\n"),
    catatan_lebih_bayar: catatan,
  };
  const ringkas = [
    `${teks(input.nama)}`,
    [input.alamat, input.kelurahan, input.kecamatan, input.kota, input.provinsi, input.kode_pos].map(teks).filter(Boolean).join(", "),
    ...baris,
    `Ongkir ${kurir || "-"}: ${rp(ongkir)}${diskon ? ` · Diskon ${rp(diskon)}` : ""}`,
    `Tagihan ${rp(tagihan)} · Transfer ${rp(nominal)}${selisih ? ` · **${selisih < 0 ? "KURANG" : "LEBIH"} ${rp(Math.abs(selisih))}**` : ""}`,
  ].join("\n");
  return { args, ringkas };
}
