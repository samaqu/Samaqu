"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import ApprovalCard from "@/components/ui/approval-card";
import { Streamdown } from "streamdown";
import { authToken, sessionEmail } from "../../panel-api";
import {
  LEGACY_HISTORY_KEY,
  LEGACY_SESSION_KEY,
  accountNs,
  appendArchive,
  completeMessages,
  hasUserTurn,
  parseHistory,
  seedIfEmpty,
  storageKeys,
  type HistoryMsg,
  type StorageKeys,
} from "../../assistant-history";
import { greeting, busyLabel } from "../../assistant-copy";
import { isSetuju } from "../../assistant-confirm";
import styles from "../../panel.module.css";

/**
 * Asisten Operasional (internal) — halaman `/panel-admin/assistant`.
 *
 * Beda dengan widget live chat di website:
 *  - memanggil `/api/panel-ai/chat` yang WAJIB sesi admin (server yang memverifikasi);
 *  - sesi & riwayat disimpan dengan kunci localStorage TERPISAH dari chat customer;
 *  - aksi (kirim balasan WA, catat closing + draft, input Pre-Order) hanya dari kartu usulan, setelah admin menyetujui.
 *
 * Pembatalan (R8): tombol Stop meng-abort request; jawaban yang terpotong ditandai
 * "belum lengkap" dan TIDAK ikut disimpan sebagai jawaban penuh.
 */

/** Satu pesan percakapan — bentuknya sama dengan yang disimpan di riwayat. */
type Msg = HistoryMsg;

/** Kartu aksi dari server; dijalankan hanya setelah admin menyetujui. */
type Usulan = { jenis: "balasan" | "closing" | "preorder"; sender: string; nama: string; pesan: string; args?: Record<string, unknown>; bukti?: string };

const JUDUL = { balasan: "Balasan WhatsApp", closing: "Catat closing + draft", preorder: "Input Pre-Order" };
const BELUM = { balasan: "Belum terkirim", closing: "Belum dicatat", preorder: "Belum disimpan" };
const rp = (n: unknown) => `Rp${(Number(n) || 0).toLocaleString("id-ID")}`;

const SUGGESTIONS = [
  "Bagaimana kondisi operasional hari ini?",
  "Omset bulan ini berapa?",
  "Pesanan mana yang perlu dikirim?",
  "Produk apa saja yang stoknya menipis?",
];

