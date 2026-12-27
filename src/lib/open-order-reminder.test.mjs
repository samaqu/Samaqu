// Jalankan: node --test src/lib/open-order-reminder.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import * as r from "./open-order-reminder.ts";

const isi = (v) => r.tidyMessage(r.REMINDER_TEMPLATE.replace(/\{(\w+)\}/g, (_, k) => v[k]));

test("nomor HP dinormalkan, yang ngawur ditolak", () => {
  for (const n of ["081234567890", "+62 812-3456-7890", "6281234567890", "81234567890"])
    assert.equal(r.normalizeReminderPhone(n), "6281234567890", n);
  for (const n of ["", "0812", "021555123456", "12345678901", "0812345678901234", "email@a.b"])
    assert.equal(r.normalizeReminderPhone(n), null, n);
  assert.equal(r.maskReminderPhone("6281234567890"), "0812 •••• 890");
});

test("jam kirim 08.00-22.00 WIB", () => {
  const wib = (jam) => Date.parse(`2026-11-27T${jam}:00+07:00`);
  assert.deepEqual(["07:59", "08:00", "21:59", "22:00"].map((j) => r.inReminderHours(wib(j))), [false, true, true, false]);
});

test("label tutup", () => {
  assert.equal(r.closingLabel("2026-11-29", "23:59"), "Minggu, 29 November jam 23.59");
  assert.equal(r.closingLabel("2026-11-29", null), "Minggu, 29 November jam 23.59");
  assert.equal(r.closingLabel(null, "10:00"), "");
});

test("hemat dihitung dari harga yang berlaku", () => {
  const p = (price, open_order_price, min, cyp) => ({ price, open_order_price, open_order_minimum_price: min, open_order_cyp_enabled: cyp });
  assert.equal(r.maxSaving([p(359000, 359000, 329000, true), p(284000, null, null, null)]), 30000);
  assert.equal(r.maxSaving([p(359000, 359000, 329000, false)]), 0);
  assert.equal(r.maxSaving([p(284000, null, null, null), p(200000, 250000, null, false)]), 0);
});

test("isi pesan utuh, dan rapi saat datanya kosong", () => {
  const penuh = isi(r.reminderVariables(30000, "Minggu, 29 November jam 23.59"));
  assert.match(penuh, /hemat sampai Rp30\.000\. Bisa pilih harga sendiri juga/);
  assert.match(penuh, /sampai Minggu, 29 November jam 23\.59\. Setelah itu/);
  const kosong = isi(r.reminderVariables(0, ""));
  assert.ok(!/hemat|undefined|\{|\n\n\n|\n /.test(kosong), kosong);
  assert.match(kosong, /dibuka!\n\nBisa pilih harga sendiri juga/);
});
