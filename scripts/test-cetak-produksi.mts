/** Cetak massal PDF produksi pre-order. Jalankan: npx tsx scripts/test-cetak-produksi.mts */
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { buildPreorderProductionPdf, buildRekapProduksi, productionPdfFileName, type ProductionPdfItem } from "../src/lib/preorder-production-pdf";
import { produksiKey } from "../src/lib/produksi-key";

const baju = { product_name: "Thobe Latte", series: "Imalah", kain: "B-01", color: "default", size: "M", quantity: 1, is_preorder_item: true };
const cover = { product_name: "Cover & Hanger", size: "ALL SIZE", quantity: 1, is_preorder_item: false };
const po = { preorder_deadline: "2027-01-05", shipping_notes: "Lengan pendek" };
const kunci = produksiKey(po, [baju, cover]);

// Tidak perlu cetak ulang: urutan baris, barang ready, dan spasi catatan tidak mengubah isi PDF.
assert.equal(produksiKey({ ...po, shipping_notes: " Lengan  pendek " }, [cover, baju]), kunci);
assert.equal(produksiKey(po, [baju]), kunci);
// Perlu cetak ulang: ukuran, jumlah, deadline, catatan, atau barang PO baru.
for (const [o, i] of [
  [po, [{ ...baju, size: "L" }]],
  [po, [{ ...baju, quantity: 2 }]],
  [{ ...po, preorder_deadline: "2027-01-09" }, [baju]],
  [{ ...po, shipping_notes: "" }, [baju]],
  [po, [baju, { ...cover, is_preorder_item: true }]],
] as const)
  assert.notEqual(produksiKey(o, [...i]), kunci);

const pesanan = (n: number, items: ProductionPdfItem[] = [baju, cover]) => ({ order_number: `OPS-${n}`, customer_name: "Uji", created_at: "2026-12-22T03:00:00Z", preorder_deadline: "2027-01-05", notes: null, items });
const tigaPo = [pesanan(1), pesanan(2, Array.from({ length: 30 }, () => baju)), pesanan(3)];
const hasil = await buildPreorderProductionPdf(tigaPo);
assert.equal(hasil.totalQty, 32); // barang ready tidak dihitung
assert.equal(hasil.pageCount, 4); // PO 30 baris butuh 2 halaman, PO berikutnya tetap mulai di halaman baru
assert.equal((await PDFDocument.load(hasil.bytes)).getPageCount(), 4);

// Versi ringkas: lembar jumlah + daftar pesanan, jumlah barangnya sama. Satu PO pun boleh.
const ringkas = await buildPreorderProductionPdf(tigaPo, { ringkas: true });
assert.deepEqual([ringkas.totalQty, ringkas.pageCount], [32, 2]);
assert.equal((await buildPreorderProductionPdf([pesanan(1)], { ringkas: true })).pageCount, 2);
// PO yang lebih panjang dari satu halaman tidak hilang dan tidak macet.
const panjang = await buildPreorderProductionPdf([pesanan(1), pesanan(2, Array.from({ length: 120 }, (_, i) => ({ ...baju, size: `U${i}` })))], { ringkas: true });
assert.equal(panjang.totalQty, 121);
assert.ok(panjang.pageCount >= 5 && panjang.pageCount <= 8, String(panjang.pageCount));

// Rekap: barang sama dari PO berbeda dijumlahkan per ukuran; cover dan barang ready tidak ikut; catatan ditandai.
const rekap = buildRekapProduksi([
  pesanan(1),
  { ...pesanan(2, [{ ...baju, size: "Size L", quantity: 3 }, { ...cover, is_preorder_item: true }]), notes: "Lengan pendek" },
  pesanan(3, [{ ...baju, series: "Karim" }]),
]);
assert.deepEqual(rekap.map((r) => [r.nama, r.total, r.adaCatatan]), [["Thobe Latte Imalah", 4, true], ["Thobe Latte Karim", 1, false]]);
assert.deepEqual([...rekap[0].perUkuran], [["M", 1], ["L", 3]]);

const kini = new Date("2026-12-24T18:00:00Z"); // 25 Des 01.00 WIB
assert.equal(productionPdfFileName(["OPS-1"], kini), "PO-Produksi-OPS-1.pdf");
assert.equal(productionPdfFileName(["OPS-1", "OPS-2"], kini), "PO-Produksi-2-pesanan-2026-12-25.pdf");
console.log("OK cetak-produksi");
