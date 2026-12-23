/** Uji izin closing / "Sudah dibalas di HP" menurut PIC lead. Jalankan: npx tsx scripts/test-lead-pic-guard.mts */
import assert from "node:assert/strict";
import { decideLeadPic } from "../src/lib/wa-assign";

const lea = { name: "Lea Virani", email: "lea@contoh.test", role: "admin" };
const surya = { name: "Surya", email: "surya@contoh.test", role: "leader" };
const botOwner = { name: "Agent WhatsApp", email: "bot@contoh.test", role: "owner", isBot: true };

assert.equal(decideLeadPic(lea, "Lea").ok, true, "PIC Lea: Lea boleh walau chat dibagi ke Surya");
assert.equal(decideLeadPic(lea, " lea virani ").ok, true);
for (const pic of ["Agent", "", null, undefined]) assert.equal(decideLeadPic(lea, pic).ok, true, `PIC ${pic}: semua admin boleh`);
const tolak = decideLeadPic(lea, "Surya");
assert.ok(!tolak.ok && tolak.error.includes("PIC lead ini Surya"));
assert.equal(decideLeadPic(surya, "Lea").ok, true, "Leader boleh semua");
assert.equal(decideLeadPic(botOwner, "Lea").ok, false, "akun bot bukan Owner");
console.log("PIC lead: semua lulus");
