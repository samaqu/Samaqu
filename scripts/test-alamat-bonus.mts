/** Jalankan: npx tsx scripts/test-alamat-bonus.mts */
import assert from "node:assert/strict";
import { alamatSudahDipakai } from "../src/lib/promo/alamat-bonus";

const A = "PERUM CONTOH INDAH, JL.MELATI II NO 13 RT 01/RW 002";
const pertama = { shipping_address: A, customer_whatsapp: "080000000001", status: "pending" };

// Kejadian 2 Jan 2027: nomor beda, pesanan pertama belum dibayar.
assert.equal(alamatSudahDipakai(A, "080000000002", [pertama]), true);
assert.equal(alamatSudahDipakai("perum contoh indah jl melati ii no.13, rt 01 rw 002", "0859", [pertama]), true);
// Nomor yang sama mengulang pesanan yang belum dibayar: bonus tetap ada.
assert.equal(alamatSudahDipakai(A, "+62 800-0000-0001", [pertama]), false);
assert.equal(alamatSudahDipakai(A, "080000000001", [{ ...pertama, status: "diproses" }]), true);
// Dibatalkan, rumah lain, dan alamat terlalu pendek tidak dihitung.
assert.equal(alamatSudahDipakai(A, "0859", [{ ...pertama, status: "dibatalkan" }]), false);
assert.equal(alamatSudahDipakai(A.replace("13", "14"), "0859", [pertama]), false);
assert.equal(alamatSudahDipakai("Depok", "0859", [{ ...pertama, shipping_address: "depok" }]), false);
console.log("alamat bonus: semua lulus");
