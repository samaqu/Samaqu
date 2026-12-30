import assert from "node:assert/strict";
import {
  WEB_PO_ESTIMATE, canWebPreorder, formatReadyDate, isWebPreorderProduct, webPreorderColor,
  webPreorderDeadline, webPreorderReadyDate,
} from "../src/lib/preorder-web";

// Warna dari nama produk (kolom color varian = "default")
assert.equal(webPreorderColor("Thobe Latte"), "Latte");
assert.equal(webPreorderColor("Thobe Deep Maroon"), "Deep Maroon");
assert.equal(webPreorderColor("Thobe  broken   white"), "Broken White");
assert.equal(webPreorderColor("Thobe Navy"), null);
assert.equal(webPreorderColor("Thobe Maroon C-01"), null); // bukan Deep Maroon

// Eligibility produk
assert.ok(isWebPreorderProduct({ category: "Thobe", name: "Thobe Superblack", kain: "B-01" }));
assert.ok(isWebPreorderProduct({ category: "Thobe", name: "Thobe Deep Maroon", kain: "B-02" }));
assert.ok(isWebPreorderProduct({ category: "Thobe", name: "Thobe Grey Indigo", kain: "B-01" }));
assert.ok(!isWebPreorderProduct({ category: "Kandora", name: "Kandora Grey Indigo", kain: "B-01" }));
// Kain C-01 (dan kain yang tidak diketahui) tidak bisa PO walau warnanya sama
assert.ok(!isWebPreorderProduct({ category: "Thobe", name: "Thobe Superblack C-01", kain: "C-01" }));
assert.ok(!isWebPreorderProduct({ category: "Thobe", name: "Thobe Superblack" }));
assert.ok(!isWebPreorderProduct({ category: "Kandora", name: "Kandora Superblack", kain: "B-01" }));
assert.ok(!isWebPreorderProduct({ category: "Thobe", name: "Thobe Navy", kain: "B-01" }));
assert.ok(!isWebPreorderProduct(null));

// PO hanya saat stok efektif 0
const latte = { category: "Thobe", name: "Thobe Latte", kain: "B-01" };
assert.ok(canWebPreorder(latte, 0));
assert.ok(!canWebPreorder(latte, 1));
assert.ok(!canWebPreorder(latte, null));
assert.ok(!canWebPreorder({ category: "Thobe", name: "Thobe Navy", kain: "B-01" }, 0));

// Tanggal: 22 Des 2026 siang WIB → deadline produksi +14, siap +21
const now = new Date("2026-12-22T06:00:00Z");
assert.equal(webPreorderDeadline(now), "2027-01-05");
assert.equal(webPreorderReadyDate(now), "2027-01-12");
// Lewat tengah malam WIB (UTC masih hari sebelumnya) memakai tanggal WIB
assert.equal(webPreorderReadyDate(new Date("2026-12-22T18:30:00Z")), "2027-01-13");
assert.equal(formatReadyDate("2027-01-12"), "12 Jan 2027");
assert.equal(WEB_PO_ESTIMATE, "21 hari");
console.log("test-preorder-web: OK");

// ── Aturan server (validateWebPreorderLines) ──
import { validateWebPreorderLines, WEB_PO_MAX_QTY } from "../src/lib/preorder-web";
import { variantKey } from "../src/lib/preorder";

const products: Record<string, { name: string; category: string; kain: string }> = {
  "thobe-latte-karim": { name: "Thobe Latte", category: "Thobe", kain: "B-01" },
  "thobe-superblack-c-01": { name: "Thobe Superblack C-01", category: "Thobe", kain: "C-01" },
  "thobe-navy-karim": { name: "Thobe Navy", category: "Thobe", kain: "B-01" },
  "kandora-superblack": { name: "Kandora Superblack", category: "Kandora", kain: "B-01" },
};
const key = (id: string, size: string) => variantKey({ product_id: id, color: "default", size });
const stock = new Map<string, number>([
  [key("thobe-latte-karim", "M"), 0], // kosong → boleh PO
  [key("thobe-latte-karim", "S"), 3], // ada stok → tidak boleh PO
  [key("thobe-navy-karim", "M"), 0],
  [key("kandora-superblack", "M"), 0],
]);
const line = (productId: string, size = "M", quantity = 1) => ({ productId, name: products[productId]?.name ?? productId, color: "default", size, quantity });
const check = (over: Partial<Parameters<typeof validateWebPreorderLines>[0]> = {}) =>
  validateWebPreorderLines({ lines: [line("thobe-latte-karim")], consent: true, paymentType: "mayar", stock, productOf: (id) => products[id], ...over });

