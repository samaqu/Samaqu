import assert from "node:assert/strict";
import { applyFilters, urutkanUkuran, warnaProduk, type FilterState } from "../src/lib/katalog-filter";

type P = { id: string; name: string; colors: string[]; price: number };
const produk: P[] = [
  { id: "t1", name: "Thobe Latte", colors: ["default"], price: 389000 },
  { id: "t2", name: "Thobe Navy C-01", colors: ["default"], price: 359000 },
  { id: "t3", name: "Thobe Navy", colors: ["default"], price: 389000 },
  { id: "k1", name: "Koko Tahsin Series Warm Taupe", colors: ["Warm Taupe"], price: 329000 },
  { id: "v1", name: "Vest Duha Series Dark Taupe ", colors: ["Dark Taupe"], price: 299000 },
  { id: "v2", name: "Vest Duha Series Jetblack", colors: ["default"], price: 299000 },
];
const kosong: FilterState = { sizes: [], colors: [], priceRange: null };
const ukuran: Record<string, string[]> = { t1: ["S", "M"], t2: ["XL"], t3: [], k1: ["M", "XL"], v1: ["L"], v2: [] };
const ada = (p: P) => ukuran[p.id];
const id = (hasil: P[]) => hasil.map((p) => p.id).join(",");

// warna: dari data, atau dari nama (awalan jenis dan kode kain dibuang)
assert.deepEqual(warnaProduk(produk[0]), ["Latte"]);
assert.deepEqual(warnaProduk(produk[1]), ["Navy"]);
assert.deepEqual(warnaProduk(produk[3]), ["Warm Taupe"]);
assert.deepEqual(warnaProduk(produk[5]), ["Jetblack"]);

// filter warna sekarang menemukan thobe (dulu 0 karena kolom warna "default"), dan Navy C-01 ikut Navy
assert.equal(id(applyFilters(produk, { ...kosong, colors: ["Latte"] })), "t1");
assert.equal(id(applyFilters(produk, { ...kosong, colors: ["Navy"] })), "t2,t3");
assert.equal(id(applyFilters(produk, { ...kosong, colors: ["dark taupe"] })), "v1");

// filter ukuran: hanya yang masih ada stok ukuran itu
assert.equal(id(applyFilters(produk, { ...kosong, sizes: ["XL"] }, ada)), "t2,k1");
assert.equal(id(applyFilters(produk, { ...kosong, sizes: ["S", "L"] }, ada)), "t1,v1");
// stok belum termuat (null): jangan mengosongkan katalog
assert.equal(applyFilters(produk, { ...kosong, sizes: ["XL"] }, () => null).length, produk.length);
// tanpa fungsi ukuran: perilaku lama (tidak menyaring ukuran)
assert.equal(applyFilters(produk, { ...kosong, sizes: ["XL"] }).length, produk.length);

// gabungan warna + ukuran + harga
assert.equal(id(applyFilters(produk, { sizes: ["XL"], colors: ["Navy"], priceRange: "300to500" }, ada)), "t2");

// urutan ukuran: XS dulu, ALL SIZE dibuang, yang tak dikenal di belakang
assert.deepEqual(urutkanUkuran(["XL", "ALL SIZE", "S", "XS", "3XL", "XXL", "M", "L", "4XL"]), ["XS", "S", "M", "L", "XL", "XXL", "3XL", "4XL"]);
console.log("katalog-filter OK");

// pilihan warna filter HP: nama persis katalog, paket dan kabak dibuang, warna baru tetap ada di belakang
const { pilihanWarna } = await import("../src/lib/katalog-filter");
assert.deepEqual(pilihanWarna(["Warna Baru", "Kabak 01", "Latte", "Cover Koko + Hanger", "Superblack"], "Thobe").map((w) => w.nama), ["Superblack", "Latte", "Warna Baru"]);
assert.equal(pilihanWarna(["Warna Baru"], "Thobe")[0].hex, null);
assert.notEqual(pilihanWarna(["Latte"], "Kandora")[0].hex, pilihanWarna(["Latte"], "Thobe")[0].hex);

// pencarian warna live chat: thobe menyimpan warna di nama (kolomnya "default"), dan sebutan umum dikenali
const { cocokWarna } = await import("../src/lib/katalog-filter");
assert.ok(cocokWarna(produk[2], "navy"));
assert.ok(cocokWarna(produk[1], "Navy"));
assert.ok(!cocokWarna(produk[0], "navy"));
assert.ok(cocokWarna({ name: "Thobe Superblack", colors: ["default"] }, "hitam"));
assert.ok(cocokWarna({ name: "Kandora Broken White", colors: ["Broken White"] }, "putih"));
