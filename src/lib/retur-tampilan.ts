/** Kalimat & perbandingan barang untuk daftar menu Return. Murni tampilan, tidak mengubah alur atau data retur. */

export interface BarisRetur {
  type: string;
  status: string;
  shipping_out_awb?: string | null;
}

export interface ItemRetur {
  product_id?: string | null;
  product_name?: string | null;
  color?: string | null;
  size?: string | null;
  qty?: number | null;
  replacement_product_id?: string | null;
  replacement_product_name?: string | null;
  replacement_series?: string | null;
  replacement_color?: string | null;
  replacement_size?: string | null;
}

/** Retur yang masih menunggu langkah admin (belum selesai, ditolak, atau dibatalkan). */
export const perluDiproses = (row: Pick<BarisRetur, "status">) => !["selesai", "ditolak", "dibatalkan"].includes(row.status);

/** Status ditulis sebagai langkah berikutnya, bukan istilah sistem. */
export function statusRetur(row: BarisRetur): string {
  switch (row.status) {
    case "diajukan":
      return "Perlu disetujui";
    case "disetujui":
      return "Menunggu barang datang";
    case "barang_diterima":
      return row.type === "tukar_size" && !row.shipping_out_awb ? "Kirim pengganti" : "Tinggal diselesaikan";
    case "pengganti_dikirim":
      return "Pengganti di jalan";
    case "ditolak":
      return "Ditolak";
    case "dibatalkan":
      return "Dibatalkan";
    default:
      return "Selesai";
  }
}

export interface BarangRetur {
  nama: string;
  /** Series, plus warna kalau belum tertulis di nama produk. */
  rincian: string;
  ukuran: string;
}

const warnaTambahan = (warna: string | null | undefined, nama: string) => {
  const teks = String(warna || "").trim();
  return teks && teks.toLowerCase() !== "default" && !nama.toLowerCase().includes(teks.toLowerCase()) ? teks : "";
};

/** Barang lama, barang pengganti, dan apa yang diganti. `seriesOf` = nama series menurut id produk. */
export function bandingkanBarang(item: ItemRetur, seriesOf: (productId: string) => string): { dari: BarangRetur; jadi: BarangRetur; ganti: string } {
  const nama = String(item.product_name || "Produk");
  const series = seriesOf(String(item.product_id || ""));
  const dari = { nama, rincian: [series, warnaTambahan(item.color, nama)].filter(Boolean).join(", "), ukuran: String(item.size || "-") };

  const gantiProduk = Boolean(item.replacement_product_id) && item.replacement_product_id !== item.product_id;
  const namaBaru = (gantiProduk && item.replacement_product_name) || nama;
  const seriesBaru = gantiProduk ? item.replacement_series || seriesOf(String(item.replacement_product_id)) : series;
  const warnaBaru = item.replacement_color || (gantiProduk ? "" : item.color);
  const jadi = { nama: namaBaru, rincian: [seriesBaru, warnaTambahan(warnaBaru, namaBaru)].filter(Boolean).join(", "), ukuran: String(item.replacement_size || item.size || "-") };

  const beda = [namaBaru !== nama ? "produk" : dari.rincian !== jadi.rincian ? "series" : "", dari.ukuran !== jadi.ukuran ? "ukuran" : ""].filter(Boolean);
  return { dari, jadi, ganti: beda.length ? `Ganti ${beda.join(" dan ")}` : "Barang yang sama" };
}

/** Kartu HP: judul barang + dua sisi tukar. `besar` hanya memuat hal yang berubah, `kecil` pelengkapnya. */
export function sisiTukar({ dari, jadi }: { dari: BarangRetur; jadi: BarangRetur }): { judul: string; dari: { besar: string; kecil: string }; jadi: { besar: string; kecil: string } } {
  const ukuran = (barang: BarangRetur) => `Ukuran ${barang.ukuran}`;
  if (dari.nama !== jadi.nama) {
    const sisi = (barang: BarangRetur) => ({ besar: barang.nama, kecil: barang.rincian ? `${barang.rincian}, ukuran ${barang.ukuran}` : ukuran(barang) });
    return { judul: "", dari: sisi(dari), jadi: sisi(jadi) };
  }
  if (dari.rincian && jadi.rincian && dari.rincian !== jadi.rincian) {
    return { judul: dari.nama, dari: { besar: dari.rincian, kecil: ukuran(dari) }, jadi: { besar: jadi.rincian, kecil: ukuran(jadi) } };
  }
  return { judul: [dari.nama, dari.rincian || jadi.rincian].filter(Boolean).join(", "), dari: { besar: dari.ukuran, kecil: "" }, jadi: { besar: jadi.ukuran, kecil: "" } };
}
