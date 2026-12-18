/**
 * Uji linkLeadToOrderNumber (tautan manual lead -> order). Jalankan: npx tsx scripts/test-link-lead-order.mts
 * Database diganti tiruan di memori, jadi tidak ada data produksi yang tersentuh.
 */
import assert from "node:assert/strict";
import { linkLeadToOrderNumber } from "../src/lib/ops-lead-sync";

type Row = Record<string, any>;

function fakeAdmin(db: Record<string, Row[]>) {
  const from = (table: string) => {
    let rows = db[table];
    let mode: "select" | "update" | "insert" = "select";
    let patch: Row = {};
    const filters: Array<(r: Row) => boolean> = [];
    let lim = Infinity;
    const run = () => {
      const hit = rows.filter((r) => filters.every((f) => f(r)));
      if (mode === "update") hit.forEach((r) => Object.assign(r, patch));
      return hit.slice(0, lim);
    };
    const q: any = {
      select: () => q,
      eq: (c: string, v: any) => (filters.push((r) => r[c] === v), q),
      is: (c: string, v: any) => (filters.push((r) => (r[c] ?? null) === v), q),
      neq: (c: string, v: any) => (filters.push((r) => r[c] !== v), q),
      limit: (n: number) => ((lim = n), q),
      update: (p: Row) => ((mode = "update"), (patch = p), q),
      insert: (row: Row) => {
        db[table].push(row);
        return Promise.resolve({ error: null });
      },
      maybeSingle: () => Promise.resolve({ data: run()[0] ?? null, error: null }),
      then: (res: any) => Promise.resolve({ data: run(), error: null }).then(res),
    };
    return q;
  };
  return { from } as any;
}

const baru = () => ({
  leads: [
    { id: "L-IG", kontak: "@dllaptrikinanti", status: "belum_closing", order_id: null, nominal: 0, followup_status: "dijadwalkan", next_followup_at: "2026-11-30T03:00:00Z" },
    { id: "L-DONE", kontak: "081", status: "closing", order_id: null },
    { id: "L-LINKED", kontak: "082", status: "belum_closing", order_id: "O-TAKEN" },
    { id: "L-OTHER", kontak: "083", status: "closing", order_id: "O-USED" },
  ] as Row[],
  orders: [
    { id: "O-393", order_number: "OPS-20261129-393", total: 406000, shipping_cost: 32000, status: "diproses" },
    { id: "O-CANCEL", order_number: "OPS-X-1", total: 100000, shipping_cost: 0, status: "dibatalkan" },
    { id: "O-USED", order_number: "OPS-X-2", total: 200000, shipping_cost: 10000, status: "diproses" },
  ] as Row[],
  lead_activities: [] as Row[],
});

let passed = 0;
const check = async (nama: string, fn: () => Promise<void>) => {
  try {
    await fn();
    passed += 1;
    console.log(`  ok  ${nama}`);
  } catch (e) {
    console.error(`GAGAL ${nama}\n      ${(e as Error).message}`);
    process.exitCode = 1;
  }
};

await check("sukses: closing, nominal = total - ongkir, tertaut, follow-up selesai, ada aktivitas", async () => {
  const db = baru();
  const r = await linkLeadToOrderNumber(fakeAdmin(db), { leadId: "L-IG", orderNumber: " ops-20261129-393 ", actor: "surya@x" });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.nominal, 374000);
  const lead = db.leads[0];
  assert.equal(lead.status, "closing");
  assert.equal(lead.nominal, 374000);
  assert.equal(lead.order_id, "O-393");
  assert.equal(lead.order_number, "OPS-20261129-393");
  assert.equal(lead.followup_status, "selesai");
  assert.equal(lead.outcome, "buy");
  assert.equal(lead.next_followup_at, null);
  assert.equal(db.lead_activities.length, 1);
  assert.equal(db.lead_activities[0].action, "order_linked");
});

const tolak = async (nama: string, leadId: string, orderNumber: string, status: number) =>
  check(nama, async () => {
    const db = baru();
    const before = JSON.stringify(db.leads);
    const r = await linkLeadToOrderNumber(fakeAdmin(db), { leadId, orderNumber, actor: "a" });
    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.equal(r.status, status, r.error);
    assert.equal(JSON.stringify(db.leads), before, "lead tidak boleh berubah");
    assert.equal(db.lead_activities.length, 0);
  });

await tolak("nomor order kosong: ditolak", "L-IG", "  ", 400);
await tolak("lead tidak ada: ditolak", "L-NONE", "OPS-20261129-393", 404);
await tolak("order tidak ada: ditolak", "L-IG", "OPS-TIDAK-ADA", 404);
await tolak("order dibatalkan: ditolak", "L-IG", "OPS-X-1", 400);
await tolak("order sudah tertaut ke lead lain: ditolak (tidak dihitung dua kali)", "L-IG", "OPS-X-2", 409);
await check("lead Closing tanpa order (dicatat Closing langsung): boleh ditautkan, nominal ikut order", async () => {
  const db = baru();
  const r = await linkLeadToOrderNumber(fakeAdmin(db), { leadId: "L-DONE", orderNumber: "OPS-20261129-393", actor: "a" });
  assert.equal(r.ok, true);
  const lead = db.leads.find((l) => l.id === "L-DONE")!;
  assert.equal(lead.order_id, "O-393");
  assert.equal(lead.nominal, 374000);
  assert.equal(db.lead_activities.length, 1);
});
await tolak("lead sudah tertaut order: ditolak", "L-LINKED", "OPS-20261129-393", 409);

await check("dua kali berturut-turut: yang kedua ditolak (idempotent, tidak menggandakan)", async () => {
  const db = baru();
  const a = fakeAdmin(db);
  assert.equal((await linkLeadToOrderNumber(a, { leadId: "L-IG", orderNumber: "OPS-20261129-393", actor: "a" })).ok, true);
  const again = await linkLeadToOrderNumber(a, { leadId: "L-IG", orderNumber: "OPS-20261129-393", actor: "a" });
  assert.equal(again.ok, false);
  assert.equal(db.lead_activities.length, 1);
});

console.log(`\n${passed} lulus`);
