/** Jalankan: npx tsx scripts/test-penjualan-admin.mts */
import assert from "node:assert/strict";
import { bandingBulanLalu, buangCoverGratis, potongSampai, growth, hitungClosing, hitungOrderUlang, previousMonth, type LeadBulan } from "../src/lib/ai-closing-lead";
import { aggregateBestSellers, allocateOrderDiscounts, type BestSellerItem } from "../src/lib/best-sellers";
import { isOwnLead } from "../src/lib/lead-guard";

const lead = (pic: string | null, status: string, nominal: number | null, order_number: string | null = null): LeadBulan => ({ pic, status, nominal, order_number });
const rows = [
  lead("Lea", "closing", 500000, "A-1"),
  lead("lea virani", "closing", 300000, "A-1"),
  lead("Lea", "closing", null),
  lead("Lea", "belum_closing", 999999),
  lead("Agent", "closing", 100000, "B-1"),
  lead(null, "closing", 50000),
  lead("Surya", "closing", 200000, "C-1"),
];
const lea = (pic: string | null) => isOwnLead({ name: "Lea Virani", email: "lea@contoh.test", role: "admin" }, pic);
assert.deepEqual(hitungClosing(rows, lea), { count: 3, nominal: 800000, orderNumbers: ["A-1"] });
assert.deepEqual(hitungClosing([], lea), { count: 0, nominal: 0, orderNumbers: [] });
assert.equal(previousMonth("2027-01"), "2026-12");
assert.equal(growth(150, 100), 50);
assert.equal(growth(5, 0), null);

// Cover dan jasa potong ikut: total omzet harus sama dengan nominal pesanan (harga barang dikurangi diskon).
const katalog = [
  { id: "t1", name: "Thobe Hitam", category: "Thobe" },
  { id: "cover-hanger", name: "Cover Hanger", category: "Cover & Hanger" },
  { id: "jasa-potong-panjang", name: "Jasa Potong Panjang", category: "Jasa" },
];
const barang: BestSellerItem[] = [
  { order_id: "o1", product_id: "t1", product_name: "Thobe Hitam", size: "M", quantity: 2, price: 374000 },
  { order_id: "o1", product_id: "cover-hanger", product_name: "Cover & Hanger", color: "Cover Thobe + Hanger", quantity: 2, price: 35000 },
  { order_id: "o1", product_id: "jasa-potong-panjang", product_name: "Jasa Potong Panjang", quantity: 1, price: 35000 },
];
// Diskon Rp35.000 = 1 dari 2 cover gratis: unitnya hilang, total rupiahnya tetap.
const diskon = new Map([["o1", 35000]]);
assert.equal(buangCoverGratis(barang, diskon), 1);
assert.equal(diskon.get("o1"), 0);
allocateOrderDiscounts(barang, diskon);
const lengkap = aggregateBestSellers(barang, katalog, true).series;
assert.equal(lengkap.totals.revenue, 748000 + 70000 + 35000 - 35000);
assert.deepEqual(lengkap.rows.map((r) => r.name).sort(), ["Cover Hanger", "Jasa Potong Panjang", "Thobe Hitam"]);
const biasa = aggregateBestSellers(barang, katalog);
assert.deepEqual(biasa.series.rows.map((r) => r.name), ["Thobe Hitam"]);
assert.equal(biasa.cover.units, 1);
assert.equal(biasa.layanan.units, 1);
// Harga cover lama Rp30.000 yang tertutup diskon, dan cover Rp0, sama-sama gratis.
const lama: BestSellerItem[] = [
  { order_id: "o2", product_id: "cover-hanger", quantity: 1, price: 30000 },
  { order_id: "o2", product_id: "cover-hanger", quantity: 2, price: 0 },
];
assert.equal(buangCoverGratis(lama, new Map([["o2", 30000]])), 3);

