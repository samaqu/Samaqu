/** Kalimat daftar menu Return. Jalankan: npx tsx scripts/test-retur-tampilan.mts */
import assert from "node:assert/strict";
import { bandingkanBarang, perluDiproses, sisiTukar, statusRetur } from "../src/lib/retur-tampilan";

const seri = (id: string) => ({ karim: "Karim", jiharkah: "Jiharkah" })[id] ?? "";
const lama = { product_id: "karim", product_name: "Thobe Deep Maroon", color: "default", size: "M" };

// Ukuran sama tapi series diganti: dulu tertulis "M → M" tanpa penjelasan.
const series = bandingkanBarang({ ...lama, replacement_product_id: "jiharkah", replacement_product_name: "Thobe Deep Maroon", replacement_series: "Jiharkah", replacement_color: "default", replacement_size: "M" }, seri);
assert.deepEqual([series.ganti, series.dari.rincian, series.jadi.rincian], ["Ganti series", "Karim", "Jiharkah"]);
const ukuran = bandingkanBarang({ ...lama, replacement_size: "L" }, seri);
assert.deepEqual([ukuran.ganti, ukuran.jadi], ["Ganti ukuran", { nama: "Thobe Deep Maroon", rincian: "Karim", ukuran: "L" }]);
assert.equal(bandingkanBarang({ ...lama, replacement_product_id: "jiharkah", replacement_product_name: "Thobe Deep Maroon", replacement_size: "L" }, seri).ganti, "Ganti series dan ukuran");
const produk = bandingkanBarang({ product_id: "kb", product_name: "Kandora Broken White", color: "Broken White", size: "L", replacement_product_id: "kg", replacement_product_name: "Kandora Grey Indigo", replacement_color: "Grey Indigo", replacement_size: "L" }, seri);
assert.deepEqual([produk.ganti, produk.dari.rincian, produk.jadi.nama, produk.jadi.rincian], ["Ganti produk", "", "Kandora Grey Indigo", ""]);

// Kartu HP: yang besar hanya hal yang berubah.
assert.deepEqual(sisiTukar(ukuran), { judul: "Thobe Deep Maroon, Karim", dari: { besar: "M", kecil: "" }, jadi: { besar: "L", kecil: "" } });
assert.deepEqual(sisiTukar(series), { judul: "Thobe Deep Maroon", dari: { besar: "Karim", kecil: "Ukuran M" }, jadi: { besar: "Jiharkah", kecil: "Ukuran M" } });
assert.deepEqual(sisiTukar(produk), { judul: "", dari: { besar: "Kandora Broken White", kecil: "Ukuran L" }, jadi: { besar: "Kandora Grey Indigo", kecil: "Ukuran L" } });

assert.equal(statusRetur({ type: "tukar_size", status: "barang_diterima" }), "Kirim pengganti");
assert.equal(statusRetur({ type: "return", status: "barang_diterima" }), "Tinggal diselesaikan");
assert.deepEqual(["diajukan", "disetujui", "barang_diterima", "pengganti_dikirim", "selesai", "ditolak", "dibatalkan"].map((status) => perluDiproses({ status })), [true, true, true, true, false, false, false]);
console.log("OK retur-tampilan");
