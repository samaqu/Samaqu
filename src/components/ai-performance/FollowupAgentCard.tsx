"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Clock, Copy, Loader2, MessageCircle, Save, Search, Send, Sparkles, Users } from "lucide-react";
import ConfirmDialog from "@/components/ops/ConfirmDialog";
import CopyNomor from "@/components/ops/followup/CopyNomor";
import LeadLainDitemukan from "@/components/ops/followup/LeadLainDitemukan";
import ProgressHariIni from "@/components/ops/followup/ProgressHariIni";
import TimHariIni from "@/components/ops/followup/TimHariIni";
import { useToast } from "@/components/ops/ui/use-toast";
import { authToken, opsGet } from "@/app/(internal)/panel-admin/panel-api";
import { LOST_REASONS, OUTCOMES, defaultFirstFollowup, fmtWibDateTime, waLink, type LeadDitemukan } from "@/lib/ops-followup";

type Item = {
  id: string;
  kontak: string;
  produk: string | null;
  catatan: string | null;
  nextFollowupAt: string | null;
  state: "terlambat" | "hari_ini" | "mendatang" | "nonaktif";
  draft: { text: string; at: string } | null;
  sent: { by: string; at: string; edited: boolean } | null;
};
type Resp = { sentSummary?: Array<{ name: string; sent: number; replied: number; closing: number }>; items: Item[]; stats: { total: number; terlambat: number; hariIni: number; adaDraf: number; selesaiSaya?: number; tim?: Array<{ nama: string; selesai: number }> } };

const STATE: Record<Item["state"], { text: string; stripe: string; bg: string; fg: string }> = {
  terlambat: { text: "Terlambat", stripe: "#c0392b", bg: "#fdecea", fg: "#a52a1f" },
  hari_ini: { text: "Hari ini", stripe: "#1f8a58", bg: "#e3f5ec", fg: "#13683f" },
  mendatang: { text: "Mendatang", stripe: "#4a90c2", bg: "var(--rs)", fg: "var(--ra)" },
  nonaktif: { text: "Belum dijadwalkan", stripe: "#d99a1c", bg: "#fff3d6", fg: "#7a5200" },
};

const FILTERS = [
  { key: "semua", label: "Semua" },
  { key: "terlambat", label: "Terlambat" },
  { key: "hari_ini", label: "Hari ini" },
] as const;

const btn = "inline-flex h-10 items-center justify-center gap-2 rounded-xl px-4 text-[13px] font-bold transition disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400 disabled:border-slate-200";

async function call(path: string, body: unknown, method = "POST") {
  const token = await authToken();
  const res = await fetch(path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.error || `Gagal (${res.status})`);
  return json;
}