// Order ulang: lead closing bulan itu, nomor sama (format bebas), pesanan sejak tanggal lead.
const punya = (kontak: string, tanggal: string, pic = "Lea", status = "closing"): LeadBulan => ({ pic, status, nominal: 1, order_number: "X", kontak, tanggal });
const pesan = (order_number: string, hp: string, created_at: string, total = 400000) => ({ order_number, customer_whatsapp: hp, created_at, status: "diproses", total, shipping_cost: 25000 });
const leadsUji = [punya("081200000001", "2026-12-10"), punya("081200000002", "2026-12-10", "Agent"), punya("081200000003", "2026-12-10", "Lea", "belum_closing"), punya("@akun_ig", "2026-12-10")];
const pesananUji = [
  pesan("U-1", "6281200000001", "2026-12-12T03:00:00Z"),
  pesan("U-2", "0812-0000-0001", "2026-12-09T18:00:00Z"), // 10 Des 01.00 WIB
  pesan("U-3", "081200000001", "2026-12-09T10:00:00Z"), // sebelum lead masuk
  pesan("U-4", "081200000002", "2026-12-12T03:00:00Z"),
  pesan("U-5", "081200000003", "2026-12-12T03:00:00Z"),
  pesan("U-6", "", "2026-12-12T03:00:00Z"),
];
assert.deepEqual(hitungOrderUlang(leadsUji, pesananUji, lea), { count: 2, nominal: 750000, orderNumbers: ["U-2", "U-1"] });
// Closing belum tersambung: pesanan pertamanya bukan order ulang.
assert.deepEqual(hitungOrderUlang([{ ...leadsUji[0], order_number: null }], pesananUji, lea).orderNumbers, ["U-1"]);
assert.deepEqual(hitungOrderUlang([], pesananUji, lea), { count: 0, nominal: 0, orderNumbers: [] });

// Pembanding: bulan berjalan = tanggal yang sama, bulan selesai = sebulan penuh.
const pada = (iso: string) => Date.parse(iso);
assert.equal(bandingBulanLalu("2026-12", pada("2026-12-26T12:00:00Z")).sampai, "2026-11-26");
assert.equal(bandingBulanLalu("2026-12", pada("2026-12-26T12:00:00Z")).label, "1 sampai 26 Nov");
assert.equal(bandingBulanLalu("2026-12", pada("2026-12-31T12:00:00Z")).sampai, "2026-11-30");
assert.equal(bandingBulanLalu("2026-12", pada("2026-12-31T18:00:00Z")).berjalan, false); // sudah 1 Jan WIB
assert.deepEqual([bandingBulanLalu("2026-11", pada("2026-12-26T12:00:00Z"))].map((b) => [b.sampai, b.label, b.berjalan]), [["2026-10-31", "Oktober 2026", false]]);
const potong = potongSampai(
  [{ ...punya("081", "2026-11-20"), order_number: "A" }, { ...punya("082", "2026-11-20"), order_number: "B" }, punya("083", "2026-11-27"), { ...punya("084", "2026-11-26"), order_number: null }],
  [],
  new Map([["A", "2026-11-26"], ["B", "2026-11-28"]]),
  "2026-11-26",
);
// Lead tersambung ke order sesudah tanggal potong, tapi customernya sudah beli sebelumnya: order itulah closing-nya.
const tukar = potongSampai([{ ...punya("081200000009", "2026-11-20"), order_number: "B" }], [pesan("L-1", "081200000009", "2026-11-26T03:00:00Z"), pesan("L-2", "081200000009", "2026-11-29T03:00:00Z")], new Map([["B", "2026-11-28"]]), "2026-11-26");
assert.deepEqual([tukar.rows[0].status, tukar.rows[0].nominal, tukar.rows[0].order_number, tukar.orders.length], ["closing", 375000, "L-1", 0]);
assert.deepEqual(potong.rows.map((r) => [r.kontak, r.status, r.nominal]), [["081", "closing", 1], ["082", "belum_closing", 0], ["084", "closing", 1]]);
console.log("OK");
