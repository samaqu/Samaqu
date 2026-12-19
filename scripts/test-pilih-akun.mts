import assert from "node:assert/strict";
import { pilihAkunTerbaik, type InfoAkun } from "../src/lib/customer-id";

const a = (id: string, email: string, login: string | null, dibuat: string): InfoAkun => ({ id, email, lastSignInAt: login, createdAt: dibuat });

// email + pernah login menang atas akun nomor yang pernah login
assert.equal(pilihAkunTerbaik([a("wa", "628111@wa.samaqu.id", "2026-12-01", "2026-01-01"), a("em", "a@b.com", "2026-11-01", "2026-06-01")]), "em");
// akun nomor yang pernah login menang atas akun email yang tidak pernah login
assert.equal(pilihAkunTerbaik([a("em", "a@b.com", null, "2026-01-01"), a("wa", "628111@wa.samaqu.id", "2026-12-01", "2026-06-01")]), "wa");
// seri: yang paling lama dibuat
assert.equal(pilihAkunTerbaik([a("baru", "x@b.com", "2026-12-01", "2026-09-01"), a("lama", "y@b.com", "2026-12-01", "2026-03-01")]), "lama");
// tidak ada yang pernah login: akun email didahulukan
assert.equal(pilihAkunTerbaik([a("wa", "628111@wa.samaqu.id", null, "2026-01-01"), a("em", "a@b.com", null, "2026-06-01")]), "em");
// satu akun saja
assert.equal(pilihAkunTerbaik([a("satu", "a@b.com", null, "2026-01-01")]), "satu");
console.log("pilih-akun OK");
