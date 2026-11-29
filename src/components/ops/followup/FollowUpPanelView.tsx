"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import * as Lucide from "lucide-react";
import {
  AlertTriangle,
  Clock,
  Heart,
  Loader2,
  MessageCircle,
  RefreshCw,
  Search,
  ShoppingBag,
  Sparkles,
  X,
} from "lucide-react";
import { IconCalendarClock, IconCheckCircle } from "@/components/ops/icons";
import { useToast } from "@/components/ops/ui/use-toast";
import {
  LOST_REASONS,
  OUTCOMES,
  defaultFirstFollowup,
  fmtWibDateTime,
  waLink,
  wibInputToIso,
} from "@/lib/ops-followup";

/**
 * Tampilan Follow-up untuk PANEL ADMIN (redesign): HP dulu, satu layar, bahasa sehari-hari.
 *
 * Memakai API dan aturan status yang SAMA dengan halaman Office (`/api/ops/followups`): tampilan saja yang baru,
 * jadi logika yang sudah teruji tidak ditulis ulang. Halaman Office (`ops/follow-up/page.tsx`) tidak diubah.
 * Gaya mengikuti AI Performance Center (hero gelap, kartu angka, chip berwarna).
 */

type View = "today" | "overdue" | "unscheduled" | "history";

type TaskLead = {
  id: string;
  kontak: string;
  produk?: string | null;
  sumber?: string | null;
  pic?: string | null;
  outcome?: string | null;
  note?: string | null;
  lastContactAt?: string | null;
  nextFollowupAt?: string | null;
  tanggal?: string | null;
};

type ActivityItem = {
  id: string;
  kontak: string;
  produk?: string | null;
  actor?: string | null;
  action: string;
  outcome?: string | null;
  note?: string | null;
  createdAt: string;
};

/**
 * Daftar tipe ikon project ini terbatas (`src/types/lucide-react.d.ts`), tapi ikonnya ada di runtime. Ikon di luar
 * daftar itu diambil lewat namespace dengan cadangan ikon yang pasti ada (pola yang sama dengan `ops/icons.ts`).
 */
const pickIcon = (...names: string[]): any => {
  for (const name of names) {
    const icon = (Lucide as any)[name];
    if (icon) return icon;
  }
  return (Lucide as any).Clock;
};
const IconBan = pickIcon("Ban", "XCircle");
const IconHourglass = pickIcon("Hourglass", "Timer");
const IconThumbsDown = pickIcon("ThumbsDown", "XCircle");

const PAGE = 24;
const DAY_MS = 86_400_000;
const WIB_MS = 7 * 3_600_000;

const ACTION_LABEL: Record<string, string> = {
  open_wa: "Membuka WhatsApp",
  draft_ai: "Draf pesan dibuat",
  draft_copy: "Draf disalin",
  auto_result: "Hasil dicatat otomatis",
  result: "Hasil dicatat",
  schedule: "Jadwal diubah",
  set_pic: "Penanggung jawab diubah",
  created: "Lead dibuat",
  bulk_cleanup: "Pembersihan otomatis",
};

const nfmt = (value: number | null | undefined) => (Number(value) || 0).toLocaleString("id-ID");

async function opsFetch(path: string, init?: RequestInit) {
  const { supabase } = await import("@/lib/supabase");
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  const res = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(init?.headers || {}) },
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(json?.error || `Request gagal (${res.status})`);
  return json;
}

/** Nomor hari (WIB) dari epoch ms, supaya selisih hari tidak bergantung zona waktu browser. */
const wibDayIndex = (ms: number) => Math.floor((ms + WIB_MS) / DAY_MS);

function daysAgo(iso?: string | null): number | null {
  if (!iso) return null;
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return null;
  return wibDayIndex(Date.now()) - wibDayIndex(time);
}

function agoText(iso: string | null | undefined, empty: string): string {
  const n = daysAgo(iso);
  if (n === null) return empty;
  if (n <= 0) return "hari ini";
  if (n === 1) return "kemarin";
  return `${n} hari lalu`;
}

/** Jadwal berikutnya: "besok 10.00 WIB", "3 hari lagi", dan seterusnya (10.00 WIB sesuai SOP). */
const PRESETS = [
  { key: "1", label: "Besok", hint: "10.00 WIB", days: 1 },
  { key: "3", label: "3 hari lagi", hint: "10.00 WIB", days: 3 },
  { key: "7", label: "Minggu depan", hint: "10.00 WIB", days: 7 },
] as const;

type PresetKey = (typeof PRESETS)[number]["key"] | "custom";

function scheduleIso(preset: PresetKey, custom: string): string | null {
  if (preset === "custom") return wibInputToIso(custom);
  const found = PRESETS.find((p) => p.key === preset);
  return found ? defaultFirstFollowup(new Date(), found.days, 10) : null;
}

