import assert from "node:assert/strict";
import { kodePosDariWilayah } from "../src/lib/kodepos";

// Server /api/orders memakai kandidat pertama saat form tidak mengirim kode pos.
const kasus: Array<[string, string]> = [
  ["KOTA BEKASI", "Bekasi Barat"],
  ["KOTA ADM. JAKARTA BARAT", "Cengkareng"],
  ["KOTA DEPOK", "Cimanggis"],
  ["KAB. BOGOR", "Cibinong"],
  ["KOTA BANDUNG", "Coblong"],
];
for (const [kota, kec] of kasus) {
  const hasil = kodePosDariWilayah(kota, kec);
  console.log(kota, "|", kec, "->", hasil.join(", ") || "(kosong)");
  assert.ok(hasil.length > 0 && /^\d{5}$/.test(hasil[0]), `kode pos ${kota}/${kec} tidak ketemu`);
}
assert.deepEqual(kodePosDariWilayah("KOTA BEKASI", ""), []);
console.log("kodepos otomatis OK");
