/** Aturan dashboard customer. Jalankan: npx tsx scripts/test-dashboard-akun.mts */
import assert from "node:assert/strict";
import { bagiPesanan, produkReady, tahapPesanan, ukuranBaju, ukuranTerakhir, type PesananDashboard } from "../src/lib/dashboard-akun";

const kini = new Date("2026-12-24T05:00:00Z");
const o = (id: string, x: Partial<PesananDashboard> = {}): PesananDashboard => ({ id, status: "diproses", created_at: "2026-12-23T03:00:00Z", paid_at: "2026-12-23T03:00:00Z", total: 359000, order_items: [{ size: "M" }], ...x });

assert.deepEqual(["Size M", "xxl", "ALL SIZE", null, "3XL"].map(ukuranBaju), ["M", "XXL", "", "", "3XL"]);
assert.equal(ukuranTerakhir([o("a", { status: "dibatalkan", order_items: [{ size: "S" }] }), o("b", { order_items: [{ size: "ALL SIZE" }, { size: "Size L" }] })]), "L");
assert.equal(ukuranTerakhir([]), "");

// Paket di jalan ditonjolkan lebih dulu daripada pesanan yang lebih baru; yang belum bayar tidak masuk riwayat.
const kirim = o("kirim", { status: "dikirim", awb_no: "JO1", shipping_status: "dikirim", tracking_status_code: 100 });
const b = bagiPesanan([o("bayar", { status: "pending", paid_at: null }), o("baru"), kirim, o("selesai", { status: "selesai" })]);
assert.equal(b.utama?.id, "kirim");
assert.deepEqual([b.belumBayar.map((x) => x.id), b.riwayat.map((x) => x.id), b.jumlahBerjalan], [["bayar"], ["baru", "selesai"], 2]);

// Pre-Order: angka pasti jadi tanggal, rentang ditulis apa adanya, lewat perkiraan tidak menampilkan tanggal lampau.
const po = { is_preorder: true, preorder_estimate: "21 hari" };
assert.equal(tahapPesanan(o("po", po), kini).judul, "Perkiraan siap 13 Januari 2027");
assert.equal(tahapPesanan(o("po", { ...po, preorder_estimate: "7-10 hari kerja" }), kini).judul, "Perkiraan siap 7-10 hari kerja");
assert.equal(tahapPesanan(o("po", { ...po, paid_at: "2026-11-20T03:00:00Z" }), kini).judul, "Masih kami selesaikan");
assert.match(tahapPesanan(o("po", { ...po, preorder_dp_amount: 179500 }), kini).ket, /Sisa Rp179\.500/);
assert.equal(tahapPesanan(o("po", { ...po, preorder_ready_at: "2026-12-23T07:00:00Z" }), kini).label, "Sedang disiapkan");

// Pengiriman
const jalan = (x: Partial<PesananDashboard>) => tahapPesanan({ ...kirim, ...x }, kini);
assert.equal(jalan({ tracking_status_text: "Paket akan dikirimkan ke SUB_GATEWAY", tracking_city: "DEPOK" }).judul, "Dalam perjalanan");
assert.equal(jalan({ tracking_status_text: "Paket akan dikirim ke alamat penerima" }).judul, "Kurir sedang mengantar ke alamatmu");
assert.equal(jalan({ tracking_status_text: "Package returned to seller", tracking_status_code: 402 }).judul, "Paket kembali ke penjual");
assert.equal(jalan({ shipping_method: "GoSend SAMAQU", awb_no: null }).judul, "Diantar lewat GoSend");
assert.equal(tahapPesanan(o("x", { awb_no: "JO2", shipping_status: "menunggu_pickup" }), kini).label, "Sudah dikemas");

// Produk ready: satu kartu per nama, stok 0 dan varian tak dijual dilewati, terlaris di depan.
const stok = (product_id: string, size: string, effective_stock: number, is_sellable = true) => ({ product_id, size, effective_stock, is_sellable });
const produk = [{ id: "n1", name: "Navy" }, { id: "n2", name: "Navy" }, { id: "k", name: "Krem", badge_type: "terlaris" }, { id: "h", name: "Habis" }, { id: "t", name: "Tidak dijual" }];
const rows = [stok("n1", "M", 1), stok("n2", "Size M", 5), stok("k", "M", 1), stok("h", "M", 0), stok("h", "L", 9), stok("t", "M", 9, false)];
assert.deepEqual(produkReady(produk, rows, "M").map((p) => p.id), ["k", "n2"]);
assert.deepEqual(produkReady(produk, rows, "").map((p) => p.id), ["k", "h", "n2"]);
// Kategori diselang-seling, tidak ada produk yang hilang.
const campur = [["v1", "Vest"], ["v2", "Vest"], ["t1", "Thobe"], ["t2", "Thobe"], ["t3", "Thobe"]].map(([id, category]) => ({ id, name: id, category }));
assert.deepEqual(produkReady(campur, campur.map((p) => stok(p.id, "M", p.category === "Vest" ? 9 : 1)), "M").map((p) => p.id), ["t1", "v1", "t2", "v2", "t3"]);
console.log("OK dashboard-akun");