function Row({ item, onChanged }: { item: Item; onChanged: () => void }) {
  const [draft, setDraft] = useState(item.draft?.text || "");
  const [savedText, setSavedText] = useState(item.draft?.text || ""); // isi yang sudah tersimpan di server
  const [draftNote, setDraftNote] = useState("");
  const [tersalin, setTersalin] = useState(false);
  const { toast } = useToast();
  const [busy, setBusy] = useState("");
  const [confirmSend, setConfirmSend] = useState(false);
  const [msg, setMsg] = useState("");
  const [outcome, setOutcome] = useState("");
  const [lost, setLost] = useState<string>(LOST_REASONS[0]);
  const [nominal, setNominal] = useState("");
  const [orderNo, setOrderNo] = useState("");
  const st = STATE[item.state];
  const wa = waLink(item.kontak);

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label);
    setMsg("");
    try {
      await fn();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Gagal.");
    } finally {
      setBusy("");
    }
  }

  const makeDraft = () =>
    run("draf", async () => {
      const r = await call("/api/ops/ai-performance/followup", { leadId: item.id });
      setDraft(r.draft.text);
      setSavedText(r.draft.text); // draf Agent sudah tersimpan di server
    });

  // Simpan editan admin ke draf lead (aksi save_draft yang sama dengan Follow-up Center). Gagal = tetap di layar, status tampil.
  // tampil = true hanya saat admin menekan tombol Simpan draf (toast); simpan otomatis dan jalur lain cukup memakai catatan kecil.
  async function saveDraft(text: string, tampil = false) {
    try {
      await call("/api/ops/followups", { action: "save_draft", leadId: item.id, text });
      setSavedText(text);
      setDraftNote(`Draf tersimpan ${new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" })}`);
      if (tampil) toast({ title: text.trim() ? "Draf tersimpan" : "Draf dihapus", description: item.kontak, variant: "success" });
    } catch (e) {
      const alasan = e instanceof Error ? e.message : "gagal";
      setDraftNote(`Draf belum tersimpan: ${alasan}`);
      if (tampil) toast({ title: "Draf gagal disimpan", description: alasan, variant: "destructive" });
    }
  }

  const copyDraft = async () => {
    try {
      await navigator.clipboard.writeText(draft);
    } catch {
      toast({ title: "Draf gagal disalin", description: "Izin clipboard ditolak browser. Blok teksnya lalu salin manual.", variant: "destructive" });
      return;
    }
    setTersalin(true);
    setTimeout(() => setTersalin(false), 2000);
    toast({ title: "Draf disalin", description: "Tinggal tempel di WhatsApp.", variant: "success" });
    void call("/api/ops/followups", { action: "copy_draft", leadId: item.id }).catch(() => {});
  };

  // Simpan otomatis 1,5 detik setelah berhenti mengetik, supaya editan tidak hilang saat refresh.
  useEffect(() => {
    if (draft === savedText) return;
    setDraftNote("Belum disimpan…");
    const t = setTimeout(() => void saveDraft(draft), 1500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, savedText]);

  const send = () => {
    setConfirmSend(false);
    void run("kirim", async () => {
      if (draft !== savedText) await saveDraft(draft);
      await call("/api/ops/ai-performance/followup", { leadId: item.id, action: "send", message: draft });
      onChanged();
    });
  };

  const openWa = () =>
    run("wa", async () => {
      if (draft !== savedText) await saveDraft(draft);
      await call("/api/ops/followups", { action: "open_wa", leadId: item.id, requestId: crypto.randomUUID() });
      window.open(`${wa}?text=${encodeURIComponent(draft)}`, "_blank", "noopener");
    });

  const save = () =>
    run("simpan", async () => {
      if (outcome === "closing") {
        // Closing di luar WA (mis. IG) tidak tertaut otomatis lewat nomor HP. Dengan nomor order: lead ditautkan ke order
        // (nominal = harga produk order, ikut tersinkron). Tanpa nomor order: status Closing + nominal ketikan.
        // Keduanya menutup follow-up (hasil "Membeli", tanpa jadwal).
        if (orderNo.trim()) {
          await call("/api/ops/followups", { action: "link_order", leadId: item.id, orderNumber: orderNo.trim() });
          onChanged();
          return;
        }
        await call("/api/ops/leads", { id: item.id, status: "closing", nominal: Number(nominal.replace(/\D/g, "")) || 0 }, "PATCH");
        onChanged();
        return;
      }
      const terminal = outcome === "buy" || outcome === "not_interested" || outcome === "stop";
      await call("/api/ops/followups", {
        action: "record",
        leadId: item.id,
        outcome,
        lostReason: outcome === "not_interested" ? lost : undefined,
        nextSchedule: terminal ? undefined : defaultFirstFollowup(new Date(), 2),
        requestId: crypto.randomUUID(),
      });
      onChanged();
    });

  return (
    <div className="grid shrink-0 overflow-hidden rounded-2xl border bg-white md:grid-cols-[250px_1fr]" style={{ borderColor: "var(--rl)" }}>
      <div className="flex flex-col gap-2 p-4 md:border-r" style={{ borderColor: "var(--rl)", background: "var(--rs2)" }}>
        <span className="w-fit rounded-full px-3 py-1 text-xs font-black" style={{ background: st.bg, color: st.fg }}>{st.text}</span>
        <CopyNomor nomor={item.kontak} />
        <p className="text-sm font-semibold" style={{ color: "var(--rm)" }}>{item.produk || "Produk belum tercatat"}</p>
        <p className="flex items-center gap-1.5 text-sm" style={{ color: "var(--rm)" }}>
          <Clock size={14} /> {item.nextFollowupAt ? fmtWibDateTime(item.nextFollowupAt) : "Belum ada jadwal"}
        </p>
        {item.catatan ? <p className="line-clamp-2 text-xs" style={{ color: "var(--rm)" }}>{item.catatan}</p> : null}
      </div>

      <div className="flex flex-col gap-3 p-4">
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={3}
          placeholder="Belum ada draf pesan. Klik “Siapkan draf” dan Agent akan menulisnya."
          className="w-full resize-y rounded-xl border-2 bg-white p-3 text-[15px] leading-relaxed outline-none placeholder:text-slate-400 focus-visible:border-[var(--ra)]"
          style={{ borderColor: draft ? "var(--rl)" : "var(--rl)", color: "var(--ri)" }}
        />

        {draftNote ? <p className="-mt-1 text-xs font-semibold" style={{ color: draftNote.startsWith("Draf belum") ? "#a52a1f" : "var(--rm)" }}>{draftNote}</p> : null}

        {item.sent ? (
          <p className="text-sm font-bold" style={{ color: "#13683f" }}>
            Terkirim oleh {item.sent.by} · {fmtWibDateTime(item.sent.at)}{item.sent.edited ? " · diedit" : ""}
          </p>
        ) : null}

        <ConfirmDialog
          open={confirmSend}
          title={`Kirim ke ${item.kontak}?`}
          message={`Dikirim dari nomor toko:

${draft}`}
          confirmLabel="Kirim sekarang"
          onConfirm={send}
          onCancel={() => setConfirmSend(false)}
        />

        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={!wa || !draft.trim() || !!busy || !!item.sent} onClick={() => setConfirmSend(true)} className={`${btn} hover:brightness-95`} style={{ background: "var(--rc)", color: "var(--rcf)" }}>
            {busy === "kirim" ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />} Kirim
          </button>
          <button type="button" onClick={makeDraft} disabled={!!busy} className={`${btn} text-white hover:brightness-110`} style={{ background: "var(--ra)" }}>
            {busy === "draf" ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />} {draft ? "Buat ulang draf" : "Siapkan draf"}
          </button>
          <button type="button" disabled={draft === savedText || !!busy} onClick={() => void run("simpandraf", () => saveDraft(draft, true))} className={`${btn} border-2 bg-white hover:bg-slate-50 active:scale-95`} style={{ borderColor: "var(--rl)", color: "var(--ra)" }}>
            {busy === "simpandraf" ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />} Simpan draf
          </button>
          <button type="button" disabled={!draft} onClick={() => void copyDraft()} className={`${btn} border-2 bg-white hover:bg-slate-50 active:scale-95`} style={{ borderColor: tersalin ? "#1f8a58" : "var(--rl)", color: tersalin ? "#13683f" : "var(--ra)" }}>
            {tersalin ? <Check size={15} /> : <Copy size={15} />} {tersalin ? "Tersalin" : "Salin"}
          </button>
          <button type="button" disabled={!wa || !draft || !!busy} onClick={openWa} className={`${btn} text-white hover:brightness-110`} style={{ background: "#1f8a58" }}>
            <MessageCircle size={15} /> Buka WA
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 rounded-xl p-3" style={{ background: "var(--rs2)" }}>
          <span className="text-xs font-black" style={{ color: "var(--rm)" }}>Hasil follow-up</span>
          <select value={outcome} onChange={(e) => setOutcome(e.target.value)} className="h-10 min-w-[190px] rounded-xl border-2 bg-white px-3 text-[13px] font-semibold" style={{ borderColor: "var(--rl)", color: "var(--ri)" }}>
            <option value="">Pilih hasil…</option>
            <option value="closing">Sudah closing</option>
            {OUTCOMES.filter((o) => o.code !== "buy").map((o) => <option key={o.code} value={o.code}>{o.label}</option>)}
          </select>
          {outcome === "closing" ? (
            <>
              <input
                value={orderNo}
                onChange={(e) => setOrderNo(e.target.value)}
                placeholder="Nomor order, mis. OPS-20261129-393"
                className="h-10 w-[250px] rounded-xl border-2 bg-white px-3 text-[13px]"
                style={{ borderColor: "var(--rl)", color: "var(--ri)" }}
              />
              {!orderNo.trim() ? (
                <input
                  inputMode="numeric"
                  value={nominal}
                  onChange={(e) => setNominal(e.target.value)}
                  placeholder="atau Nominal (kalau order belum ada)"
                  className="h-10 w-[250px] rounded-xl border-2 bg-white px-3 text-[13px]"
                  style={{ borderColor: "var(--rl)", color: "var(--ri)" }}
                />
              ) : (
                <span className="w-full text-xs font-semibold" style={{ color: "var(--rm)" }}>
                  Nominal diambil dari order (harga produk tanpa ongkir), dan lead tertaut ke order itu.
                </span>
              )}
            </>
          ) : null}
          {outcome === "not_interested" ? (
            <select value={lost} onChange={(e) => setLost(e.target.value)} className="h-10 rounded-xl border-2 bg-white px-3 text-[13px]" style={{ borderColor: "var(--rl)", color: "var(--ri)" }}>
              {LOST_REASONS.map((r) => <option key={r}>{r}</option>)}
            </select>
          ) : null}
          <button type="button" disabled={!outcome || !!busy} onClick={save} className={`${btn} hover:brightness-95`} style={{ background: "var(--rc)", color: "var(--rcf)" }}>
            {busy === "simpan" ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />} Simpan hasil
          </button>
          {msg ? <span className="w-full text-sm font-semibold" style={{ color: "#a52a1f" }}>{msg}</span> : null}
        </div>
      </div>
    </div>
  );
}

