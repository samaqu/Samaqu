/**
 * Aturan dashboard customer (`/akun`), MURNI tanpa I/O: pesanan mana yang ditonjolkan, kalimat tahapnya,
 * ukuran terakhir customer, dan produk ready di ukuran itu. Tahap memakai `orderStage` (sama dengan panel admin).
 */
import { orderStage, type StageSource } from "@/lib/order-flow";
import { isGosend } from "@/lib/gosend";
import { addDaysToDate, isPreorderWaiting, preorderBalanceDue, type PreorderDpFlags } from "@/lib/preorder";
import { customerTrackEvent } from "@/lib/jnt/customer-track";
import { rupiah, tglPanjangID } from "@/lib/akun-format";

export interface PesananDashboard extends StageSource, Omit<PreorderDpFlags, "status" | "is_preorder" | "preorder_ready_at"> {
  id: string;
  created_at: string;
  paid_at?: string | null;
  preorder_estimate?: string | null;
  shipping_method?: string | null;
  tracking_status_text?: string | null;
  tracking_city?: string | null;
  tracking_updated_at?: string | null;
  order_items: { size?: string | null }[];
}

/** "Size M" / "m " → "M"; selain ukuran baju (mis. "ALL SIZE") → "". */
export function ukuranBaju(value: unknown): string {
  const text = String(value ?? "").trim().toUpperCase().replace(/^SIZE\s+/, "");
  return /^(XS|S|M|L|X{1,2}L|[3-5]XL)$/.test(text) ? text : "";
}

/** Ukuran dari pembelian terakhir yang tidak dibatalkan (`orders` urut terbaru dulu). */
export function ukuranTerakhir(orders: PesananDashboard[]): string {
  for (const order of orders) {
    if (order.status === "dibatalkan") continue;
    for (const item of order.order_items || []) {
      const ukuran = ukuranBaju(item.size);
      if (ukuran) return ukuran;
    }
  }
  return "";
}

/** Pembagian pesanan: yang harus dibayar, satu yang ditonjolkan (paket di jalan lebih dulu), dan riwayat ringkas. */
export function bagiPesanan<T extends PesananDashboard>(orders: T[]) {
  const belumBayar = orders.filter((o) => o.status === "pending" && !o.paid_at);
  const berjalan = orders.filter((o) => !["belum_bayar", "selesai", "dibatalkan"].includes(orderStage(o)));
  const utama = berjalan.find((o) => orderStage(o) === "dikirim") ?? berjalan[0] ?? null;
  const riwayat = orders.filter((o) => o !== utama && !belumBayar.includes(o)).slice(0, 3);
  return { belumBayar, utama, riwayat, jumlahBerjalan: berjalan.length };
}

export interface TahapPesanan {
  label: string;
  langkah: string[];
  /** Indeks langkah yang sedang berjalan. */
  kini: number;
  judul: string;
  ket: string;
}

/** Tanggal kalender WIB dari waktu ISO. */
const tanggalWib = (iso: string) => {
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? "" : new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
};

function perkiraanPo(order: PesananDashboard, sekarang: Date): Pick<TahapPesanan, "judul" | "ket"> {
  const sisa = preorderBalanceDue(order);
  const catatanSisa = sisa > 0 ? `Sisa ${rupiah(sisa)} dilunasi sebelum dikirim.` : "";
  const teks = String(order.preorder_estimate || "21 hari").trim();
  // Hanya angka pasti ("21 hari") yang dijadikan tanggal; rentang ("7-10 hari kerja") ditulis apa adanya.
  const hari = /^(\d{1,3})(\s*hari)?$/i.exec(teks)?.[1];
  if (!hari) return { judul: `Perkiraan siap ${teks}`, ket: catatanSisa || "Dihitung sejak pembayaran diterima." };
  const siap = addDaysToDate(tanggalWib(order.paid_at || order.created_at), Number(hari));
  if (!siap || siap < tanggalWib(sekarang.toISOString()))
    return { judul: "Masih kami selesaikan", ket: catatanSisa || "Sudah lewat dari perkiraan. Tanya admin untuk kabar terbarunya." };
  return { judul: `Perkiraan siap ${tglPanjangID(`${siap}T12:00:00`)}`, ket: catatanSisa || `${hari} hari sejak pembayaran diterima.` };
}

