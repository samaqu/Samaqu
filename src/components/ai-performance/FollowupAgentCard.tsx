"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Copy, Loader2, MessageCircle, Send, Sparkles } from "lucide-react";
import { authToken, opsGet } from "@/app/(internal)/panel-admin/panel-api";
import { LOST_REASONS, OUTCOMES, defaultFirstFollowup, fmtWibDateTime, waLink } from "@/lib/ops-followup";

type Item = {
  id: string;
  kontak: string;
  produk: string | null;
  catatan: string | null;
  nextFollowupAt: string | null;
  state: "terlambat" | "hari_ini" | "mendatang" | "nonaktif";
  draft: { text: string; at: string } | null;
};
type Resp = { items: Item[]; stats: { total: number; terlambat: number; hariIni: number; adaDraf: number } };

const STATE_LABEL: Record<Item["state"], { text: string; bg: string; fg: string }> = {
  terlambat: { text: "Terlambat", bg: "#FCE8E8", fg: "#9B2C2C" },
  hari_ini: { text: "Hari ini", bg: "#E6F4EC", fg: "#1f8a58" },
  mendatang: { text: "Mendatang", bg: "#EEF3F7", fg: "#4a6a80" },
  nonaktif: { text: "Belum dijadwalkan", bg: "#FFF4DC", fg: "#8a5a12" },
};

async function call(path: string, body: unknown) {
  const token = await authToken();
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.error || `Gagal (${res.status})`);
  return json;
}

function Row({ item, onChanged }: { item: Item; onChanged: () => void }) {
  const [draft, setDraft] = useState(item.draft?.text || "");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [outcome, setOutcome] = useState("");
  const [lost, setLost] = useState<string>(LOST_REASONS[0]);
  const st = STATE_LABEL[item.state];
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
    });

  const openWa = () =>
    run("wa", async () => {
      await call("/api/ops/followups", { action: "open_wa", leadId: item.id, requestId: crypto.randomUUID() });
      window.open(`${wa}?text=${encodeURIComponent(draft)}`, "_blank", "noopener");
    });

  const save = () =>
    run("simpan", async () => {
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
    <div className="rounded-2xl border bg-white p-4" style={{ borderColor: "#e3ebf1" }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-black" style={{ color: "#2a1a22" }}>{item.kontak}</p>
          <p className="text-xs" style={{ color: "#6B6A64" }}>
            {item.produk || "Produk belum tercatat"} · {item.nextFollowupAt ? fmtWibDateTime(item.nextFollowupAt) : "Belum ada jadwal"}
          </p>
        </div>
        <span className="rounded-full px-2.5 py-1 text-[11px] font-bold" style={{ background: st.bg, color: st.fg }}>{st.text}</span>
      </div>

      <textarea
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        rows={3}
        placeholder="Belum ada draf. Klik “Siapkan draf”."
        className="mt-3 w-full rounded-xl border p-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-[#4a90c2]/40"
        style={{ borderColor: "#d5e3ee", color: "#2a1a22" }}
      />

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button type="button" onClick={makeDraft} disabled={!!busy} className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-bold text-white disabled:opacity-50" style={{ background: "#2d5368" }}>
          {busy === "draf" ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />} {draft ? "Buat ulang draf" : "Siapkan draf"}
        </button>
        <button type="button" disabled={!draft} onClick={() => void navigator.clipboard.writeText(draft)} className="inline-flex h-9 items-center gap-1.5 rounded-xl border bg-white px-3 text-xs font-bold disabled:opacity-40" style={{ borderColor: "#d5e3ee", color: "#2f6f9e" }}>
          <Copy size={13} /> Salin
        </button>
        <button type="button" disabled={!wa || !draft || !!busy} onClick={openWa} className="inline-flex h-9 items-center gap-1.5 rounded-xl border bg-white px-3 text-xs font-bold disabled:opacity-40" style={{ borderColor: "#d5e3ee", color: "#1f8a58" }}>
          <MessageCircle size={13} /> Buka WA
        </button>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2 border-t pt-3" style={{ borderColor: "#eef3f7" }}>
        <select value={outcome} onChange={(e) => setOutcome(e.target.value)} className="h-9 rounded-xl border bg-white px-2 text-xs font-bold" style={{ borderColor: "#d5e3ee" }}>
          <option value="">Catat hasil…</option>
          {OUTCOMES.map((o) => <option key={o.code} value={o.code}>{o.label}</option>)}
        </select>
        {outcome === "not_interested" ? (
          <select value={lost} onChange={(e) => setLost(e.target.value)} className="h-9 rounded-xl border bg-white px-2 text-xs" style={{ borderColor: "#d5e3ee" }}>
            {LOST_REASONS.map((r) => <option key={r}>{r}</option>)}
          </select>
        ) : null}
        <button type="button" disabled={!outcome || !!busy} onClick={save} className="inline-flex h-9 items-center gap-1.5 rounded-xl border bg-white px-3 text-xs font-bold disabled:opacity-40" style={{ borderColor: "#d5e3ee", color: "#2a1a22" }}>
          {busy === "simpan" ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />} Simpan
        </button>
        {msg ? <span className="text-xs" style={{ color: "#9B2C2C" }}>{msg}</span> : null}
      </div>
    </div>
  );
}

export default function FollowupAgentCard() {
  const [data, setData] = useState<Resp | null>(null);
  const [error, setError] = useState("");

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

  return (
    <div className="rounded-3xl border bg-white p-5 shadow-sm" style={{ borderColor: "#e3ebf1" }}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="flex items-center gap-2 text-base font-black" style={{ color: "#2a1a22" }}><Check size={16} style={{ color: "#2d5368" }} /> Follow-up Agent</p>
          <p className="mt-0.5 text-xs" style={{ color: "#6B6A64" }}>
            Lead jalur Agent. Agent hanya menyiapkan draf pesan; admin yang membaca, mengirim, dan mencatat hasilnya.
          </p>
        </div>
        {data ? (
          <p className="text-xs font-bold" style={{ color: "#4a6a80" }}>
            {data.stats.total} lead · {data.stats.terlambat} terlambat · {data.stats.hariIni} hari ini · {data.stats.adaDraf} sudah ada draf
          </p>
        ) : null}
      </div>

      {error ? <p className="mt-3 text-sm" style={{ color: "#9B2C2C" }}>{error}</p> : null}
      {!data && !error ? <p className="mt-4 flex items-center gap-2 text-sm" style={{ color: "#6B6A64" }}><Loader2 size={14} className="animate-spin" /> Memuat…</p> : null}
      {data && data.items.length === 0 ? <p className="mt-4 text-sm" style={{ color: "#6B6A64" }}>Tidak ada lead Agent yang perlu di-follow-up.</p> : null}

      <div className="mt-4 flex max-h-[640px] flex-col gap-3 overflow-y-auto">
        {data?.items.slice(0, 50).map((it) => <Row key={it.id} item={it} onChanged={load} />)}
      </div>
      {data && data.items.length > 50 ? <p className="mt-2 text-[11px]" style={{ color: "#8a7d83" }}>Menampilkan 50 teratas dari {data.items.length} lead.</p> : null}
    </div>
  );
}