function Chip({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <div className="rounded-2xl bg-black/20 px-4 py-3">
      <p className="text-2xl font-black leading-none" style={{ color: tone || "#fff" }}>{value.toLocaleString("id-ID")}</p>
      <p className="mt-1 text-xs font-semibold text-white/70">{label}</p>
    </div>
  );
}

export default function FollowupAgentCard() {
  const [data, setData] = useState<Resp | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["key"]>("semua");
  const [search, setSearch] = useState("");
  const [cari, setCari] = useState(""); // kata kunci setelah jeda mengetik
  const [hasil, setHasil] = useState<{ kata: string; items: Item[]; lain: LeadDitemukan[] } | null>(null);
  const kataAktif = useRef("");

  const muatHasil = useCallback(async (kata: string) => {
    kataAktif.current = kata;
    if (!kata) {
      setHasil(null);
      setError("");
      return;
    }
    try {
      const res = await opsGet<{ items: Item[]; lain: LeadDitemukan[] }>(`/api/ops/ai-performance/followup?search=${encodeURIComponent(kata)}`);
      if (kataAktif.current !== kata) return; // sudah mengetik nomor lain
      setHasil({ kata, items: res.items, lain: res.lain });
      setError("");
    } catch (e) {
      if (kataAktif.current === kata) setError(e instanceof Error ? e.message : "Gagal mencari nomor.");
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => setCari(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    void muatHasil(cari);
  }, [cari, muatHasil]);

  const load = useCallback(async () => {
    try {
      setData(await opsGet<Resp>("/api/ops/ai-performance/followup"));
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal memuat follow-up Agent.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const shown = useMemo(
    () => ((cari ? hasil?.items : data?.items) || []).filter((i) => filter === "semua" || i.state === filter),
    [data, hasil, cari, filter],
  );
  const lain = cari && filter === "semua" ? hasil?.lain || [] : [];
  const mencari = !!cari && hasil?.kata !== cari && !error;
  const muatUlang = () => {
    void load();
    if (cari) void muatHasil(cari);
  };

  return (
    <div className="overflow-hidden rounded-3xl border shadow-sm" style={{ borderColor: "var(--rl)", background: "#fff" }}>
      <div className="p-5 text-white sm:p-6" style={{ background: "var(--ra)" }}>
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-black/20"><Users size={22} /></span>
          <div>
            <h2 className="text-xl font-black">Follow-up Agent</h2>
            <p className="text-sm text-white/75">Agent menyiapkan draf pesan. Admin yang membaca, mengirim, dan mencatat hasilnya.</p>
          </div>
        </div>
        {data ? (
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Chip label="Lead jalur Agent" value={data.stats.total} />
            <Chip label="Terlambat" value={data.stats.terlambat} tone="#ffb4a8" />
            <Chip label="Jatuh tempo hari ini" value={data.stats.hariIni} tone="#a8f0cb" />
            <Chip label="Sudah ada draf" value={data.stats.adaDraf} />
            <ProgressHariIni className="col-span-2 rounded-2xl bg-black/20 px-4 py-3 sm:col-span-4" selesai={data.stats.selesaiSaya ?? 0} sisa={data.stats.hariIni} />
            <TimHariIni className="col-span-2 sm:col-span-4" tim={data.stats.tim} />
          </div>
        ) : null}
      </div>

      <div className="p-4 sm:p-5">
        <div className="relative mb-3">
          {mencari ? (
            <Loader2 size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 animate-spin text-[#9aacb8]" />
          ) : (
            <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#9aacb8]" />
          )}
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setFilter("semua"); // hasil jangan tersembunyi oleh saringan yang sedang aktif
            }}
            placeholder="Cari nomor atau username IG"
            aria-label="Cari nomor pelanggan"
            className="h-11 w-full rounded-xl border border-[#d5e3ee] bg-[#f8fafc] pl-9 pr-3 text-sm font-semibold text-[#2a1a22] outline-none focus-visible:ring-2 focus-visible:ring-[#4a90c2]/40"
          />
        </div>
        <div className="mb-4 flex flex-wrap gap-2">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setFilter(f.key)}
              className="h-9 rounded-full border-2 px-4 text-[13px] font-bold transition"
              style={filter === f.key ? { background: "var(--ra)", borderColor: "var(--ra)", color: "#fff" } : { background: "#fff", borderColor: "var(--rl)", color: "var(--ra)" }}
            >
              {f.label}
            </button>
          ))}
        </div>

        {data?.sentSummary?.length ? (
          <div className="mb-4 rounded-xl p-3 text-sm" style={{ background: "var(--rs2)", color: "var(--ri)" }}>
            <p className="font-black">Follow-up terkirim hari ini</p>
            {data.sentSummary.map((r) => (
              <p key={r.name}>
                <b>{r.name}</b>: {r.sent} terkirim · {r.replied} dibalas · {r.closing} closing
              </p>
            ))}
          </div>
        ) : null}

        {error ? <p className="text-sm font-semibold" style={{ color: "#a52a1f" }}>{error}</p> : null}
        {!data && !error ? <p className="flex items-center gap-2 text-sm" style={{ color: "var(--rm)" }}><Loader2 size={15} className="animate-spin" /> Memuat…</p> : null}
        {data && !mencari && !error && shown.length === 0 && lain.length === 0 ? <p className="text-sm" style={{ color: "var(--rm)" }}>{cari && filter === "semua" ? "Nomor ini belum tercatat sebagai lead." : "Tidak ada lead di kategori ini."}</p> : null}

        <div className="flex flex-col gap-3">
          {shown.slice(0, 50).map((it) => <Row key={it.id} item={it} onChanged={muatUlang} />)}
        </div>
        {lain.length ? <div className={shown.length ? "mt-4" : ""}><LeadLainDitemukan items={lain} halaman="Agent" /></div> : null}
        {shown.length > 50 ? <p className="mt-3 text-xs" style={{ color: "var(--rm)" }}>Menampilkan 50 teratas dari {shown.length} lead.</p> : null}
      </div>
    </div>
  );
}
