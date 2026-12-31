// npx tsx scripts/test-asisten-closing.mts
import assert from "node:assert/strict";
import { susunClosing } from "../src/lib/ai/kartu-closing";

const produk = [
  { id: "kandora-mint", name: "Kandora Mint", price: 374000 },
  { id: "cover-hanger", name: "Cover & Hanger", price: 35000 },
];
const varian = [
  { product_id: "kandora-mint", color: "Mint", size: "XS" },
  { product_id: "cover-hanger", color: "Cover Thobe + Hanger", size: "ALL SIZE" },
];
const dasar = {
  nama: "Budi", alamat: "Jl. Contoh 1", kecamatan: "Lemahsugih", kota: "Majalengka", provinsi: "Jawa Barat", kode_pos: "45465",
  ongkir: 16000, nominal: 390000,
  barang: [{ product_id: "kandora-mint", size: "XS", quantity: 1 }, { product_id: "cover-hanger", size: "ALL SIZE", quantity: 1 }],
};
const susun = (x: object = {}) => susunClosing({ ...dasar, ...x }, produk, varian) as any;

// Invoice "Cover Thobe + Hanger: Free" (kasus SMQ-20261231-177): tagihan pas dengan transfer.
const gratis = susun({ diskon: 35000 });
assert.equal(gratis.args.diskon, 35000);
assert.equal(gratis.args.catatan_lebih_bayar, "");
assert.match(gratis.ringkas, /Diskon Rp35\.000\nTagihan Rp390\.000 · Transfer Rp390\.000$/);
assert.match(gratis.args.pesanan, /Diskon - Rp35\.000/);

// Cover dibeli tapi transfer kurang: tetap ditandai KURANG, tidak dianggap gratis.
const kurang = susun();
assert.equal(kurang.args.diskon, 0);
assert.match(kurang.ringkas, /KURANG Rp35\.000/);
assert.doesNotMatch(kurang.ringkas, /Diskon/);

// Cover dibeli dan dibayar lunas.
const lunas = susun({ nominal: 425000 });
assert.doesNotMatch(lunas.ringkas, /KURANG|LEBIH|Diskon/);

assert.match(susun({ diskon: 500000 }).error, /Diskon lebih besar/);
console.log("asisten closing: semua lulus");