function StatusChip({ lead }: { lead: TaskLead }) {
  if (!lead.nextFollowupAt) {
    return (
      <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-600">
        <IconCalendarClock size={12} /> Belum dijadwalkan
      </span>
    );
  }
  const late = daysAgo(lead.nextFollowupAt);
  if (late !== null && late >= 1) {
    return (
      <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-red-50 px-2.5 py-1 text-[11px] font-bold text-red-700">
        <AlertTriangle size={12} /> Terlambat {late} hari
      </span>
    );
  }
  if (late !== null && late === 0) {
    return (
      <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-700">
        <Clock size={12} /> Hari ini
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-600">
      <IconCalendarClock size={12} /> {fmtWibDateTime(lead.nextFollowupAt)}
    </span>
  );
}

/**
 * Lembar yang naik dari bawah di HP dan menempel di kanan di layar lebar. Hanya animasi MASUK: saat ditutup lembar
 * langsung hilang, supaya penutupan tidak bisa tertahan oleh animasi keluar (mis. tab di latar belakang).
 */
function Sheet({ title, subtitle, onClose, children }: { title: string; subtitle?: string; onClose: () => void; children: ReactNode }) {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      className="fixed inset-0 z-[150] flex items-end bg-black/45 md:items-stretch md:justify-end"
      onClick={onClose}
    >
      <motion.div
        initial={{ y: 48, opacity: 0.6 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ type: "spring", damping: 30, stiffness: 320 }}
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl md:max-h-none md:w-[440px] md:rounded-none"
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[#e3ebf1] px-5 py-4">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-widest text-[#7c93a6]">{title}</p>
            {subtitle ? <p className="mt-1 truncate text-lg font-black text-[#2a1a22]">{subtitle}</p> : null}
          </div>
          <button type="button" onClick={onClose} aria-label="Tutup" className="shrink-0 rounded-xl p-2 text-slate-500 hover:bg-slate-100">
            <X size={18} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
      </motion.div>
    </motion.div>
  );
}

function SchedulePicker({
  preset,
  custom,
  onPreset,
  onCustom,
}: {
  preset: PresetKey;
  custom: string;
  onPreset: (key: PresetKey) => void;
  onCustom: (value: string) => void;
}) {
  return (
    <div>
      <p className="mb-2 text-sm font-black text-[#2a1a22]">Kapan dihubungi lagi?</p>
      <div className="grid grid-cols-3 gap-2">
        {PRESETS.map((p) => (
          <button
            key={p.key}
            type="button"
            onClick={() => onPreset(p.key)}
            aria-pressed={preset === p.key}
            className={`rounded-2xl border-2 px-2 py-3 text-center transition-colors ${
              preset === p.key ? "border-[#2f6f9e] bg-[#e8f3fb]" : "border-[#e3ebf1] bg-white hover:border-[#b9d3e6]"
            }`}
          >
            <span className="block text-sm font-black text-[#2a1a22]">{p.label}</span>
            <span className="block text-[10px] font-semibold text-[#7c93a6]">{p.hint}</span>
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={() => onPreset("custom")}
        aria-pressed={preset === "custom"}
        className={`mt-2 w-full rounded-2xl border-2 px-3 py-2.5 text-left text-sm font-bold ${
          preset === "custom" ? "border-[#2f6f9e] bg-[#e8f3fb] text-[#2a1a22]" : "border-[#e3ebf1] text-slate-600"
        }`}
      >
        Pilih tanggal sendiri
      </button>
      {preset === "custom" ? (
        <input
          type="datetime-local"
          value={custom}
          onChange={(event) => onCustom(event.target.value)}
          className="mt-2 w-full rounded-2xl border border-[#d5e3ee] px-3 py-2.5 text-sm font-semibold text-[#2a1a22] outline-none focus-visible:ring-2 focus-visible:ring-[#4a90c2]/40"
        />
      ) : null}
    </div>
  );
}

const CHOICES = [
  { code: "no_reply", title: "Belum dibalas", hint: "Pesan sudah dikirim, customer belum menjawab", icon: IconHourglass, tone: "#8a5a12", bg: "#fff6e5", schedule: true },
  { code: "interested", title: "Masih tertarik", hint: "Customer membalas dan masih mempertimbangkan", icon: Heart, tone: "#2f6f9e", bg: "#e8f3fb", schedule: true },
  { code: "buy", title: "Mau beli", hint: "Customer siap pesan, buat transaksinya di menu Transaksi", icon: ShoppingBag, tone: "#1f8a58", bg: "#e8f6ee", schedule: false },
  { code: "not_interested", title: "Tidak berminat", hint: "Customer menolak, pilih alasannya", icon: IconThumbsDown, tone: "#b24a4a", bg: "#fdecec", schedule: false },
  { code: "stop", title: "Jangan dihubungi lagi", hint: "Customer minta berhenti dihubungi", icon: IconBan, tone: "#5b6470", bg: "#eef0f3", schedule: false },
] as const;

function ResultSheet({ lead, onClose, onSaved }: { lead: TaskLead; onClose: () => void; onSaved: () => void }) {
  const { toast } = useToast();
  const [code, setCode] = useState<string>("");
  const [preset, setPreset] = useState<PresetKey>("1");
  const [custom, setCustom] = useState("");
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [showNote, setShowNote] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [requestId] = useState(() => `fu-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);

  const choice = CHOICES.find((item) => item.code === code);

  async function submit() {
    if (!choice) {
      setError("Pilih hasilnya dulu ya.");
      return;
    }
    if (choice.code === "not_interested" && !reason) {
      setError("Pilih alasannya dulu ya.");
      return;
    }
    if (choice.code === "stop" && !confirmStop) {
      setConfirmStop(true);
      setError("");
      return;
    }
    const nextSchedule = choice.schedule ? scheduleIso(preset, custom) : null;
    if (choice.schedule && !nextSchedule) {
      setError("Pilih kapan dihubungi lagi.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await opsFetch("/api/ops/followups", {
        method: "POST",
        body: JSON.stringify({
          action: "record",
          leadId: lead.id,
          outcome: choice.code,
          note: note.trim() || null,
          nextSchedule,
          lostReason: choice.code === "not_interested" ? reason : null,
          requestId,
        }),
      });
      toast({ title: "Hasil tersimpan", description: "Daftar tugas sudah diperbarui.", variant: "success" });
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menyimpan. Coba lagi.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Sheet title="Catat hasil" subtitle={lead.kontak} onClose={() => { if (!saving) onClose(); }}>
      <p className="mb-3 text-sm font-black text-[#2a1a22]">Bagaimana hasilnya?</p>
      <div className="grid gap-2">
        {CHOICES.map((item) => {
          const Icon = item.icon;
          const active = code === item.code;
          return (
            <button
              key={item.code}
              type="button"
              onClick={() => { setCode(item.code); setConfirmStop(false); setError(""); }}
              aria-pressed={active}
              className={`flex items-center gap-3 rounded-2xl border-2 px-3.5 py-3 text-left transition-colors ${
                active ? "border-[#2a1a22] bg-[#faf7f8]" : "border-[#e3ebf1] bg-white hover:border-[#c9d6df]"
              }`}
            >
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl" style={{ background: item.bg, color: item.tone }}>
                <Icon size={18} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-black text-[#2a1a22]">{item.title}</span>
                <span className="block text-[11px] font-semibold leading-snug text-[#7c93a6]">{item.hint}</span>
              </span>
              {active ? <IconCheckCircle size={18} className="shrink-0 text-[#2a1a22]" /> : null}
            </button>
          );
        })}
      </div>

      {choice?.schedule ? (
        <div className="mt-5">
          <SchedulePicker preset={preset} custom={custom} onPreset={setPreset} onCustom={setCustom} />
        </div>
      ) : null}

      {choice?.code === "not_interested" ? (
        <div className="mt-5">
          <p className="mb-2 text-sm font-black text-[#2a1a22]">Kenapa tidak berminat?</p>
          <div className="flex flex-wrap gap-2">
            {LOST_REASONS.map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => setReason(item)}
                aria-pressed={reason === item}
                className={`rounded-full border-2 px-3 py-1.5 text-xs font-bold ${
                  reason === item ? "border-[#2a1a22] bg-[#faf7f8] text-[#2a1a22]" : "border-[#e3ebf1] text-slate-600"
                }`}
              >
                {item}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {choice?.code === "buy" ? (
        <div className="mt-5 rounded-2xl border border-[#cfe9da] bg-[#f1faf5] p-3.5 text-xs font-semibold leading-relaxed text-[#1f6b47]">
          Order <b>tidak dibuat otomatis</b> dari sini. Buat transaksinya di menu{" "}
          <a href="/panel-admin/transaksi" className="font-black underline">Transaksi</a>, lalu tulis nomor ordernya di catatan.
        </div>
      ) : null}

      {choice?.code === "stop" ? (
        <div className={`mt-5 rounded-2xl border p-3.5 text-xs font-semibold leading-relaxed ${confirmStop ? "border-red-300 bg-red-50 text-red-800" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
          {confirmStop
            ? "Yakin? Semua tugas follow-up untuk pelanggan ini akan dihentikan dan tidak akan dibuat lagi."
            : `${lead.kontak} akan ditandai "jangan dihubungi lagi".`}
        </div>
      ) : null}

      {choice ? (
        <div className="mt-5">
          {showNote ? (
            <textarea
              value={note}
              onChange={(event) => setNote(event.target.value)}
              rows={3}
              placeholder="Catatan singkat, misalnya: tanya ukuran L, mau lihat warna dulu"
              className="w-full resize-none rounded-2xl border border-[#d5e3ee] px-3 py-2.5 text-sm text-[#2a1a22] outline-none focus-visible:ring-2 focus-visible:ring-[#4a90c2]/40"
            />
          ) : (
            <button type="button" onClick={() => setShowNote(true)} className="text-xs font-bold text-[#2f6f9e] underline">
              Tambah catatan (boleh dilewati)
            </button>
          )}
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="mt-4 rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-semibold text-red-700">{error}</p>
      ) : null}

      <div className="mt-6 grid gap-2">
        <button
          type="button"
          onClick={() => void submit()}
          disabled={saving || !choice}
          className="inline-flex h-12 items-center justify-center gap-2 rounded-2xl bg-[#2a1a22] text-sm font-black text-white disabled:opacity-40"
        >
          {saving ? <Loader2 size={16} className="animate-spin" /> : null}
          {choice?.code === "stop" && confirmStop ? "Ya, hentikan follow-up" : "Simpan hasil"}
        </button>
        <button
          type="button"
          onClick={() => { if (!saving) onClose(); }}
          className="inline-flex h-12 items-center justify-center rounded-2xl border border-[#d5e3ee] text-sm font-black text-slate-600"
        >
          Batal
        </button>
      </div>
    </Sheet>
  );
}

function SnoozeSheet({ lead, onClose, onSaved }: { lead: TaskLead; onClose: () => void; onSaved: () => void }) {
  const { toast } = useToast();
  const [preset, setPreset] = useState<PresetKey>("1");
  const [custom, setCustom] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    const nextSchedule = scheduleIso(preset, custom);
    if (!nextSchedule) {
      setError("Pilih kapan dihubungi lagi.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await opsFetch("/api/ops/followups", {
        method: "POST",
        body: JSON.stringify({ action: "schedule", leadId: lead.id, nextSchedule, requestId: `sch-${lead.id}-${Date.now()}` }),
      });
      toast({ title: "Jadwal diubah", description: `${lead.kontak} dijadwalkan ulang.`, variant: "success" });
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menyimpan. Coba lagi.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Sheet title={lead.nextFollowupAt ? "Tunda follow-up" : "Jadwalkan follow-up"} subtitle={lead.kontak} onClose={() => { if (!saving) onClose(); }}>
      <SchedulePicker preset={preset} custom={custom} onPreset={setPreset} onCustom={setCustom} />
      {error ? (
        <p role="alert" className="mt-4 rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-semibold text-red-700">{error}</p>
      ) : null}
      <div className="mt-6 grid gap-2">
        <button
          type="button"
          onClick={() => void submit()}
          disabled={saving}
          className="inline-flex h-12 items-center justify-center gap-2 rounded-2xl bg-[#2a1a22] text-sm font-black text-white disabled:opacity-40"
        >
          {saving ? <Loader2 size={16} className="animate-spin" /> : null}
          Simpan jadwal
        </button>
        <button
          type="button"
          onClick={() => { if (!saving) onClose(); }}
          className="inline-flex h-12 items-center justify-center rounded-2xl border border-[#d5e3ee] text-sm font-black text-slate-600"
        >
          Batal
        </button>
      </div>
    </Sheet>
  );
}

function DraftSheet({ lead, onClose, onWa }: { lead: TaskLead; onClose: () => void; onWa: (text: string) => void }) {
  const [text, setText] = useState("");
  const [reasons, setReasons] = useState<string[]>([]);
  const [chatRows, setChatRows] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  async function make() {
    setLoading(true);
    setError("");
    setCopied(false);
    try {
      const json = await opsFetch("/api/ops/followups", { method: "POST", body: JSON.stringify({ action: "draft", leadId: lead.id }) });
      setText(json.draft.text);
      setReasons(json.draft.reasons || []);
      setChatRows(json.draft.chatRows ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal membuat draf. Coba lagi.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Sheet title="Draf pesan" subtitle={lead.kontak} onClose={() => { if (!loading) onClose(); }}>
      <p className="mb-3 text-xs font-semibold leading-relaxed text-[#6b7f8f]">
        Ini contoh pesan dari AI. Baca dan sesuaikan dulu sebelum dikirim, karena kamu yang paling tahu pelanggannya.
      </p>
      {!text ? (
        <button
          type="button"
          onClick={() => void make()}
          disabled={loading}
          className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#2a1a22] text-sm font-black text-white disabled:opacity-50"
        >
          {loading ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />} Buat draf pesan
        </button>
      ) : (
        <>
          <textarea
            value={text}
            onChange={(event) => setText(event.target.value)}
            rows={6}
            className="w-full resize-y rounded-2xl border-2 border-[#c9d6df] bg-white p-3 text-[15px] leading-relaxed text-[#2a1a22] outline-none focus-visible:border-[#4a90c2]"
          />
          {chatRows === 0 ? (
            <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
              Riwayat chat pelanggan ini tidak ditemukan, jadi draf hanya dari data lead. Cek dulu isi chatnya di WhatsApp.
            </p>
          ) : null}
          {reasons.length ? (
            <div className="mt-3 rounded-2xl bg-[#eef4f9] p-3.5">
              <p className="text-sm font-black text-[#2a1a22]">Kenapa begini?</p>
              <ul className="mt-1.5 list-disc space-y-1 pl-5 text-xs font-semibold leading-relaxed text-[#3d5566]">
                {reasons.map((reason) => <li key={reason}>{reason}</li>)}
              </ul>
            </div>
          ) : null}
          <div className="mt-4 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(text);
                setCopied(true);
                void opsFetch("/api/ops/followups", { method: "POST", body: JSON.stringify({ action: "copy_draft", leadId: lead.id }) }).catch(() => {});
              }}
              className="inline-flex h-11 items-center justify-center rounded-xl border-2 border-[#9db8cb] text-sm font-black text-[#25506b]"
            >
              {copied ? "Tersalin" : "Salin"}
            </button>
            <button
              type="button"
              onClick={() => onWa(text)}
              className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl bg-[#1fa855] text-sm font-black text-white"
            >
              <MessageCircle size={16} /> Chat WA
            </button>
          </div>
          <button
            type="button"
            onClick={() => void make()}
            disabled={loading}
            className="mt-2 inline-flex h-10 w-full items-center justify-center gap-1.5 text-xs font-black text-[#2f6f9e] disabled:opacity-50"
          >
            {loading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} Buat ulang draf
          </button>
        </>
      )}
      {error ? <p role="alert" className="mt-3 rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-semibold text-red-700">{error}</p> : null}
    </Sheet>
  );
}

type CoachingRow = { actor: string; name: string; draf: number; apaAdanya: number; diedit: number; disalin: number; tidakDipakai: number; membalas: number; closing: number };

/** Ringkasan pemakaian draf per admin untuk Kepala Staff. Server menolak (403) selain Owner/Leader, jadi kartu hanya muncul untuk mereka. */
function CoachingCard() {
  const q = useQuery({
    queryKey: ["followups", "coaching"],
    retry: false,
    queryFn: async () => (await opsFetch("/api/ops/followups?view=coaching")) as { rows: CoachingRow[]; days: number },
  });
  if (q.isLoading || q.isError || !q.data) return null;
  const rows = q.data.rows;
  return (
    <div className="mb-3 rounded-2xl border border-[#c9d8e3] bg-white p-4 shadow-sm">
      <p className="text-base font-black text-[#2a1a22]">Coaching: pemakaian draf pesan</p>
      <p className="mt-0.5 text-xs font-semibold leading-relaxed text-[#6b7f8f]">
        {q.data.days} hari terakhir, per admin. Satu lead dihitung satu kali. &quot;Dikirim&quot; berarti admin menekan Chat WA dengan draf itu, belum tentu terkirim.
        Closing sesudah draf belum tentu karena draf. Pakai sebagai petunjuk bimbingan, bukan nilai.
      </p>
      {rows.length === 0 ? (
        <p className="mt-3 text-sm text-[#3d5566]">Belum ada draf yang dibuat. Angka muncul setelah admin memakai tombol Draf pesan.</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[560px] text-left text-sm">
            <thead>
              <tr className="text-[11px] font-bold text-[#6b7f8f]">
                <th className="py-2 pr-3">Admin</th>
                <th className="px-2 py-2 text-right">Draf dibuat</th>
                <th className="px-2 py-2 text-right">Dikirim apa adanya</th>
                <th className="px-2 py-2 text-right">Diedit</th>
                <th className="px-2 py-2 text-right">Disalin</th>
                <th className="px-2 py-2 text-right">Tidak dipakai</th>
                <th className="px-2 py-2 text-right">Membalas</th>
                <th className="py-2 pl-2 text-right">Closing</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#eef2f5] font-semibold text-[#16293a]">
              {rows.map((r) => (
                <tr key={r.actor}>
                  <td className="py-2 pr-3 font-black">{r.name}</td>
                  <td className="px-2 py-2 text-right">{nfmt(r.draf)}</td>
                  <td className="px-2 py-2 text-right">{nfmt(r.apaAdanya)}</td>
                  <td className="px-2 py-2 text-right">{nfmt(r.diedit)}</td>
                  <td className="px-2 py-2 text-right">{nfmt(r.disalin)}</td>
                  <td className="px-2 py-2 text-right">{nfmt(r.tidakDipakai)}</td>
                  <td className="px-2 py-2 text-right">{nfmt(r.membalas)}</td>
                  <td className="py-2 pl-2 text-right">{nfmt(r.closing)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function LeadCard({
  lead,
  onWa,
  onResult,
  onSnooze,
  onDraft,
}: {
  lead: TaskLead;
  onWa: () => void;
  onResult: () => void;
  onSnooze: () => void;
  onDraft: () => void;
}) {
  const info = [lead.produk || "Produk belum dicatat", lead.sumber, `PIC ${lead.pic || "-"}`].filter(Boolean).join(" · ");
  return (
    <div className="rounded-2xl border border-[#e3ebf1] bg-white p-3.5 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 truncate text-base font-black tracking-tight text-[#2a1a22]">{lead.kontak}</p>
        <StatusChip lead={lead} />
      </div>
      <p className="mt-1 truncate text-[11px] font-semibold text-[#7c93a6]">{info}</p>
      <p className="mt-0.5 text-[11px] font-semibold text-[#9aacb8]">
        {lead.lastContactAt ? `Terakhir dihubungi ${agoText(lead.lastContactAt, "")}` : "Belum pernah dihubungi"}
      </p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={onWa}
          className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl bg-[#1fa855] text-sm font-black text-white active:scale-[.99]"
        >
          <MessageCircle size={16} /> Chat WA
        </button>
        <button
          type="button"
          onClick={onResult}
          className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl bg-[#2a1a22] text-sm font-black text-white active:scale-[.99]"
        >
          <IconCheckCircle size={16} /> Catat hasil
        </button>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <button type="button" onClick={onDraft} className="inline-flex h-9 items-center justify-center gap-1.5 text-xs font-black text-[#2f6f9e]">
          <Sparkles size={14} /> Draf pesan
        </button>
        <button type="button" onClick={onSnooze} className="inline-flex h-9 items-center justify-center gap-1.5 text-xs font-black text-[#2f6f9e]">
          <IconCalendarClock size={14} /> {lead.nextFollowupAt ? "Tunda" : "Jadwalkan"}
        </button>
      </div>
    </div>
  );
}

/** Desktop: satu baris per lead supaya banyak yang terlihat sekaligus. Di HP dipakai kartu ringkas (LeadCard). */
function LeadTable({
  leads,
  onWa,
  onResult,
  onSnooze,
  onDraft,
}: {
  leads: TaskLead[];
  onWa: (lead: TaskLead) => void;
  onResult: (lead: TaskLead) => void;
  onSnooze: (lead: TaskLead) => void;
  onDraft: (lead: TaskLead) => void;
}) {
  return (
    <div className="hidden overflow-x-auto rounded-2xl border border-[#e3ebf1] bg-white shadow-sm md:block">
      <table className="w-full text-left text-sm">
        <thead className="bg-[#f5f8fa]">
          <tr className="text-[10px] font-bold uppercase tracking-wider text-[#7c93a6]">
            <th className="px-4 py-3">Pelanggan</th>
            <th className="hidden px-3 py-3 2xl:table-cell">Asal</th>
            <th className="hidden px-3 py-3 2xl:table-cell">PIC</th>
            <th className="px-3 py-3">Status</th>
            <th className="hidden px-3 py-3 2xl:table-cell">Terakhir dihubungi</th>
            <th className="px-4 py-3 text-right">Aksi</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#eef2f5]">
          {leads.map((lead) => (
            <tr key={lead.id} className="hover:bg-[#fafcfd]">
              <td className="px-4 py-2.5">
                <p className="font-black tracking-tight text-[#2a1a22]">{lead.kontak}</p>
                <p className="max-w-[260px] truncate text-[11px] font-semibold text-[#7c93a6] 2xl:max-w-[320px]">
                  {lead.produk || "Produk belum dicatat"}
                  <span className="2xl:hidden"> · {lead.sumber || "-"} · PIC {lead.pic || "-"}</span>
                </p>
              </td>
              <td className="hidden px-3 py-2.5 2xl:table-cell">
                {lead.sumber ? (
                  <span className="rounded-full bg-[#e8f3fb] px-2.5 py-1 text-[11px] font-bold text-[#2f6f9e]">{lead.sumber}</span>
                ) : (
                  <span className="text-[#9aacb8]">-</span>
                )}
              </td>
              <td className="hidden px-3 py-2.5 2xl:table-cell">
                <span className="rounded-full bg-[#f3eef9] px-2.5 py-1 text-[11px] font-bold text-[#7a4a8a]">{lead.pic || "-"}</span>
              </td>
              <td className="px-3 py-2.5"><StatusChip lead={lead} /></td>
              <td className="hidden px-3 py-2.5 text-xs font-semibold text-[#7c93a6] 2xl:table-cell">
                {lead.lastContactAt ? agoText(lead.lastContactAt, "") : "Belum pernah"}
              </td>
              <td className="whitespace-nowrap px-4 py-2.5">
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => onWa(lead)}
                    className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#1fa855] px-3 text-xs font-black text-white hover:brightness-95"
                  >
                    <MessageCircle size={14} /> Chat WA
                  </button>
                  <button
                    type="button"
                    onClick={() => onDraft(lead)}
                    className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#d5e3ee] bg-white px-3 text-xs font-black text-[#2f6f9e] hover:bg-[#f5f8fa]"
                  >
                    <Sparkles size={14} /> Draf
                  </button>
                  <button
                    type="button"
                    onClick={() => onResult(lead)}
                    className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#2a1a22] px-3 text-xs font-black text-white hover:brightness-125"
                  >
                    <IconCheckCircle size={14} /> Catat hasil
                  </button>
                  <button
                    type="button"
                    onClick={() => onSnooze(lead)}
                    className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#d5e3ee] bg-white px-3 text-xs font-black text-[#2f6f9e] hover:bg-[#f5f8fa]"
                  >
                    <IconCalendarClock size={14} /> {lead.nextFollowupAt ? "Tunda" : "Jadwalkan"}
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function FollowUpPanelView() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [view, setView] = useState<View>("today");
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [pic, setPic] = useState("");
  const [sumber, setSumber] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [autoPicked, setAutoPicked] = useState(false);
  const [resultLead, setResultLead] = useState<TaskLead | null>(null);
  const [snoozeLead, setSnoozeLead] = useState<TaskLead | null>(null);
  const [draftLead, setDraftLead] = useState<TaskLead | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    setShown(PAGE);
  }, [view, debounced, pic, sumber]);

  const query = useQuery({
    queryKey: ["followups", "panel", view, debounced, pic, sumber],
    queryFn: async () => {
      const params = new URLSearchParams({ view, limit: "500" });
      if (debounced) params.set("search", debounced);
      if (pic) params.set("pic", pic);
      if (sumber) params.set("sumber", sumber);
      return opsFetch(`/api/ops/followups?${params.toString()}`);
    },
  });

  const stats = query.data?.stats || { today: 0, overdue: 0, unscheduled: 0, noReply: 0 };
  const options = query.data?.options || { pics: [], sumbers: [] };
  const rawItems: TaskLead[] = view === "history" ? [] : query.data?.items || [];
  const rawActivities: ActivityItem[] = view === "history" ? query.data?.items || [] : [];

  // Kalau hari ini kosong tapi ada yang perlu dikejar, langsung buka daftar itu supaya halaman tidak terlihat kosong.
  useEffect(() => {
    if (autoPicked || query.isLoading || !query.data) return;
    const s = query.data.stats || {};
    if ((s.today || 0) === 0) {
      if ((s.overdue || 0) > 0) setView("overdue");
      else if ((s.unscheduled || 0) > 0) setView("unscheduled");
    }
    setAutoPicked(true);
  }, [autoPicked, query.isLoading, query.data]);

  // Yang terlambat: paling baru dulu (masih hangat). Yang lain mengikuti urutan jadwal dari server.
  const items = useMemo(() => {
    const list = [...rawItems];
    if (view === "overdue") list.sort((a, b) => String(b.nextFollowupAt || "").localeCompare(String(a.nextFollowupAt || "")));
    return list;
  }, [rawItems, view]);

  // Pembersihan otomatis dirinci di database, tapi tidak berguna bagi admin di Riwayat.
  const activities = useMemo(() => rawActivities.filter((a) => a.action !== "bulk_cleanup"), [rawActivities]);

  const refresh = () => qc.invalidateQueries({ queryKey: ["followups"] });

  async function openWa(lead: TaskLead, text?: string) {
    const link = waLink(lead.kontak);
    if (!link) {
      toast({ title: "Nomor tidak valid", description: `Kontak "${lead.kontak}" bukan nomor WhatsApp yang bisa dipakai.`, variant: "destructive" });
      return;
    }
    window.open(text ? `${link}?text=${encodeURIComponent(text)}` : link, "_blank", "noopener,noreferrer");
    // Tercatat otomatis sebagai "sudah dihubungi" (percobaan kontak). Gagal mencatat tidak menghalangi admin.
    try {
      await opsFetch("/api/ops/followups", {
        method: "POST",
        body: JSON.stringify({ action: "open_wa", leadId: lead.id, requestId: `wa-${lead.id}-${Date.now()}`, ...(text ? { draftText: text } : {}) }),
      });
      refresh();
    } catch {
      /* diabaikan */
    }
  }

  const cards: { key: View; label: string; hint: string; value: number; icon: typeof Clock; tone: string; bg: string }[] = [
    { key: "today", label: "Hari ini", hint: "Jadwal hari ini", value: stats.today, icon: Clock, tone: "#8a5a12", bg: "#fff6e5" },
    { key: "overdue", label: "Perlu dikejar", hint: "Sudah lewat jadwal", value: stats.overdue, icon: AlertTriangle, tone: "#b24a4a", bg: "#fdecec" },
    { key: "unscheduled", label: "Belum dijadwalkan", hint: "Belum ada jadwal", value: stats.unscheduled, icon: IconCalendarClock, tone: "#2f6f9e", bg: "#e8f3fb" },
  ];

  const visible = items.slice(0, shown);
  const loading = query.isLoading && !query.data;

  return (
    <section className="flex min-h-0 flex-col gap-4">
      {/* Hero */}
      <div className="overflow-hidden rounded-3xl p-5 text-white shadow-sm sm:p-6" style={{ background: "linear-gradient(120deg,#1f3a4d 0%,#2d5368 60%,#3b687d 100%)" }}>
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/12"><Sparkles size={20} /></span>
          <div>
            <p className="text-sm font-black">Follow-up pelanggan</p>
            <p className="text-xs text-white/60">Jangan sampai ada peluang yang terlewat</p>
          </div>
        </div>
        <h1 className="mt-5 text-2xl font-black sm:text-3xl">
          {loading ? "Memuat tugas..." : stats.today > 0 ? `${nfmt(stats.today)} pelanggan perlu dihubungi hari ini` : "Tidak ada jadwal hari ini"}
        </h1>
        <p className="mt-1 text-sm text-white/70">
          {loading
            ? " "
            : stats.overdue > 0
              ? `${nfmt(stats.overdue)} pelanggan lain menunggu dikejar. Mulai dari yang paling baru supaya peluangnya masih hangat.`
              : "Semua tugas sudah beres. Kerja bagus."}
        </p>
      </div>

      {/* Tiga kartu angka = tiga daftar */}
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        {cards.map((card) => {
          const Icon = card.icon;
          const active = view === card.key;
          return (
            <button
              key={card.key}
              type="button"
              onClick={() => setView(card.key)}
              aria-pressed={active}
              className={`rounded-2xl border bg-white p-3 text-left shadow-sm transition-all sm:p-4 ${
                active ? "border-[#2a1a22] ring-2 ring-[#2a1a22]/10" : "border-[#e3ebf1] hover:border-[#c9d6df]"
              }`}
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-lg" style={{ background: card.bg, color: card.tone }}>
                <Icon size={16} />
              </span>
              <p className="mt-2 text-2xl font-black tabular-nums text-[#2a1a22]">{nfmt(card.value)}</p>
              <p className="text-[11px] font-black leading-tight text-[#2a1a22]">{card.label}</p>
              <p className="hidden text-[10px] font-semibold text-[#7c93a6] sm:block">{card.hint}</p>
            </button>
          );
        })}
      </div>

      {/* Cari dan saring */}
      <div className="rounded-2xl border border-[#e3ebf1] bg-white p-3 shadow-sm">
        <div className="flex flex-col gap-2 md:flex-row md:items-center">
          <div className="relative md:flex-1">
            <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#9aacb8]" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Cari nomor pelanggan"
              aria-label="Cari nomor pelanggan"
              className="h-11 w-full rounded-xl border border-[#d5e3ee] bg-[#f8fafc] pl-9 pr-3 text-sm font-semibold text-[#2a1a22] outline-none focus-visible:ring-2 focus-visible:ring-[#4a90c2]/40"
            />
          </div>
          <div className="grid grid-cols-2 gap-2 md:flex">
            <select
              value={pic}
              onChange={(event) => setPic(event.target.value)}
              aria-label="Penanggung jawab"
              className="h-11 rounded-xl border border-[#d5e3ee] bg-white px-3 text-xs font-bold text-[#2a1a22] md:w-36"
            >
              <option value="">Semua PIC</option>
              {options.pics.map((item: string) => <option key={item} value={item}>{item}</option>)}
            </select>
            <select
              value={sumber}
              onChange={(event) => setSumber(event.target.value)}
              aria-label="Asal pelanggan"
              className="h-11 rounded-xl border border-[#d5e3ee] bg-white px-3 text-xs font-bold text-[#2a1a22] md:w-36"
            >
              <option value="">Semua asal</option>
              {options.sumbers.map((item: string) => <option key={item} value={item}>{item}</option>)}
            </select>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setView(view === "history" ? "today" : "history")}
              aria-pressed={view === "history"}
              className={`inline-flex h-11 flex-1 items-center justify-center rounded-xl border px-4 text-xs font-black md:flex-none ${
                view === "history" ? "border-[#2a1a22] bg-[#2a1a22] text-white" : "border-[#d5e3ee] text-slate-600"
              }`}
            >
              Riwayat aktivitas
            </button>
            <button
              type="button"
              onClick={refresh}
              className="inline-flex h-11 items-center gap-2 rounded-xl border border-[#d5e3ee] px-4 text-xs font-black text-[#2f6f9e]"
            >
              {query.isFetching ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} Muat ulang
            </button>
          </div>
        </div>
      </div>

      {/* Isi */}
      {loading ? (
        <div className="grid gap-2.5">
          {[0, 1, 2, 3, 4].map((i) => <div key={i} className="h-24 animate-pulse rounded-2xl bg-slate-100 md:h-14" />)}
        </div>
      ) : query.isError ? (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-8 text-center">
          <AlertTriangle className="mx-auto mb-2 text-red-600" size={28} />
          <p className="font-black text-red-800">Data belum berhasil dimuat.</p>
          <p className="mt-1 text-sm text-red-700">Periksa koneksi lalu coba lagi.</p>
          <button type="button" onClick={refresh} className="mt-4 inline-flex h-11 items-center gap-2 rounded-2xl bg-red-600 px-5 text-sm font-black text-white">
            <RefreshCw size={15} /> Coba lagi
          </button>
        </div>
      ) : view === "history" ? (
        <>
        <CoachingCard />
        {activities.length === 0 ? (
          <EmptyState title="Belum ada aktivitas follow-up." desc="Setiap kali admin membuka WhatsApp atau mencatat hasil, riwayatnya muncul di sini." />
        ) : (
          <div className="divide-y divide-[#eef2f5] rounded-2xl border border-[#e3ebf1] bg-white shadow-sm">
            {activities.slice(0, 100).map((a) => (
              <div key={a.id} className="px-4 py-3">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-sm font-black text-[#2a1a22]">{a.kontak}</span>
                  <span className="text-xs font-bold text-[#2f6f9e]">{ACTION_LABEL[a.action] || a.action}</span>
                  {a.outcome ? (
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-600">
                      {OUTCOMES.find((o) => o.code === a.outcome)?.label || a.outcome}
                    </span>
                  ) : null}
                </div>
                <p className="mt-0.5 text-[11px] font-semibold text-[#7c93a6]">{fmtWibDateTime(a.createdAt)} WIB oleh {a.actor || "admin"}</p>
                {a.note ? <p className="mt-1 text-xs text-slate-600">{a.note}</p> : null}
              </div>
            ))}
          </div>
        )}
        </>
      ) : items.length === 0 ? (
        <EmptyState
          title={view === "unscheduled" ? "Semua pelanggan sudah punya jadwal." : view === "overdue" ? "Tidak ada yang perlu dikejar." : "Tidak ada jadwal hari ini."}
          desc="Semua follow-up untuk pilihan ini sudah beres."
          action={view !== "today" && stats.today > 0 ? { label: "Lihat jadwal hari ini", onClick: () => setView("today") } : undefined}
        />
      ) : (
        <>
          {view === "overdue" && stats.overdue > items.length ? (
            <p className="text-xs font-semibold text-[#7c93a6]">Menampilkan {nfmt(items.length)} dari {nfmt(stats.overdue)} tugas.</p>
          ) : null}
          <div className="grid gap-2.5 md:hidden">
            {visible.map((lead) => (
              <LeadCard
                key={lead.id}
                lead={lead}
                onWa={() => void openWa(lead)}
                onResult={() => setResultLead(lead)}
                onSnooze={() => setSnoozeLead(lead)}
                onDraft={() => setDraftLead(lead)}
              />
            ))}
          </div>
          <LeadTable
            leads={visible}
            onWa={(lead) => void openWa(lead)}
            onResult={setResultLead}
            onSnooze={setSnoozeLead}
            onDraft={setDraftLead}
          />
          {items.length > shown ? (
            <button
              type="button"
              onClick={() => setShown((value) => value + PAGE)}
              className="inline-flex h-12 items-center justify-center rounded-2xl border border-[#d5e3ee] bg-white text-sm font-black text-[#2f6f9e]"
            >
              Tampilkan lebih banyak ({nfmt(items.length - shown)} lagi)
            </button>
          ) : null}
        </>
      )}

      {resultLead ? (
        <ResultSheet key={resultLead.id} lead={resultLead} onClose={() => setResultLead(null)} onSaved={refresh} />
      ) : null}
      {draftLead ? (
        <DraftSheet
          key={draftLead.id}
          lead={draftLead}
          onClose={() => setDraftLead(null)}
          onWa={(text) => { void openWa(draftLead, text); }}
        />
      ) : null}
      {snoozeLead ? (
        <SnoozeSheet key={snoozeLead.id} lead={snoozeLead} onClose={() => setSnoozeLead(null)} onSaved={refresh} />
      ) : null}
    </section>
  );
}

function EmptyState({ title, desc, action }: { title: string; desc: string; action?: { label: string; onClick: () => void } }) {
  return (
    <div className="rounded-2xl border border-[#e3ebf1] bg-white p-10 text-center shadow-sm">
      <span className="mx-auto mb-3 grid h-14 w-14 place-items-center rounded-2xl bg-[#e8f6ee] text-[#1f8a58]">
        <IconCheckCircle size={26} />
      </span>
      <p className="font-black text-[#2a1a22]">{title}</p>
      <p className="mt-1 text-sm text-[#7c93a6]">{desc}</p>
      {action ? (
        <button type="button" onClick={action.onClick} className="mt-4 inline-flex h-11 items-center rounded-2xl bg-[#2a1a22] px-5 text-sm font-black text-white">
          {action.label}
        </button>
      ) : null}
    </div>
  );
}
