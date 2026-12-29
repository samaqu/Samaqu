/** Nomor di pesanan diganti: pesanan tetap di akun customer, nomor baru tidak jadi lead baru. npx tsx scripts/test-ganti-nomor-pesanan.mts */
import assert from "node:assert/strict";
import { akunSaatNomorDiganti } from "../src/lib/customer-id";
import { findLeadByOrderPhone } from "../src/lib/ops-lead-sync";

const dicari: string[] = [];
const cari = async (n: string) => { dicari.push(n); return n === "081200000001" ? { id: "akun-lama" } : null; };
assert.equal(await akunSaatNomorDiganti(null, "081200000001", "081200000002", cari), "akun-lama");
assert.equal(await akunSaatNomorDiganti(null, "081200000009", "081200000002", cari), null);
dicari.length = 0;
assert.equal(await akunSaatNomorDiganti("sudah", "081200000001", "081200000002", cari), "sudah");
assert.equal(await akunSaatNomorDiganti(null, "081200000001", "+62 812-0000-0001", cari), null);
assert.deepEqual(dicari, []);
assert.equal(await akunSaatNomorDiganti(null, "081200000001", "081200000002", async () => { throw new Error("db mati"); }), null);

const db = (orders: any[], leads: any[], error: any = null): any => ({
  from: (t: string) => {
    let rows = t === "orders" ? orders : leads;
    const q: any = {
      select: () => q, limit: async () => ({ data: error ? null : rows, error }),
      neq: (c: string, v: string) => { rows = rows.filter((r) => r[c] !== v); return q; },
      ilike: (c: string, v: string) => { rows = rows.filter((r) => r[c].includes(v.replaceAll("%", ""))); return q; },
      in: (c: string, v: string[]) => { rows = rows.filter((r) => v.includes(r[c])); return q; },
    };
    return q;
  },
});
const order = { id: "o1", customer_whatsapp: "0812-0000-0002", status: "diproses" };
const lead = { kontak: "081200000001", tanggal: "2026-12-29", sumber: "Website", order_number: "SMQ-1", order_id: "o1" };
assert.equal((await findLeadByOrderPhone(db([order], [lead]), "6281200000002"))?.kontak, "081200000001");
assert.equal(await findLeadByOrderPhone(db([order], [lead]), "081299990002"), null); // 4 angka akhir sama, orang lain
assert.equal(await findLeadByOrderPhone(db([{ ...order, status: "dibatalkan" }], [lead]), "081200000002"), null);
assert.equal(await findLeadByOrderPhone(db([order], []), "081200000002"), null); // pesanan belum punya lead: boleh dicatat
assert.equal(await findLeadByOrderPhone(db([order], [lead]), "username.ig"), null);
assert.equal(await findLeadByOrderPhone(db([order], [lead], { message: "x" }), "081200000002"), null);
console.log("ganti nomor pesanan OK");
