import assert from "node:assert/strict";
import { diskonPersen } from "../src/lib/transaksi.ts";
assert.equal(diskonPersen(359000, "5"), 17950);
assert.equal(diskonPersen(359000, "7,5"), 26925);
assert.equal(diskonPersen(359000, "150"), 359000);
for (const kosong of ["", ",", "1,2,3", null]) assert.equal(diskonPersen(359000, kosong), 0);
console.log("diskon persen OK");
