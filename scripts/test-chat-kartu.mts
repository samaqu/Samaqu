// npx tsx scripts/test-chat-kartu.mts
import assert from "node:assert/strict";
import { kartuUntukJawaban, normalUkuran, ringkasUkuran } from "../src/lib/chat-kartu";
const kartu: { id: string; price: number; sizePrices?: Record<string, number>; po?: boolean }[] = [
  { id: "kandora", price: 374000, sizePrices: { L: 374000 } },
  { id: "b01", price: 359000, sizePrices: { L: 359000, "3XL": 394000 }, po: true },
  { id: "c01", price: 284000, sizePrices: { L: 284000 } },
  { id: "kabak", price: 50000 },
];
assert.deepEqual(kartuUntukJawaban(kartu, "pasnya size 3XL Ka.").map((k) => [k.id, k.price]), [["b01", 394000]]);
assert.deepEqual(kartuUntukJawaban(kartu, "size L masih ada Ka"), kartu);
assert.deepEqual(kartuUntukJawaban(kartu, "XL lagi kosong Ka, tapi bisa pre-order.").map((k) => k.id), ["b01"]);
assert.deepEqual(kartuUntukJawaban([kartu[2]], "belum bisa pre-order Ka"), [kartu[2]]);
assert.deepEqual(kartuUntukJawaban(kartu, "Navy XL kosong Ka, dan belum bisa pre-order."), kartu);
const sb = (series: string, xl: number) => ({ nama: "Thobe Superblack", kain: "B-01", series, ukuran: [{ size: "XXL", stok: 0, po: true }, { size: "XL", stok: xl, po: xl === 0 }] });
assert.equal(
  ringkasUkuran([sb("Jiharkah", 0), sb("Nahawand", 13)]),
  "* Thobe Superblack kain B-01 -> XL: ADA di Nahawand; pre-order di Jiharkah | XXL: kosong di semua series, PRE-ORDER BISA di Jiharkah, Nahawand",
);
assert.match(ringkasUkuran([{ nama: "Thobe Navy", kain: "B-01", series: "Imron", ukuran: [{ size: "L", stok: 0, po: false }] }]), /L: kosong di semua series, pre-order tidak bisa/);
const warna = [{ name: "Thobe Latte", price: 1 }, { name: "Thobe Navy C-01", price: 2 }, { name: "Thobe Mint", price: 3 }];
assert.deepEqual(kartuUntukJawaban(warna, "Navy lagi kosong, yang masih ada Mint Ka.").map((k) => k.name), ["Thobe Navy C-01", "Thobe Mint"]);
assert.deepEqual(kartuUntukJawaban(warna, "Mau yang mana Ka?"), warna);
assert.deepEqual([normalUkuran("2xl"), normalUkuran("XXXL"), normalUkuran(" m ")], ["XXL", "3XL", "M"]);
console.log("chat kartu OK");
