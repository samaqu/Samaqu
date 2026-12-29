// npx tsx scripts/test-chat-kartu.mts
import assert from "node:assert/strict";
import { kartuUntukJawaban, normalUkuran } from "../src/lib/chat-kartu";
const kartu: { id: string; price: number; sizePrices?: Record<string, number> }[] = [
  { id: "kandora", price: 374000, sizePrices: { L: 374000 } },
  { id: "b01", price: 359000, sizePrices: { L: 359000, "3XL": 394000 } },
  { id: "c01", price: 284000, sizePrices: { L: 284000 } },
  { id: "kabak", price: 50000 },
];
assert.deepEqual(kartuUntukJawaban(kartu, "pasnya size 3XL Ka.").map((k) => [k.id, k.price]), [["b01", 394000]]);
assert.deepEqual(kartuUntukJawaban(kartu, "size L masih ada Ka"), kartu);
assert.deepEqual([normalUkuran("2xl"), normalUkuran("XXXL"), normalUkuran(" m ")], ["XXL", "3XL", "M"]);
console.log("chat kartu OK");
