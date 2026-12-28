import assert from "node:assert/strict";
import { pesanPelunasanPO } from "../src/lib/pesan-pelunasan";

const cover = { product_name: "Cover & Hanger", color: "Cover Thobe + Hanger", size: "ALL SIZE", quantity: 1 };
const teks = pesanPelunasanPO({
  order_number: "OPS-20261219-146", balance_due: 207800,
  items: [{ product_name: "Thobe Superblack", series: "Imalah", color: "default", size: "XL", quantity: 1 }, cover],
});
assert.equal(teks, `Halo Ka, pre-ordernya sudah jadi.

No. pesanan: OPS-20261219-146
1 x Thobe Superblack Imalah, size XL
1 x Cover Thobe + Hanger

Tinggal pelunasan sisanya ya:
Rp207.800

Transfer ke:
Bank BSI 7153280058
a.n. Ardo Babus Abdullah

Kalau sudah transfer, kirim bukti transfernya di sini ya. Paketnya langsung saya siapkan untuk dikirim.`);

// Seri/warna yang sudah ada di nama tidak ditulis dobel; seri kosong ("-"/"default") tidak ikut.
const baris = (item: any) => pesanPelunasanPO({ order_number: "X", balance_due: 1, items: [item] }).split("\n")[3];
assert.equal(baris({ product_name: "Thobe Latte — Jiharkah", series: "Jiharkah", color: "Latte", size: "M", quantity: 2 }), "2 x Thobe Latte — Jiharkah, size M");
assert.equal(baris({ product_name: "Thobe", series: "-", color: "Broken White", size: "L", quantity: 1 }), "1 x Thobe Broken White, size L");
assert.equal(baris({ product_name: "Koko Black Lengan Pendek", color: "default", size: "L", quantity: 1 }), "1 x Koko Black Lengan Pendek, size L");
assert.equal(baris({ product_name: "Kabak", color: "Kabak 04", size: "ALL SIZE", quantity: 1 }), "1 x Kabak 04");
console.log("OK pesan pelunasan");
