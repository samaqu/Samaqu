/** Asisten mencari kode pos sendiri, tidak menebak kalau ragu. npx tsx scripts/test-asisten-kodepos.mts */
import assert from "node:assert/strict";
import { lengkapiKodePos, susunClosing } from "../src/lib/ai/kartu-closing";
import { kodePosDariKelurahan } from "../src/lib/kodepos-kelurahan";
import { kodePosDariWilayah } from "../src/lib/kodepos";
import { KASUS_TOOLS } from "../src/lib/ai/admin-kasus";

const cari = (kota: string, kec: string, kel: string) => (kel ? kodePosDariKelurahan(kota, kec, kel) : kodePosDariWilayah(kota, kec));
const alamat = { nama: "Budi", alamat: "Jl. Contoh 1", kelurahan: "Kel. Krendang", kecamatan: "Tambora", kota: "Kota Jakarta Barat", provinsi: "DKI Jakarta" };
const isi = (x: object = {}) => lengkapiKodePos({ ...alamat, ...x }, cari) as any;

// Kasus 29 Des 2026: kelurahan jelas = langsung terisi dan kartunya jadi.
for (const kota of ["Jakarta Barat", "Kota Jakarta Barat"]) assert.equal(isi({ kota }).input.kode_pos, "11260", kota);
assert.match(isi().catatan, /11260 dicari dari kelurahan/);
const kartu = susunClosing({ ...isi().input, nominal: 383000, ongkir: 9000, barang: [{ product_id: "n", size: "XS", quantity: 1 }] }, [{ id: "n", name: "Thobe Navy", price: 374000 }], [{ product_id: "n", color: "default", size: "XS" }]) as any;
assert.equal(kartu.args.kode_pos, "11260");

// Kode dari customer tidak ditimpa. Kelurahan kosong/salah di kecamatan berkode banyak = tanya, bukan ditebak.
assert.deepEqual(isi({ kode_pos: "11270" }), { input: { ...alamat, kode_pos: "11270" }, catatan: "" });
assert.match(isi({ kelurahan: "" }).error, /Kelurahan belum diisi/);
assert.match(isi({ kelurahan: "Tidak Ada" }).error, /tidak pasti.*11260/);
assert.match((lengkapiKodePos(alamat, (_a, _b, kel) => (kel ? ["1", "2"] : [])) as any).error, /tidak pasti/);
// Wilayah tidak dikenal: jatuh ke pesan "data belum lengkap" yang lama.
const asing = isi({ kota: "Antah", kecamatan: "Berantah" });
assert.equal(asing.input.kode_pos, undefined);
assert.match((susunClosing({ ...asing.input, nominal: 1, barang: [{}] }, [], []) as any).error, /kode_pos/);

for (const nama of ["usul_closing", "usul_preorder"]) {
  const t = KASUS_TOOLS.find((x: any) => x.function.name === nama) as any;
  assert.ok(!t.function.parameters.required.includes("kode_pos"), nama);
  assert.ok(t.function.parameters.required.includes("nama"), nama);
}
console.log("asisten kode pos OK");