// READY saja (tanpa baris PO): tidak ada pemeriksaan PO sama sekali, bahkan tanpa persetujuan
assert.deepEqual(check({ lines: [], consent: undefined, paymentType: "cod" }), { ok: true });

// PO valid (ukuran kosong, thobe Latte, lunas online, setuju)
assert.deepEqual(check(), { ok: true });
// PO + transfer bank manual juga boleh (bayar di muka)
assert.deepEqual(check({ paymentType: "bank" }), { ok: true });
// CAMPURAN: yang divalidasi hanya baris PO; baris ready urusan jalur stok biasa. Dua baris PO valid → ok
assert.deepEqual(check({ lines: [line("thobe-latte-karim", "M", 2)] }), { ok: true });

// Gagal: tanpa persetujuan
const noConsent = check({ consent: false });
assert.ok(!noConsent.ok && noConsent.code === "preorder_consent" && noConsent.status === 400);
// Gagal: COD
const cod = check({ paymentType: "cod" });
assert.ok(!cod.ok && cod.code === "preorder_no_cod");
// Gagal: warna tidak termasuk 4 warna PO
const navy = check({ lines: [line("thobe-navy-karim")] });
assert.ok(!navy.ok && navy.code === "preorder_not_allowed");
// Gagal: kain C-01
const c01 = check({ lines: [line("thobe-superblack-c-01")] });
assert.ok(!c01.ok && c01.code === "preorder_not_allowed");
// Gagal: bukan thobe
const kandora = check({ lines: [line("kandora-superblack")] });
assert.ok(!kandora.ok && kandora.code === "preorder_not_allowed");
// Gagal: stok efektif > 0 (jangan menjual PO untuk barang yang ada)
const inStock = check({ lines: [line("thobe-latte-karim", "S")] });
assert.ok(!inStock.ok && inStock.code === "preorder_in_stock" && inStock.status === 409);
// Gagal: ukuran/varian tidak ada
const missing = check({ lines: [line("thobe-latte-karim", "XXL")] });
assert.ok(!missing.ok && missing.code === "preorder_variant_missing");
// Gagal: ukuran kosong
const noSize = check({ lines: [{ ...line("thobe-latte-karim"), size: "" }] });
assert.ok(!noSize.ok && noSize.code === "preorder_size");
// Gagal: jumlah di luar batas atau bukan bilangan bulat
assert.ok(!check({ lines: [line("thobe-latte-karim", "M", WEB_PO_MAX_QTY + 1)] }).ok);
assert.ok(!check({ lines: [line("thobe-latte-karim", "M", 0)] }).ok);
assert.ok(!check({ lines: [line("thobe-latte-karim", "M", 1.5)] }).ok);
// Gagal: satu baris PO buruk menggagalkan seluruh pesanan campuran
assert.ok(!check({ lines: [line("thobe-latte-karim"), line("thobe-navy-karim")] }).ok);
console.log("test-preorder-web (aturan server): OK");

// ── Ubah item PO: website boleh selama menunggu stok, open order tidak ──
import { orderEditGuard } from "../src/lib/order-edit";
const po = { order_number: "SMQ-1", source: "website", status: "pending", is_preorder: true, preorder_ready_at: null, stock_reserved: false };
const web = orderEditGuard(po);
assert.ok(web.canEdit && web.preorder === true && web.sourceGroup === "website");
assert.ok(orderEditGuard({ ...po, status: "diproses" }).canEdit);
assert.ok(!orderEditGuard({ ...po, status: "dibatalkan" }).canEdit);
assert.ok(!orderEditGuard({ ...po, order_number: "CYO-1" }).canEdit);
assert.ok(orderEditGuard({ ...po, source: "whatsapp" }).canEdit);
console.log("test-preorder-web (ubah item): OK");