export function tahapPesanan(order: PesananDashboard, sekarang = new Date()): TahapPesanan {
  const biasa = ["Dibayar", "Dikemas", "Dikirim", "Sampai"];
  if (isPreorderWaiting(order))
    return { label: "Pre-Order", langkah: ["Dibayar", "Dibuat", "Dikirim", "Sampai"], kini: 1, ...perkiraanPo(order, sekarang) };

  switch (orderStage(order)) {
    case "dikirim": {
      const dasar = { label: "Sedang dikirim", langkah: biasa, kini: 2 };
      if (isGosend(order.shipping_method)) return { ...dasar, judul: "Diantar lewat GoSend", ket: "Kurir menghubungimu saat tiba." };
      const teks = String(order.tracking_status_text || "").trim();
      if (!teks) return { ...dasar, judul: "Paket sudah di tangan kurir", ket: "Posisi paket muncul setelah kurir memindainya." };
      if (/return/i.test(teks)) return { ...dasar, label: "Perlu dicek", judul: "Paket kembali ke penjual", ket: "Tanya admin supaya bisa dikirim ulang." };
      const posisi = customerTrackEvent({ status: teks, location: order.tracking_city || "", dateTime: order.tracking_updated_at || "" } as Parameters<typeof customerTrackEvent>[0]);
      // Nama gudang sortir J&T ("SUB_GATEWAY") tidak berarti apa-apa untuk customer; kotanya sudah ada di keterangan.
      return { ...dasar, judul: /gateway/i.test(teks) ? "Dalam perjalanan" : posisi.title, ket: posisi.detail ? `Terakhir di ${posisi.detail}` : "Diperbarui dari kurir." };
    }
    case "sudah_dipacking":
      return { label: "Sudah dikemas", langkah: biasa, kini: 1, judul: "Menunggu dijemput kurir", ket: order.awb_no ? `Resi ${order.awb_no}` : "" };
    case "menunggu_ongkir":
      return { label: "Diproses", langkah: biasa, kini: 1, judul: "Ongkir sedang dihitung admin", ket: "Pesanan dikirim setelah ongkir diisi." };
    default:
      return { label: "Sedang disiapkan", langkah: biasa, kini: 1, judul: "Pesananmu sedang kami siapkan", ket: "Nomor resi muncul di sini setelah paket dikemas." };
  }
}

export interface StokUkuran {
  product_id: string;
  size: string | null;
  effective_stock: number | null;
  is_sellable: boolean | null;
}

/**
 * Produk yang benar-benar ready di `ukuran` (kosong = ukuran baju apa pun). Satu kartu per nama produk: seri dengan
 * stok terbanyak yang mewakili. Label terlaris/rekomendasi lalu stok terbanyak di depan, diselang-seling per kategori
 * (kategori dengan pilihan terbanyak memulai) supaya deretan pertama tidak berisi satu jenis baju saja.
 */
export function produkReady<T extends { id: string; name: string; category?: string | null; badge_type?: string | null }>(products: T[], stok: StokUkuran[], ukuran: string): T[] {
  const jumlah = new Map<string, number>();
  for (const row of stok) {
    const size = ukuranBaju(row.size);
    if (row.is_sellable === false || !size || (ukuran && size !== ukuran)) continue;
    const n = Number(row.effective_stock) || 0;
    if (n > 0) jumlah.set(row.product_id, (jumlah.get(row.product_id) || 0) + n);
  }
  const wakil = new Map<string, T>();
  for (const p of products) {
    const n = jumlah.get(p.id) || 0;
    const lama = wakil.get(p.name);
    if (n > 0 && (!lama || n > (jumlah.get(lama.id) || 0))) wakil.set(p.name, p);
  }
  const bobot = (p: T) => (p.badge_type === "terlaris" ? 2 : p.badge_type === "rekomendasi" ? 1 : 0);
  const urut = [...wakil.values()].sort((a, b) => bobot(b) - bobot(a) || (jumlah.get(b.id) || 0) - (jumlah.get(a.id) || 0));
  const kategori = new Map<string, T[]>();
  for (const p of urut) kategori.set(p.category || "", [...(kategori.get(p.category || "") || []), p]);
  const baris = [...kategori.values()].sort((a, b) => b.length - a.length);
  return urut.flatMap((_, i) => baris.flatMap((isi) => isi[i] ?? []));
}