function newSessionId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  } catch {
    // diabaikan — jatuh ke id berbasis waktu
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** Teks polos untuk pesan admin dan isi usulan WhatsApp (format WA, bukan markdown): baris berpoin + **tebal**. */
function RichText({ text }: { text: string }) {
  return (
    <>
      {text.split("\n").map((line, i) => {
        const bullet = /^\s*[-•]\s+(.*)$/.exec(line);
        const content = bullet ? bullet[1] : line;
        const parts = content.split(/\*\*(.+?)\*\*/g);
        return (
          <span key={i} className={bullet ? `${styles.aiLine} ${styles.aiBullet}` : styles.aiLine}>
            {parts.map((part, j) => (j % 2 === 1 ? <strong key={j}>{part}</strong> : <span key={j}>{part}</span>))}
          </span>
        );
      })}
    </>
  );
}

export default function AssistantPage() {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [usulan, setUsulan] = useState<Usulan | null>(null);
  const namaRef = useRef("");
  const sendingRef = useRef(false);
  const sessionIdRef = useRef("");
  const keysRef = useRef<StorageKeys | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // Riwayat dipisah per akun admin (browser bersama tidak saling menimpa).
      let email: string | null = null;
      try {
        email = await sessionEmail();
      } catch {
        // sesi tidak terbaca → namespace "anon"; halaman ini tetap di balik gerbang login panel
      }
      if (cancelled) return;
      // Nama admin yang login, untuk sapaan. Gagal = sapaan tanpa nama.
      try {
        const res = await fetch("/api/ops/me", { headers: { Authorization: `Bearer ${await authToken()}` } });
        namaRef.current = String(((await res.json()) as { name?: string })?.name || "").split(" ")[0];
      } catch {
        // diabaikan
      }
      if (cancelled) return;
      const keys = storageKeys(accountNs(email));
      keysRef.current = keys;

      try {
        let sid = localStorage.getItem(keys.session);
        let raw = localStorage.getItem(keys.history);

        // Migrasi sekali dari kunci lama (versi sebelum riwayat dipisah per akun).
        if (!sid && !raw) {
          const oldSid = localStorage.getItem(LEGACY_SESSION_KEY);
          const oldHistory = localStorage.getItem(LEGACY_HISTORY_KEY);
          if (oldSid) {
            sid = oldSid;
            localStorage.setItem(keys.session, oldSid);
          }
          if (oldHistory) {
            raw = oldHistory;
            localStorage.setItem(keys.history, oldHistory);
          }
        }

        if (!sid) sid = newSessionId();
        localStorage.setItem(keys.session, sid);
        sessionIdRef.current = sid;

        // Percakapan lama dipakai apa adanya. Kalau kosong (percakapan baru), Ara menyapa
        // sekali — sapaan ikut tersimpan sehingga tidak berulang saat refresh/pindah menu.
        setMessages(seedIfEmpty(parseHistory(raw), greeting(namaRef.current)));
      } catch {
        // mode privat: sesi hanya hidup di memori
      }
      if (!cancelled) setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Riwayat HANYA menyimpan jawaban yang lengkap (R8) dan tidak pernah disimpan saat
  // jawaban masih berjalan — supaya jawaban terpotong tidak terbaca sebagai jawaban penuh.
  useEffect(() => {
    if (!ready || busy) return;
    const keys = keysRef.current;
    if (!keys) return;
    try {
      localStorage.setItem(keys.history, JSON.stringify(completeMessages(messages)));
    } catch {
      // diabaikan
    }
  }, [messages, busy, ready]);

  // Tinggalkan halaman saat masih streaming → batalkan supaya tidak ada panggilan model
  // yang jalan sia-sia.
  useEffect(
    () => () => {
      abortRef.current?.abort();
      abortRef.current = null;
    },
    []
  );

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, busy, usulan]);

  /** Tandai jawaban terakhir sebagai belum lengkap + tampilkan alasannya. */
  function markIncomplete(why: string) {
    setMessages((prev) => {
      const last = prev[prev.length - 1];
      if (!last || last.role !== "assistant") return prev;
      const copy = [...prev];
      copy[copy.length - 1] = { ...last, incomplete: true };
      return copy;
    });
    setNotice(why);
  }

  function stop() {
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
    setNotice("Dihentikan oleh Anda. Jawaban di atas belum lengkap.");
  }

  /**
   * Mulai percakapan kosong. Percakapan yang sedang berjalan TIDAK dihapus — diarsipkan dulu
   * di penyimpanan akun (belum ada UI daftar riwayat), lalu sesi baru dibuat supaya konteks
   * lanjutan tidak tercampur dengan percakapan lama.
   */
  function startNewConversation() {
    if (busy) return;
    const keys = keysRef.current;
    try {
      if (keys && hasUserTurn(messages)) {
        const entry = {
          at: new Date().toISOString(),
          sessionId: sessionIdRef.current,
          messages: completeMessages(messages),
        };
        localStorage.setItem(keys.archive, appendArchive(localStorage.getItem(keys.archive), entry));
        localStorage.setItem(keys.history, JSON.stringify([]));
      }
      const sid = newSessionId();
      sessionIdRef.current = sid;
      if (keys) localStorage.setItem(keys.session, sid);
    } catch {
      // mode privat: percakapan baru tetap jalan, hanya tidak tersimpan
    }
    // Percakapan baru dimulai lagi dengan sapaan Ara (sekali saja).
    setMessages(seedIfEmpty([], greeting(namaRef.current)));
    setUsulan(null);
    setInput("");
    setError(null);
    setNotice(null);
    inputRef.current?.focus();
  }

  /** Jalankan kartu lewat jalur yang sudah ada: wa-panel untuk balasan/closing, ops/transaksi (sama dengan form) untuk Pre-Order. */
  async function jalankan(ketikan?: string) {
    if (!usulan || sendingRef.current) return;
    sendingRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const token = await authToken();
      const po = usulan.jenis === "preorder";
      const res = await fetch(po ? "/api/ops/transaksi" : "/api/ops/wa-panel", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(
          po
            ? usulan.args
            : usulan.jenis === "closing"
            ? { action: "closing", args: usulan.args }
            : { action: "reply", sender: usulan.sender, message: usulan.pesan },
        ),
      });
      const body = (await res.json().catch(() => null)) as
        | { ok?: boolean; error?: string; text?: string; code?: string; order_number?: string; total?: number; preorder_dp_amount?: number; balance_due?: number }
        | null;
      if (po && res.status === 409 && body?.code === "possible_duplicate") {
        // Sama dengan form: pesanan mirip hanya peringatan, disimpan kalau admin menjalankan sekali lagi.
        setUsulan({ ...usulan, args: { ...usulan.args, confirm_duplicate: true }, pesan: `${usulan.pesan}\n**Mungkin dobel:** ${body.error} Jalankan sekali lagi kalau memang pesanan baru.` });
        return;
      }
      if (!res.ok || !(po ? body?.order_number : body?.ok)) {
        setError(`${BELUM[usulan.jenis]}: ${body?.error || res.status}`);
        return;
      }
      setMessages((prev) => [
        ...prev,
        ...(ketikan ? [{ role: "user" as const, content: ketikan }] : []),
        {
          role: "assistant" as const,
          content:
            po
              ? `Pre-Order ${body?.order_number} untuk ${usulan.nama} tersimpan, total ${rp(body?.total)}. ${body?.preorder_dp_amount ? `DP ${rp(body.preorder_dp_amount)}, sisa ${rp(body.balance_due)}.` : "Sudah lunas."} Cek di menu Pre-Order.`
              : usulan.jenis === "closing"
              ? `Hasil untuk ${usulan.nama}: ${body?.text}`
              : `Terkirim ke ${usulan.nama}:\n${usulan.pesan}\nBot sekarang diam untuk chat ini sampai dikembalikan dari menu chat.`,
        },
      ]);
      setUsulan(null);
      setInput("");
    } catch {
      setError(`Koneksi terputus. Cek menu ${usulan.jenis === "preorder" ? "Pre-Order" : "chat"} dulu sebelum menjalankan ulang.`);
    } finally {
      sendingRef.current = false;
      setBusy(false);
    }
  }

  async function send(text: string) {
    const question = text.trim();
    if (!question || busy) return;
    if (usulan && isSetuju(question)) return jalankan(question);
    // Arahan lain = kartu lama gugur, supaya "gas" berikutnya tidak mengirim usulan basi.
    setUsulan(null);

    const history = [...messages, { role: "user" as const, content: question }];
    setMessages(history);
    setInput("");
    setBusy(true);
    setError(null);
    setNotice(null);

    const token = await authToken();
    if (!token) {
      setBusy(false);
      setError("Sesi admin tidak ditemukan. Muat ulang halaman lalu masuk kembali.");
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await fetch("/api/panel-ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ messages: history.slice(-16), sessionId: sessionIdRef.current || null }),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        let message = `Gagal menghubungi asisten (${res.status}).`;
        try {
          const body = (await res.json()) as { error?: string };
          if (body?.error) message = body.error;
        } catch {
          // pakai pesan default
        }
        setError(message);
        return;
      }

      const render = (content: string) => {
        setMessages((prev) => {
          const base = prev[prev.length - 1]?.role === "assistant" ? prev.slice(0, -1) : prev;
          return [...base, { role: "assistant", content }];
        });
      };

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let acc = "";
      let serverNotice: string | null = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith("data:")) continue;
          const payload = trimmed.slice(5).trim();
          if (!payload) continue;

          let evt: { delta?: string; reset?: boolean; error?: string; notice?: string; usulan?: Usulan };
          try {
            evt = JSON.parse(payload) as typeof evt;
          } catch {
            continue;
          }

          if (evt.reset) acc = "";
          if (evt.usulan) setUsulan(evt.usulan);
          if (typeof evt.notice === "string") serverNotice = evt.notice;
          if (typeof evt.delta === "string") {
            acc += evt.delta;
            render(acc);
          }
          if (typeof evt.error === "string") {
            acc = acc || evt.error;
            render(acc);
          }
        }
      }

      if (!acc) {
        render("Asisten belum selesai menjawab. Coba pecah jadi pertanyaan yang lebih kecil, atau ulangi.");
      } else if (serverNotice) {
        // Server menghentikan proses (batas waktu) → jawaban tidak diklaim lengkap.
        markIncomplete(serverNotice);
      }
    } catch (e) {
      // Pembatalan oleh admin dibedakan dari error jaringan/provider.
      if (e instanceof DOMException && e.name === "AbortError") {
        markIncomplete("Dihentikan oleh Anda. Jawaban di atas belum lengkap.");
      } else {
        setError("Koneksi ke asisten terputus. Coba lagi.");
      }
    } finally {
      abortRef.current = null;
      setBusy(false);
      inputRef.current?.focus();
    }
  }

  const activeQuestion = [...messages].reverse().find((m) => m.role === "user")?.content ?? "";

  return (
    <div className={styles.aiWrap}>
      <div className={styles.aiHead}>
        <div className={styles.aiHeadText}>
          <h1 className={styles.aiTitle}>Asisten Operasional</h1>
          <p className={styles.aiSub}>
            Tanya kondisi toko dengan bahasa biasa. Asisten membaca data langsung dari database. Balasan, closing, dan Pre-Order baru dijalankan setelah Anda setujui.
          </p>
        </div>
        <button
          type="button"
          className={styles.aiNew}
          onClick={startNewConversation}
          disabled={busy || !hasUserTurn(messages)}
          title="Mulai percakapan kosong (percakapan sekarang tetap tersimpan)"
        >
          + Percakapan baru
        </button>
      </div>

      <div className={styles.aiLog} ref={listRef}>
        {messages.map((m, i) => (
          <div key={i} className={`${styles.aiRow} ${m.role === "user" ? styles.aiRowUser : ""}`}>
            <div className={`${styles.aiBubble} ${m.role === "user" ? styles.aiUser : styles.aiBot}`}>
              {m.role === "assistant" ? (
                <Streamdown className={styles.aiMd} controls={false}>
                  {m.content}
                </Streamdown>
              ) : (
                <RichText text={m.content} />
              )}
              {m.incomplete ? <span className={styles.aiTag}>belum lengkap</span> : null}
            </div>
          </div>
        ))}
        {busy ? (
          <div className={styles.aiRow}>
            <div className={`${styles.aiBubble} ${styles.aiBot}`}>{busyLabel(activeQuestion)}</div>
          </div>
        ) : null}
        {usulan && !busy ? (
          <div className={styles.aiRow}>
            <ApprovalCard
              className="w-full max-w-[520px]"
              style={{
                "--ac-primary": "var(--panel-accent, var(--pink-d, #111))",
                "--ac-primary-fg": "#fff",
                "--ac-muted": "#f6f1f3",
                "--ac-muted-fg": "var(--mut, #6b6b6b)",
                "--ac-title": "var(--plum, #111)",
              } as CSSProperties}
              title={`${JUDUL[usulan.jenis]}: ${usulan.nama}`}
              description={`${BELUM[usulan.jenis]} · ketik gas atau tekan Jalankan`}
              options={[
                { label: "Jalankan", value: "jalankan" },
                { label: "Batal", value: "batal" },
              ]}
              onDecision={(pilihan) => (pilihan === "jalankan" ? void jalankan() : setUsulan(null))}
            >
              <div className={styles.aiCardBody}>
                {usulan.pesan.split("\n").map((baris, i) => (
                  <p key={i}>
                    <RichText text={baris} />
                  </p>
                ))}
              </div>
              {usulan.bukti ? (
                <a href={usulan.bukti} target="_blank" rel="noreferrer" className={styles.aiCardProof}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- tautan bertanda tangan sementara */}
                  <img src={usulan.bukti} alt="Gambar terakhir dari customer (cocokkan dengan bukti transfer)" />
                </a>
              ) : null}
            </ApprovalCard>
          </div>
        ) : null}
      </div>

      <div className={styles.aiChips}>
        {SUGGESTIONS.map((s) => (
          <button key={s} type="button" className={styles.aiChip} disabled={busy} onClick={() => void send(s)}>
            {s}
          </button>
        ))}
      </div>

      {notice ? <p className={styles.aiNotice}>{notice}</p> : null}
      {error ? <p className={styles.aiError}>{error}</p> : null}

      <form
        className={styles.aiForm}
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
      >
        <textarea
          ref={inputRef}
          className={styles.aiInput}
          rows={1}
          placeholder="Tulis pertanyaan operasional… (Enter kirim, Shift+Enter baris baru)"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send(input);
            }
          }}
        />
        {busy ? (
          <button className={styles.aiStop} type="button" onClick={stop}>
            Stop
          </button>
        ) : (
          <button className={styles.aiSend} type="submit" disabled={!input.trim()}>
            Kirim
          </button>
        )}
      </form>

      <p className={styles.aiNote}>
        Jawaban bisa salah · baca isi kartu sebelum menyetujui.
      </p>
    </div>
  );
}
