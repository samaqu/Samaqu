/**
 * Uji: balasan admin (Academy WA Inbox) masuk ke riwayat bot. Jalankan: npx tsx scripts/test-wa-history-admin.mts
 */
import assert from 'node:assert/strict';
import { gabungBalasan, mergeAdminReplies, pickHistory, type HistoryRow, type AdminReplyRow } from '../src/lib/wa-history';

const row = (id: string, t: string, message: string | null, reply: string | null = null): HistoryRow => ({
  id, created_at: `2026-12-07T01:${t}:00+00:00`, message, reply_text: reply, media_key: null,
});
const adm = (id: string, t: string, message: string | null, media: string | null = null): AdminReplyRow => ({
  id, created_at: `2026-12-07T01:${t}:00+00:00`, message, media_url: media,
});
let ok = 0;
const check = (name: string, fn: () => void) => { try { fn(); ok++; console.log('  ok  ' + name); } catch (e) { console.error('GAGAL ' + name + '\n   ' + (e as Error).message); process.exitCode = 1; } };

// baru -> lama, seperti dari database
const recent = [row('c3', '24', 'Gamau ngatung'), row('c2', '23', 'Xl panjang baju nya brp ya?'), row('c1', '19', 'Tinggi 183 ka')];

check('balasan admin disisipkan berurutan waktu dan ditandai (admin)', () => {
  const m = mergeAdminReplies(recent, [adm('a1', '24', 'Panjang XL 147 cm Ka. Mau lanjut XL lewat pre-order?')]);
  assert.equal(m.length, 4);
  const h = pickHistory(m);
  const admin = h.find((r) => r.id === 'admin-a1')!;
  assert.match(String(admin.reply_text), /^\(admin\) Panjang XL 147 cm/);
  assert.equal(admin.message, null);
});
check('tanpa balasan admin: riwayat tidak berubah (objek yang sama)', () => {
  assert.equal(mergeAdminReplies(recent, []), recent);
});
check('balasan yang sudah ada sebagai reply_text (dibalas manual) tidak digandakan', () => {
  const withManual = [row('c4', '25', 'Oke', 'Siap  Ka, ini detailnya'), ...recent];
  const m = mergeAdminReplies(withManual, [adm('a2', '25', 'Siap Ka, ini detailnya')]);
  assert.equal(m.length, withManual.length);
});
check('balasan lebih tua dari jendela riwayat penuh dibuang', () => {
  const full = Array.from({ length: 40 }, (_, i) => row('r' + i, String(59 - i).padStart(2, '0'), 'x' + i));
  const m = mergeAdminReplies(full, [adm('old', '01', 'jawaban lama sekali')], 40);
  assert.equal(m.some((r) => r.id === 'admin-old'), false);
});
check('balasan admin berupa foto saja diberi keterangan', () => {
  const m = mergeAdminReplies(recent, [adm('a3', '24', '', 'https://x/y.jpg')]);
  assert.match(String(m.find((r) => r.id === 'admin-a3')!.reply_text), /\(admin\) \[mengirim foto\/lampiran\]/);
});
check('balasan kosong tanpa lampiran dilewati', () => {
  assert.equal(mergeAdminReplies(recent, [adm('a4', '24', '   ')]).length, 3);
});
// Kasus 24 Des 2026: pesanan Thobe dari tombol, lalu 15 pesan pendek sebelum invoice.
const chatThobe: HistoryRow[] = [
  row('t01', '16', 'Halo, saya mau pesan produk:\nThobe Deep Maroon - B-02 - Jiharkah - Ukuran M (Pre-Order 21 hari)\nHarga: Rp 399.000\nJumlah: 1', 'Boleh info tinggi dan berat badannya Ka?'),
  row('t02', '18', 'Tinggi 152 berat 44kg', 'Pakai size XS ya Ka.'),
  row('t03', '19', 'Jdi totalnya', 'Thobe Deep Maroon Jiharkah size XS Rp399.000\nKabak Rp80.000\n\nTotalnya Rp514.000 belum termasuk ongkir Ka.'),
  ...['Mau', 'Brp nya bingung', 'Maksudnya kabak', 'Bisa', 'Ok', '8cm', 'Iy', 'Kirim poto nya', '04 aj', 'EZ'].map((m, i) => row(`t${i + 10}`, String(20 + i), m, 'Siap Ka')),
].reverse();
check('pesanan dari tombol dan total terakhir tetap terbaca walau sudah jauh di atas', () => {
  const ids = pickHistory(chatThobe).map((r) => r.id);
  assert.deepEqual(ids.slice(0, 2), ['t01', 't03']);
  assert.equal(ids.length, 10);
});
check('pesanan tombol lebih tua dari 3 hari tidak dibawa', () => {
  const lama = chatThobe.map((r) => (r.id === 't01' ? { ...r, created_at: '2026-12-03T01:00:00+00:00' } : r));
  assert.equal(pickHistory(lama).some((r) => r.id === 't01'), false);
});
check('invoice format baru dikenali sebagai rekap', () => {
  const inv = row('inv', '10', 'Budi', 'Ini rinciannya ya Ka:\n\nINVOICE PESANAN SAMAQU');
  assert.equal(pickHistory([...chatThobe, inv]).some((r) => r.id === 'inv'), true);
});
console.log(`\n${ok} uji lolos`);
check('beberapa bubble untuk satu pesan customer disambung, tidak saling menimpa', () => {
  const a = gabungBalasan(null, 'Ini Thobe Navy Imalah Ka.', true);
  assert.equal(gabungBalasan(a, 'Mau yang mana Ka?'), '[foto] Ini Thobe Navy Imalah Ka.\n\nMau yang mana Ka?');
  assert.equal(gabungBalasan(null, 'Siap Ka.'), 'Siap Ka.');
});
