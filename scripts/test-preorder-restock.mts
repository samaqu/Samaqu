import assert from "node:assert/strict";
import { restockRows, defaultIncoming, afterArrival, stockInItems, clampQty } from "../src/lib/preorder-restock";

const line = (o: any) => ({ product_name: "Thobe Superblack", series: "Imalah", color: "default", size: "XL", needed: 2, stock: 0, pool: "p1||default||XL", poolProduct: "p1", product_id: "thobe-superblack-imalah", ...o });

// satu kolam dari dua series: kebutuhan dijumlah, stok dihitung sekali
const rows = restockRows([
  line({}),
  line({ series: "Karim", needed: 1, product_id: "thobe-superblack-karim" }),
  line({ size: "L", pool: "p1||default||L", needed: 1, stock: 5, product_id: "thobe-superblack-imalah" }),
]);
assert.equal(rows.length, 2);
const xl = rows.find((r) => r.size === "XL")!;
assert.equal(xl.need, 3); assert.equal(xl.stock, 0); assert.equal(xl.short, 3);
assert.deepEqual(xl.series, ["Imalah", "Karim"]);
assert.equal(xl.product_id, "thobe-superblack-imalah");
assert.equal(rows[0].size, "XL", "yang kurang di atas");
assert.equal(rows.find((r) => r.size === "L")!.short, 0);

const inc = defaultIncoming(rows);
assert.equal(inc[xl.pool], 3); assert.equal(inc["p1||default||L"], 0);
assert.deepEqual(afterArrival(xl, 2), { qty: 2, stockAfter: 2, stillShort: 1 });
assert.deepEqual(afterArrival(xl, 5), { qty: 5, stockAfter: 5, stillShort: 0 });
assert.deepEqual(afterArrival(xl, "abc"), { qty: 0, stockAfter: 0, stillShort: 3 });

const items = stockInItems(rows, inc);
assert.deepEqual(items, [{ product_id: "thobe-superblack-imalah", variant_color: "default", variant_size: "XL", qty: 3, total_price: 0 }]);
assert.equal(stockInItems(rows, {}).length, 0);
assert.equal(clampQty(-4), 0); assert.equal(clampQty(2.6), 3); assert.equal(clampQty(99999), 9999); assert.equal(clampQty(null), 0);
console.log("preorder-restock OK");
