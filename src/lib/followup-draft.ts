import { getAdminProfile } from "@/lib/ai/config";
import { fetchWithRetry } from "@/lib/ai/provider";
import { normalizeKontak } from "@/lib/ops-followup";
import type { getSupabaseAdmin } from "@/lib/supabase-admin";

/**
 * Penyusun DRAF pesan follow-up (tidak mengirim apa pun). Dipakai bersama oleh:
 *   - jalur Agent  (`/api/ops/ai-performance/followup`)  -> hanya teks pesan
 *   - Follow-up admin (`/api/ops/followups`, aksi "draft") -> pesan + "Kenapa begini" untuk belajar closing
 */

const DRAFT_MODEL = "deepseek/deepseek-v4.1-flash";

const ATURAN = `Ini pesan PEMBUKA yang kita kirim duluan setelah customer berhenti membalas. Bukan balasan.
Aturan:
- Bahasa Indonesia santai tapi sopan, sapa "Ka", maksimal 3 kalimat pendek.
- JANGAN mulai dengan salam balasan ("Wa'alaikumussalam", "Waalaikumsalam"). Mulai dengan "Halo Ka" atau "Hai Ka".
- Lanjutkan dari titik TERAKHIR percakapan: kalau pertanyaan terakhir kita belum dijawab, tanyakan lagi dengan kalimat baru. Jangan mengulang hal yang sudah dibahas atau dijawab.
- Produk: pakai yang benar-benar dibahas di chat terakhir. Catatan lead hanyalah asal lead, jangan disebut ("iklan", "cara order") kecuali itu topik terakhir.
- Akhiri dengan satu pertanyaan ringan.
- JANGAN mengarang harga, diskon, stok, ukuran, alamat, kode pos, atau janji apa pun yang tidak tertulis di data di bawah.
- Kalau data kurang, tulis sapaan hangat yang menanyakan apakah masih berminat.`;

const SYSTEM_AGENT = `Kamu Agent penjualan SAMAQU (busana muslim pria: thobe, kandora, dll). Tugasmu menulis SATU pesan follow-up WhatsApp ke calon pembeli yang belum closing.
${ATURAN}
- Keluarkan hanya teks pesannya, tanpa tanda kutip dan tanpa penjelasan.`;

const SYSTEM_BELAJAR = `Kamu mentor closing SAMAQU (busana muslim pria: thobe, kandora, dll) untuk admin yang sedang belajar. Tugasmu menulis SATU pesan follow-up WhatsApp ke calon pembeli yang belum closing, lalu menjelaskan strateginya.
${ATURAN}
Format jawaban WAJIB persis:
PESAN:
<teks pesan, tanpa tanda kutip>
KENAPA:
- <alasan 1, maksimal 18 kata, jelaskan kenapa pesan dibuka/ditutup begitu dan apa yang dipelajari admin>
- <alasan 2, maksimal 18 kata>`;

export type DraftResult =
  | { ok: true; text: string; reasons: string[]; chatRows: number }
  | { ok: false; status: number; error: string };

type Admin = ReturnType<typeof getSupabaseAdmin>;

export async function buildFollowupDraft(
  admin: Admin,
  lead: Record<string, any>,
  opts: { withReasons: boolean },
): Promise<DraftResult> {
  const profile = await getAdminProfile();
  if (!profile.enabled) return { ok: false, status: 503, error: "Kredensial AI belum tersedia." };

  // Riwayat chat WhatsApp lead ini (nomor dicocokkan lewat angka belakang, format 08xx/62xx sama saja).
  const tail = normalizeKontak(lead.kontak);
  let chat = "";
  let chatRows = 0;
  if (tail && /^\d+$/.test(tail)) {
    const { data: msgs } = await admin
      .from("wa_inbox")
      .select("message, reply_text, created_at")
      .eq("is_group", false)
      .ilike("sender", `%${tail}`)
      .order("created_at", { ascending: false })
      .limit(12);
    const rows = (msgs || []).slice().reverse();
    chatRows = rows.length;
    const wib = (iso: string) => new Date(new Date(iso).getTime() + 7 * 3600000).toISOString().slice(5, 16).replace("T", " ");
    chat = rows
      .flatMap((m) => {
        const t = wib(m.created_at);
        return [
          m.message ? `[${t}] Customer: ${String(m.message).slice(0, 300)}` : "",
          m.reply_text ? `[${t}] Agent: ${String(m.reply_text).slice(0, 300)}` : "",
        ];
      })
      .filter(Boolean)
      .join("\n");
    const last = rows[rows.length - 1];
    if (last) {
      const hari = Math.floor((Date.now() - new Date(last.created_at).getTime()) / 86400000);
      chat += `\n\nPercakapan terakhir ${hari <= 0 ? "hari ini" : `${hari} hari lalu`}; yang bicara terakhir: ${last.reply_text ? "Agent (customer belum menjawab)" : "Customer"}.`;
    }
  }

  const userPrompt = [
    `Produk di data lead: ${lead.produk || "(belum tercatat, simpulkan dari chat)"}`,
    `Asal lead (jangan disebut di pesan): ${lead.note_followup || lead.catatan || "(kosong)"}`,
    `Riwayat chat terakhir (urut dari lama ke baru):\n${chat || "(tidak ada riwayat chat)"}`,
  ].join("\n");

  // DeepSeek lewat Command Code (kredensial sama dengan chat). `reasoning_effort: "off"` mematikan
  // token berpikir (hasil uji model); `chat_template_kwargs` milik provider.ts tidak berpengaruh di sini.
  const res = await fetchWithRetry(
    `${profile.baseUrl.replace(/\/+$/, "")}/chat/completions`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${profile.apiKey}` },
      body: JSON.stringify({
        model: DRAFT_MODEL,
        messages: [
          { role: "system", content: opts.withReasons ? SYSTEM_BELAJAR : SYSTEM_AGENT },
          { role: "user", content: userPrompt },
        ],
        temperature: 0.5,
        max_tokens: opts.withReasons ? 450 : 300,
        reasoning_effort: "off",
      }),
      signal: AbortSignal.timeout(45_000),
    },
    2,
  );
  if (!res.ok) {
    console.error("[FOLLOWUP-DRAFT] provider:", res.status, (await res.text().catch(() => "")).slice(0, 200));
    return { ok: false, status: 502, error: "Penyusun draf sedang tidak bisa dipakai. Coba lagi." };
  }
  const json = await res.json().catch(() => null);
  const content = String(json?.choices?.[0]?.message?.content || "").trim();

  let text = content;
  let reasons: string[] = [];
  if (opts.withReasons) {
    const m = content.match(/^\s*PESAN:\s*([\s\S]*?)\n\s*KENAPA:\s*([\s\S]*)$/i);
    if (m) {
      text = m[1];
      reasons = m[2].split("\n").map((l) => l.replace(/^\s*[-•*]\s*/, "").trim()).filter(Boolean).slice(0, 3);
    } else {
      text = content.replace(/^\s*PESAN:\s*/i, "");
    }
  }
  text = text.trim().replace(/^["“]|["”]$/g, "").slice(0, 1000);
  if (!text) return { ok: false, status: 502, error: "Draf kosong. Coba lagi." };
  return { ok: true, text, reasons, chatRows };
}
