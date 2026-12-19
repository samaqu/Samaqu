import assert from "node:assert/strict";
import { parseEditedPreorderDp } from "../src/lib/preorder";
import { buildPreorderDpUpdatedMessage } from "../src/lib/fonnte";

const ok = (raw: unknown, total: number, current: number) => parseEditedPreorderDp(raw, total, current);

// DP baru valid
assert.deepEqual(ok("300000", 1000000, 500000), { ok: true, value: 300000 });
assert.deepEqual(ok(300000, 1000000, 500000), { ok: true, value: 300000 });
// kosong TIDAK jatuh ke 50%
assert.equal(ok("", 1000000, 400000).ok, false);
assert.equal(ok(undefined, 1000000, 400000).ok, false);
// sama dengan yang tersimpan
assert.equal(ok("500000", 1000000, 500000).ok, false);
// >= total, 0, huruf, desimal
assert.equal(ok("1000000", 1000000, 500000).ok, false);
assert.equal(ok("0", 1000000, 500000).ok, false);
assert.equal(ok("abc", 1000000, 500000).ok, false);
assert.equal(ok("1.5", 1000000, 500000).ok, false);

const msg = buildPreorderDpUpdatedMessage({ customerName: "Galih", orderNumber: "SMQ-1", total: 1000000, dp: 300000, balance: 700000 });
assert.ok(msg.includes("SMQ-1") && msg.includes("300.000") && msg.includes("700.000"));
console.log("preorder-dp-edit OK");
