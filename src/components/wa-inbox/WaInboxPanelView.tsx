"use client";

/**
 * Inbox WhatsApp di panel admin.
 *
 * Semua aksi lewat `/api/ops/wa-panel` (penerus ke fungsi `wa-admin` yang juga dipakai inbox Academy dan bot), jadi daftar
 * chat, status "diambil alih", riwayat, balasan, dan kirim foto persis sama dengan Academy. Membalas otomatis mengambil
 * alih chat dari bot (aturan di server, bukan di sini).
 */

import { startVisiblePolling } from "@/lib/visible-poll";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { isAdminQueue, picLabel } from "@/lib/pic-label";
import ConfirmDialog from "@/components/ops/ConfirmDialog";
import WaTemplatesManager from "./WaTemplatesManager";
import { customerNameFor, fillTemplate, type WaTemplate } from "@/lib/wa-template";
import { loadTemplates } from "@/lib/wa-templates-client";

interface Conversation {
  sender: string;
  name: string;
  lastMessage: string;
  lastAt: string;
  lastFrom?: "customer" | "kita";
  pending: number;
  oldestPendingAt?: string | null;
  total: number;
  handover: boolean;
  /** Admin penanggung jawab chat (tahap 5a); null = belum ada pemilik (Antrean). */
  owner?: { userId: string; name: string } | null;
}

interface Message {
  id: string;
  message: string | null;
  status: string;
  created_at: string;
  replied_at?: string | null;
  reply_text?: string | null;
  reply_media_url?: string | null;
  media_url?: string | null;
  filename?: string | null;
  error?: string | null;
  admin_email?: string | null;
}

interface Stats {
  pending: number;
  processing: number;
  sent: number;
  skipped: number;
  total: number;
}

const INK = "#1f2937";
const SUB = "#6b7280";
const LINE = "#e5e7eb";
const SOFT = "#f8fafc";

async function call<T>(payload: Record<string, unknown>): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  const res = await fetch("/api/ops/wa-panel", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(payload),
    cache: "no-store",
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.ok) throw new Error(json?.error || `Gagal memuat (HTTP ${res.status})`);
  return json as T;
}

const wibParts = (iso: string) =>
  new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date(iso));

function timeLabel(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const p = Object.fromEntries(wibParts(iso).map((x) => [x.type, x.value]));
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(t));
  return day === today ? `${p.hour}.${p.minute}` : `${p.day} ${p.month}`;
}

function clock(iso: string): string {
  const p = Object.fromEntries(wibParts(iso).map((x) => [x.type, x.value]));
  return `${p.day} ${p.month} · ${p.hour}.${p.minute}`;
}

/**
 * Lama menunggu → teks + warna (HANYA informasi, tidak memicu apa pun). Batas warna mengikuti pengaturan SLA
 * (Performa Admin): hijau sebelum batas warning, kuning sebelum batas terlambat, merah sesudahnya. Bawaan 5 dan 10 menit
 * (dipakai juga bila pengaturan gagal dimuat), sama seperti sebelumnya.
 */
function waitInfo(iso?: string | null, warnMin = 5, lateMin = 10): { text: string; color: string; bg: string } | null {
  const t = Date.parse(String(iso || ""));
  if (!Number.isFinite(t)) return null;
  const min = Math.max(0, Math.floor((Date.now() - t) / 60000));
  const text = min < 60 ? `${min} mnt` : `${Math.floor(min / 60)} j ${min % 60} mnt`;
  if (min < warnMin) return { text, color: "#166534", bg: "#dcfce7" };
  if (min < lateMin) return { text, color: "#92400e", bg: "#fef3c7" };
  return { text, color: "#991b1b", bg: "#fee2e2" };
}

/** Foto yang dipilih admin: sudah dikecilkan (maks 1600px, JPEG) supaya cepat terkirim dan jauh di bawah batas server. */
interface Photo {
  data: string;
  mime: string;
  preview: string;
}
const PHOTO_MAX_SIDE = 1600;

function shrinkPhoto(file: File): Promise<Photo> {
  return new Promise((resolve, reject) => {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
      reject(new Error("Format foto harus JPG, PNG, atau WebP."));
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, PHOTO_MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("Browser tidak bisa memproses foto."));
        return;
      }
      ctx.fillStyle = "#fff"; // PNG transparan tidak boleh jadi hitam saat menjadi JPEG
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
      resolve({ data: dataUrl.split(",")[1] || "", mime: "image/jpeg", preview: dataUrl });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Foto tidak bisa dibuka."));
    };
    img.src = url;
  });
}

const initials = (c: Conversation) => (c.name || c.sender).trim().charAt(0).toUpperCase() || "#";

export default function WaInboxPanelView() {
  const [items, setItems] = useState<Conversation[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"semua" | "belum" | "admin">("semua");
  const [selected, setSelected] = useState<string>("");
  // Tautan dari Performa Admin ("Buka chat"): /panel-admin/inbox-wa?chat=<nomor> langsung membuka chat itu.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("chat") || "";
    if (/^\d{6,20}$/.test(q)) setSelected(q);
  }, []);
  // Di HP hanya satu panel per layar (daftar ATAU chat), dengan tombol kembali.
  const [isMobile, setIsMobile] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 768px)");
    const sync = () => setIsMobile(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  const [thread, setThread] = useState<Message[]>([]);
  const [threadLoading, setThreadLoading] = useState(false);
  const [threadError, setThreadError] = useState("");
  const [, tick] = useState(0);
  const endRef = useRef<HTMLDivElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [draft, setDraft] = useState("");
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [sending, setSending] = useState(false);
  const [handoverBusy, setHandoverBusy] = useState(false);
  const [repliedBusy, setRepliedBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  /** Saat permintaan daftar terakhir DIMULAI: batas aman untuk "tandai semua" (pesan sesudahnya tidak ikut tertutup). */
  const [loadedAt, setLoadedAt] = useState(0);
  const [bulkTarget, setBulkTarget] = useState<{ senders: string[]; chats: number; messages: number; before: string } | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [picBusy, setPicBusy] = useState(false);
  const [picError, setPicError] = useState("");
  /** Siapa saya (untuk tab "Milik saya" dan kunci balasan chat PIC lain). */
  const [me, setMe] = useState<{ userId: string; role: string; name: string } | null>(null);
  // Template chat: daftar dimuat saat tombol Template pertama kali dibuka; pengelola hanya untuk Owner/Leader.
  const draftRef = useRef<HTMLTextAreaElement | null>(null);
  const [tplOpen, setTplOpen] = useState(false);
  const [tplItems, setTplItems] = useState<WaTemplate[] | null>(null);
  const [tplCanManage, setTplCanManage] = useState(false);
  const [tplError, setTplError] = useState("");
  const [tplSearch, setTplSearch] = useState("");
  const [tplManage, setTplManage] = useState(false);

  const refreshTemplates = useCallback(async () => {
    try {
      const res = await loadTemplates();
      setTplItems(res.items);
      setTplCanManage(res.canManage);
      setTplError("");
    } catch (e) {
      setTplError(e instanceof Error ? e.message : "Gagal memuat template.");
    }
  }, []);
  /** Batas warna waktu tunggu (menit) dari pengaturan SLA; bawaan 5/10 bila gagal dimuat. */
  const [sla, setSla] = useState({ warn: 5, late: 10 });
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const { data: session } = await supabase.auth.getSession();
        const token = session.session?.access_token;
        if (!token) return;
        const res = await fetch("/api/ops/performa/config", { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
        const json = await res.json().catch(() => null);
        if (alive && res.ok && Number.isFinite(json?.warningMin) && Number.isFinite(json?.lateMin)) setSla({ warn: json.warningMin, late: json.lateMin });
      } catch {
        /* tetap 5/10 */
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  /** Tab daftar: milik saya / antrean (menunggu admin, belum ada PIC) / semua. Bawaan "semua" selama pembatasan server belum aktif. */
  const [tab, setTab] = useState<"mine" | "queue" | "all">("all");

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const { data: session } = await supabase.auth.getSession();
        const token = session.session?.access_token;
        if (!token) return;
        const res = await fetch("/api/ops/me", { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
        const json = await res.json().catch(() => null);
        if (alive && res.ok && json?.userId) setMe({ userId: String(json.userId), role: String(json.role || ""), name: String(json.name || "") });
      } catch {
        /* tanpa identitas, tab "Milik saya" kosong dan tidak ada chat yang terkunci */
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const loadList = useCallback(async () => {
    try {
      const startedAt = Date.now();
      const res = await call<{ items: Conversation[]; stats: Stats }>({ action: "conversations" });
      setLoadedAt(startedAt);
      setItems(res.items || []);
      setStats(res.stats || null);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal memuat inbox.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadList();
    // Hanya menembak API saat tab terlihat; tab dibuka lagi = langsung segar. Daftar cukup tiap 30 detik.
    const stopPoll = startVisiblePolling(() => void loadList(), 30_000);
    const clockId = setInterval(() => tick((n) => n + 1), 30_000); // segarkan lama menunggu (lokal, tanpa API)
    return () => {
      stopPoll();
      clearInterval(clockId);
    };
  }, [loadList]);

  useEffect(() => {
    if (!selected) return;
    let alive = true;
    const run = async (first: boolean) => {
      if (first) setThreadLoading(true);
      try {
        const res = await call<{ items: Message[] }>({ action: "messages", sender: selected, limit: 100 });
        if (!alive) return;
        setThread(res.items || []);
        setThreadError("");
      } catch (e) {
        if (alive) setThreadError(e instanceof Error ? e.message : "Gagal memuat riwayat.");
      } finally {
        if (alive && first) setThreadLoading(false);
      }
    };
    void run(true);
    const stopPoll = startVisiblePolling(() => void run(false), 20_000);
    return () => {
      alive = false;
      stopPoll();
    };
  }, [selected]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [thread, selected]);

  // Antrean admin bergantung pada JAM (di luar jam admin yang bertanggung jawab adalah bot): hitung ulang tiap menit.
  const nowMin = Math.floor(Date.now() / 60_000);
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((c) => {
      if (tab === "mine" && !(me && c.owner?.userId === me.userId)) return false;
      if (tab === "queue" && !isAdminQueue(c, nowMin * 60_000)) return false;
      if (filter === "belum" && c.pending === 0) return false;
      if (filter === "admin" && !c.handover) return false;
      if (!q) return true;
      return c.name.toLowerCase().includes(q) || c.sender.includes(q.replace(/\D/g, "") || "\u0000") || c.lastMessage.toLowerCase().includes(q);
    });
  }, [items, search, filter, tab, me, nowMin]);

  const current = items.find((c) => c.sender === selected) || null;

  // Chat yang PIC-nya orang lain terkunci untuk SEMUA peran (dijaga juga di server). Owner dan Leader membukanya lewat
  // "Ambil alih dari [nama]" (PIC pindah dan tercatat); admin biasa tidak punya jalan itu.
  const canManageAll = me?.role === "owner" || me?.role === "leader";
  const isLocked = (c: Conversation) => Boolean(me && c.owner && c.owner.userId !== me.userId);
  const currentLocked = current ? isLocked(current) : false;
  const tabCounts = {
    mine: me ? items.filter((c) => c.owner?.userId === me.userId).length : 0,
    queue: items.filter((c) => isAdminQueue(c, nowMin * 60_000)).length,
    all: items.length,
  };

  // Jam pesan pelanggan terakhir di chat yang dibuka: dasar centang biru (sudah dibaca).
  const lastCustomerMs = useMemo(
    () => thread.reduce((max, m) => (m.message || m.media_url ? Math.max(max, Date.parse(m.created_at) || 0) : max), 0),
    [thread],
  );

  // Pindah chat: kotak balasan dan pesan galat milik chat sebelumnya tidak ikut terbawa.
  useEffect(() => {
    setDraft("");
    setPhoto(null);
    setActionError("");
    setPicError("");
  }, [selected]);

  async function refreshThread(sender: string) {
    const res = await call<{ items: Message[] }>({ action: "messages", sender, limit: 100 });
    setThread(res.items || []);
  }

  async function onSend() {
    const text = draft.trim();
    if ((!text && !photo) || !selected || sending) return;
    setSending(true);
    setActionError("");
    try {
      await call({ action: "reply", sender: selected, message: text, ...(photo ? { media: { data: photo.data, mime: photo.mime } } : {}) });
      setDraft("");
      setPhoto(null);
      await Promise.all([refreshThread(selected), loadList()]);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Gagal mengirim.");
    } finally {
      setSending(false);
    }
  }

  async function onPickPhoto(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      setPhoto(await shrinkPhoto(file));
      setActionError("");
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Foto tidak bisa dipakai.");
    }
  }

  async function onToggleHandover() {
    if (!current || handoverBusy) return;
    setHandoverBusy(true);
    setActionError("");
    try {
      await call({ action: current.handover ? "release" : "takeover", sender: current.sender });
      await loadList();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Gagal mengubah status percakapan.");
    } finally {
      setHandoverBusy(false);
    }
  }

  async function onMarkReplied() {
    if (!current || repliedBusy) return;
    setRepliedBusy(true);
    setActionError("");
    try {
      await call({ action: "mark-replied", sender: current.sender });
      await loadList();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Gagal menandai chat.");
    } finally {
      setRepliedBusy(false);
    }
  }

  function toggleTemplates() {
    const next = !tplOpen;
    setTplOpen(next);
    if (next) {
      setTplSearch("");
      if (tplItems === null) void refreshTemplates();
    }
  }

  // Isi template masuk ke kolom balasan (BELUM terkirim): {nama} = nama pelanggan, {admin} = nama admin ini.
  function insertTemplate(t: WaTemplate) {
    const text = fillTemplate(t.content, { nama: customerNameFor(current?.name), admin: me?.name || "" });
    setDraft((prev) => (prev.trim() ? `${prev}${prev.endsWith("\n") ? "" : "\n\n"}${text}` : text));
    setTplOpen(false);
    setTimeout(() => draftRef.current?.focus(), 0);
  }

  const tplGroups = useMemo(() => {
    const q = tplSearch.trim().toLowerCase();
    const list = (tplItems || []).filter((t) => !q || t.title.toLowerCase().includes(q) || t.content.toLowerCase().includes(q) || t.category.toLowerCase().includes(q));
    const groups = new Map<string, WaTemplate[]>();
    for (const t of list) groups.set(t.category, [...(groups.get(t.category) || []), t]);
    return [...groups.entries()];
  }, [tplItems, tplSearch]);

  // "Tandai semua dibalas": hanya chat yang TAMPIL di layar (mengikuti filter/pencarian) dan berstatus Belum dibalas.
  // Admin biasa tidak bisa menutup chat milik admin lain; Owner/Leader boleh (hanya merapikan daftar).
  const waitingVisible = visible.filter((c) => c.pending > 0 && (!isLocked(c) || canManageAll));

  function openBulk() {
    if (waitingVisible.length === 0 || !loadedAt) return;
    setBulkTarget({
      senders: waitingVisible.map((c) => c.sender),
      chats: waitingVisible.length,
      messages: waitingVisible.reduce((sum, c) => sum + c.pending, 0),
      before: new Date(loadedAt).toISOString(),
    });
  }

  // "Ambil alih dari [nama]" (Owner/Leader): PIC chat pindah ke saya dan tercatat di server.
  async function onTakePic() {
    if (!current || picBusy) return;
    setPicBusy(true);
    setPicError("");
    try {
      await call({ action: "take-pic", sender: current.sender });
      await loadList();
    } catch (e) {
      setPicError(e instanceof Error ? e.message : "Gagal mengambil alih.");
    } finally {
      setPicBusy(false);
    }
  }

  async function onConfirmBulk() {
    const target = bulkTarget;
    if (!target || bulkBusy) return;
    setBulkBusy(true);
    try {
      await call({ action: "mark-replied-all", senders: target.senders, before: target.before });
      setBulkTarget(null);
      await loadList();
    } catch (e) {
      setBulkTarget(null);
      setError(e instanceof Error ? e.message : "Gagal menandai chat.");
    } finally {
      setBulkBusy(false);
    }
  }

  const chip = (key: typeof filter, label: string, count?: number) => (
    <button
      key={key}
      type="button"
      onClick={() => setFilter(key)}
      style={{
        border: `1px solid ${filter === key ? INK : LINE}`,
        background: filter === key ? INK : "#fff",
        color: filter === key ? "#fff" : INK,
        borderRadius: 999,
        padding: "5px 12px",
        fontSize: 12,
        fontWeight: 700,
        cursor: "pointer",
      }}
    >
      {label}
      {typeof count === "number" ? ` ${count}` : ""}
    </button>
  );

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 20, fontWeight: 800, color: INK }}>Inbox WA</h1>
          <p style={{ margin: "2px 0 0", fontSize: 12.5, color: SUB }}>
            Sama dengan inbox Academy. Membalas otomatis mengambil alih chat dari bot.
          </p>
        </div>
        {stats ? (
          <div style={{ display: "flex", gap: 8, fontSize: 12, fontWeight: 700 }}>
            <span style={{ background: "#fef3c7", color: "#92400e", borderRadius: 999, padding: "4px 10px" }}>
              Belum dibalas {stats.pending + stats.processing}
            </span>
            <span style={{ background: "#e0f2fe", color: "#075985", borderRadius: 999, padding: "4px 10px" }}>
              Percakapan {items.length}
            </span>
          </div>
        ) : null}
      </div>

      {error ? (
        <div style={{ background: "#fee2e2", color: "#991b1b", borderRadius: 12, padding: "10px 14px", fontSize: 13, fontWeight: 600 }}>
          {error}
        </div>
      ) : null}

      <WaTemplatesManager open={tplManage} onClose={() => setTplManage(false)} onChanged={() => void refreshTemplates()} />

      <ConfirmDialog
        open={bulkTarget !== null}
        title={`Tandai ${bulkTarget?.chats ?? 0} chat sudah dibalas?`}
        message={`${bulkTarget?.messages ?? 0} pesan di chat yang sedang tampil akan ditandai sudah dibalas lewat HP. Tidak ada pesan yang dikirim ke pelanggan dan bot tidak diubah. Hanya pesan yang masuk sebelum daftar ini dimuat yang ditutup; pesan baru tetap menunggu.`}
        confirmLabel="Ya, tandai semua"
        busy={bulkBusy}
        onCancel={() => setBulkTarget(null)}
        onConfirm={() => void onConfirmBulk()}
      />

      <div
        style={{
          display: "grid",
          gridTemplateColumns: isMobile ? "minmax(0, 1fr)" : "minmax(280px, 360px) minmax(0, 1fr)",
          gap: 0,
          border: `1px solid ${LINE}`,
          borderRadius: 16,
          overflow: "hidden",
          background: "#fff",
          height: isMobile ? "calc(100dvh - 150px)" : "min(74vh, 720px)",
        }}
      >
        {/* daftar chat */}
        <div style={{ display: isMobile && current ? "none" : "flex", flexDirection: "column", minHeight: 0, borderRight: `1px solid ${LINE}` }}>
          <div style={{ padding: 12, display: "grid", gap: 8, borderBottom: `1px solid ${LINE}` }}>
            <div role="tablist" style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", background: "#f1f5f9", borderRadius: 12, padding: 3, gap: 2 }}>
              {(
                [
                  { key: "mine", label: "Milik saya" },
                  { key: "queue", label: "Antrean" },
                  { key: "all", label: "Semua" },
                ] as const
              ).map((t) => (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.key}
                  onClick={() => setTab(t.key)}
                  style={{
                    border: 0,
                    borderRadius: 9,
                    padding: "7px 4px",
                    fontSize: 12.5,
                    fontWeight: 800,
                    cursor: "pointer",
                    background: tab === t.key ? "#fff" : "transparent",
                    color: tab === t.key ? INK : SUB,
                    boxShadow: tab === t.key ? "0 1px 3px rgba(15,23,42,0.12)" : "none",
                  }}
                >
                  {t.label} {tabCounts[t.key]}
                </button>
              ))}
            </div>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nama / nomor / isi pesan…"
              aria-label="Cari percakapan"
              style={{ border: `1px solid ${LINE}`, borderRadius: 10, padding: "8px 12px", fontSize: 13, outline: "none", background: SOFT }}
            />
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {chip("semua", "Semua")}
              {chip("belum", "Belum dibalas", items.filter((c) => c.pending > 0).length)}
              {chip("admin", "Diambil alih", items.filter((c) => c.handover).length)}
            </div>
            {waitingVisible.length > 0 ? (
              <button
                type="button"
                onClick={openBulk}
                title="Tutup status Belum dibalas untuk semua chat yang tampil di daftar ini (tidak mengirim apa pun ke pelanggan)"
                style={{ border: "1px solid #bbf7d0", background: "#f0fdf4", color: "#166534", borderRadius: 10, padding: "7px 12px", fontSize: 12.5, fontWeight: 800, cursor: "pointer", textAlign: "left" }}
              >
                Tandai semua dibalas ({waitingVisible.length} chat)
              </button>
            ) : null}
          </div>
          <div style={{ overflowY: "auto", flex: 1 }}>
            {loading ? (
              <p style={{ padding: 20, color: SUB, fontSize: 13 }}>Memuat…</p>
            ) : visible.length === 0 ? (
              <p style={{ padding: 20, color: SUB, fontSize: 13 }}>Tidak ada percakapan.</p>
            ) : (
              visible.map((c) => {
                const wait = c.pending > 0 ? waitInfo(c.oldestPendingAt, sla.warn, sla.late) : null;
                const active = c.sender === selected;
                return (
                  <button
                    key={c.sender}
                    type="button"
                    onClick={() => setSelected(c.sender)}
                    style={{
                      display: "grid",
                      gridTemplateColumns: "40px minmax(0, 1fr) auto",
                      gap: 10,
                      alignItems: "center",
                      width: "100%",
                      textAlign: "left",
                      padding: "10px 12px",
                      border: 0,
                      borderBottom: `1px solid ${LINE}`,
                      background: active ? "#eef2ff" : "#fff",
                      cursor: "pointer",
                    }}
                  >
                    <span
                      style={{
                        width: 40,
                        height: 40,
                        borderRadius: "50%",
                        display: "grid",
                        placeItems: "center",
                        background: c.handover ? "#fde68a" : "#e0e7ff",
                        color: INK,
                        fontWeight: 800,
                      }}
                    >
                      {initials(c)}
                    </span>
                    <span style={{ minWidth: 0 }}>
                      <b style={{ display: "block", fontSize: 13.5, color: INK, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {c.name || `+${c.sender}`}
                      </b>
                      <span style={{ display: "block", fontSize: 12, color: SUB, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {c.lastFrom === "kita" ? <Ticks read={false} /> : null}
                        {c.lastMessage || "—"}
                      </span>
                      {(() => {
                        const pic = picLabel(c);
                        return pic ? (
                          <span style={{ display: "block", marginTop: 2, fontSize: 11, fontWeight: 700, color: pic.color }}>{pic.text}</span>
                        ) : null;
                      })()}
                    </span>
                    <span style={{ display: "grid", justifyItems: "end", gap: 4 }}>
                      <span style={{ fontSize: 11, color: SUB }}>{timeLabel(c.lastAt)}</span>
                      {c.pending > 0 ? (
                        <span style={{ display: "flex", gap: 4, alignItems: "center" }}>
                          {wait ? (
                            <span style={{ fontSize: 10.5, fontWeight: 700, borderRadius: 999, padding: "1px 7px", color: wait.color, background: wait.bg }}>
                              {wait.text}
                            </span>
                          ) : null}
                          <span style={{ background: "#16a34a", color: "#fff", borderRadius: 999, minWidth: 18, textAlign: "center", fontSize: 11, fontWeight: 800, padding: "1px 6px" }}>
                            {c.pending}
                          </span>
                        </span>
                      ) : (
                        <span style={{ fontSize: 10.5, fontWeight: 700, color: c.handover ? "#92400e" : SUB }}>
                          {c.handover ? "Admin" : "Bot"}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* riwayat */}
        <div style={{ display: isMobile && !current ? "none" : "flex", flexDirection: "column", minHeight: 0, background: "#efeae2" }}>
          {!current ? (
            <div style={{ margin: "auto", textAlign: "center", color: SUB, fontSize: 13 }}>Pilih percakapan di sebelah kiri.</div>
          ) : (
            <>
              <div style={{ background: "#fff", borderBottom: `1px solid ${LINE}`, padding: isMobile ? "8px 12px" : "10px 16px", display: "flex", alignItems: "center", gap: isMobile ? 8 : 10, flexWrap: isMobile ? "wrap" : "nowrap" }}>
                {isMobile ? (
                  <button
                    type="button"
                    onClick={() => setSelected("")}
                    aria-label="Kembali ke daftar chat"
                    style={{ border: `1px solid ${LINE}`, background: "#fff", color: INK, borderRadius: 10, height: 40, padding: "0 12px", fontSize: 13, fontWeight: 800, cursor: "pointer" }}
                  >
                    ← Kembali
                  </button>
                ) : null}
                <div style={{ minWidth: 0, flex: isMobile ? "1 1 120px" : undefined }}>
                  <b style={{ display: "block", fontSize: 14, color: INK }}>{current.name || `+${current.sender}`}</b>
                  <span style={{ fontSize: isMobile ? 11 : 12, color: SUB }}>
                    +{current.sender} · {current.handover ? "ditangani admin" : "ditangani bot"}
                    {(() => {
                      const pic = picLabel(current);
                      return pic ? (
                        <>
                          {" "}
                          · <b style={{ color: pic.color }}>{pic.text}</b>
                        </>
                      ) : null;
                    })()}
                  </span>
                </div>
                {currentLocked ? (
                  <span
                    title="Chat ini milik admin lain. Anda hanya bisa melihatnya."
                    style={{ marginLeft: "auto", background: "#f1f5f9", color: SUB, borderRadius: 999, padding: "6px 14px", fontSize: 12.5, fontWeight: 700 }}
                  >
                    Hanya lihat
                  </span>
                ) : null}
                {/* Tampil juga saat PIC chat orang lain: izinnya ikut PIC lead dan diputuskan server. */}
                {current.pending > 0 ? (
                  <button
                    type="button"
                    onClick={onMarkReplied}
                    disabled={repliedBusy}
                    title="Chat ini sudah Anda balas lewat HP. Menutup status Belum dibalas tanpa mengirim apa pun ke pelanggan."
                    style={{
                      marginLeft: currentLocked ? 0 : "auto",
                      border: "1px solid #bbf7d0",
                      background: "#f0fdf4",
                      color: "#166534",
                      borderRadius: 999,
                      padding: "6px 14px",
                      fontSize: 12.5,
                      fontWeight: 700,
                      cursor: repliedBusy ? "wait" : "pointer",
                    }}
                  >
                    {repliedBusy ? "Menutup…" : "Sudah dibalas di HP"}
                  </button>
                ) : null}
                {!currentLocked ? (
                <button
                  type="button"
                  onClick={onToggleHandover}
                  disabled={handoverBusy}
                  title={current.handover ? "Kembalikan chat ini ke bot" : "Ambil alih chat ini dari bot"}
                  style={{
                    marginLeft: current.pending > 0 ? 0 : "auto",
                    ...(isMobile ? { flex: "1 1 100%" } : {}),
                    border: `1px solid ${LINE}`,
                    background: current.handover ? "#fef3c7" : "#fff",
                    color: INK,
                    borderRadius: 999,
                    padding: "6px 14px",
                    fontSize: 12.5,
                    fontWeight: 700,
                    cursor: handoverBusy ? "wait" : "pointer",
                  }}
                >
                  {handoverBusy ? "Memproses…" : current.handover ? "Kembalikan ke bot" : "Ambil alih dari bot"}
                </button>
                ) : null}
              </div>
              <div style={{ flex: 1, overflowY: "auto", padding: "14px 16px", display: "grid", gap: 6, alignContent: "start" }}>
                {threadLoading ? <p style={{ color: SUB, fontSize: 13 }}>Memuat riwayat…</p> : null}
                {threadError ? <p style={{ color: "#991b1b", fontSize: 13 }}>{threadError}</p> : null}
                {thread.map((m) => (
                  <div key={m.id} style={{ display: "grid", gap: 6 }}>
                    {m.message || m.media_url ? (
                      <Bubble side="left" time={m.created_at}>
                        {m.media_url ? <Media url={m.media_url} name={m.filename} /> : null}
                        {/* "[lampiran]" hanya penanda dari sistem; kalau fotonya tampil, teks itu tidak perlu. */}
                        {m.message && !(m.media_url && /^\[lampiran\]$/i.test(m.message.trim())) ? <span>{m.message}</span> : null}
                      </Bubble>
                    ) : null}
                    {m.reply_text || m.reply_media_url ? (
                      <Bubble
                        side="right"
                        time={m.replied_at || m.created_at}
                        read={Boolean(m.replied_at) && lastCustomerMs > (Date.parse(String(m.replied_at)) || Number.POSITIVE_INFINITY)}
                        who={m.admin_email ? m.admin_email.split("@")[0] : m.status === "admin" ? "admin" : "Bot"}
                      >
                        {m.reply_media_url ? <Media url={m.reply_media_url} name="Lampiran balasan" /> : null}
                        {m.reply_text ? <span>{m.reply_text}</span> : null}
                      </Bubble>
                    ) : null}
                  </div>
                ))}
                <div ref={endRef} />
              </div>
              {currentLocked ? (
                <div style={{ background: "#fff", borderTop: `1px solid ${LINE}`, padding: "14px 16px", fontSize: 13.5, color: SUB, display: "grid", gap: 10 }}>
                  <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                    <span aria-hidden="true" style={{ fontSize: 18 }}>
                      🔒
                    </span>
                    <span style={{ flex: 1, minWidth: 200 }}>
                      Chat ini PIC-nya <b style={{ color: INK }}>{current?.owner?.name}</b>.{" "}
                      {canManageAll
                        ? "Ambil alih dulu supaya Anda bisa membalas; perpindahan PIC tercatat."
                        : `Hanya ${current?.owner?.name} (atau Owner dan Leader) yang bisa membalasnya.`}
                    </span>
                    {canManageAll ? (
                      <button
                        type="button"
                        onClick={() => void onTakePic()}
                        disabled={picBusy}
                        style={{ border: 0, background: INK, color: "#fff", borderRadius: 12, padding: "10px 16px", fontSize: 13.5, fontWeight: 800, cursor: picBusy ? "wait" : "pointer" }}
                      >
                        {picBusy ? "Memproses…" : `Ambil alih dari ${current?.owner?.name}`}
                      </button>
                    ) : null}
                  </div>
                  {picError || actionError ? <div style={{ background: "#fee2e2", color: "#991b1b", borderRadius: 8, padding: "6px 10px", fontSize: 12.5, fontWeight: 600 }}>{picError || actionError}</div> : null}
                </div>
              ) : (
              <div style={{ position: "relative", background: "#fff", borderTop: `1px solid ${LINE}`, padding: "10px 12px", display: "grid", gap: 8 }}>
                {tplOpen ? (
                  <div
                    role="dialog"
                    aria-label="Pilih template"
                    style={{ position: "absolute", left: 12, right: 12, bottom: "calc(100% + 6px)", zIndex: 30, background: "#fff", border: `1px solid ${LINE}`, borderRadius: 14, boxShadow: "0 12px 32px rgba(15,23,42,0.18)", maxHeight: isMobile ? "60dvh" : 340, display: "flex", flexDirection: "column", overflow: "hidden" }}
                  >
                    <div style={{ display: "flex", gap: 8, padding: 10, borderBottom: `1px solid ${LINE}`, alignItems: "center" }}>
                      <input
                        autoFocus
                        value={tplSearch}
                        onChange={(e) => setTplSearch(e.target.value)}
                        placeholder="Cari template…"
                        aria-label="Cari template"
                        style={{ flex: 1, border: `1px solid ${LINE}`, borderRadius: 10, padding: "7px 12px", fontSize: 13, outline: "none", background: SOFT }}
                      />
                      {tplCanManage ? (
                        <button type="button" onClick={() => setTplManage(true)} style={{ border: `1px solid ${LINE}`, background: "#fff", color: INK, borderRadius: 999, padding: "6px 12px", fontSize: 12.5, fontWeight: 700, cursor: "pointer" }}>
                          Kelola
                        </button>
                      ) : null}
                      <button type="button" onClick={() => setTplOpen(false)} aria-label="Tutup daftar template" style={{ border: 0, background: "transparent", color: SUB, fontSize: 18, cursor: "pointer" }}>
                        ×
                      </button>
                    </div>
                    <div style={{ overflowY: "auto", padding: 6 }}>
                      {tplError ? <p style={{ margin: 8, color: "#991b1b", fontSize: 13 }}>{tplError}</p> : null}
                      {tplItems === null && !tplError ? <p style={{ margin: 8, color: SUB, fontSize: 13 }}>Memuat…</p> : null}
                      {tplItems !== null && tplGroups.length === 0 ? (
                        <p style={{ margin: 8, color: SUB, fontSize: 13 }}>{tplItems.length === 0 ? "Belum ada template." : "Tidak ada template yang cocok."}</p>
                      ) : null}
                      {tplGroups.map(([category, list]) => (
                        <div key={category} style={{ marginBottom: 4 }}>
                          <div style={{ padding: "6px 8px", fontSize: 11.5, fontWeight: 800, color: SUB, textTransform: "uppercase", letterSpacing: 0.3 }}>{category}</div>
                          {list.map((t) => (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() => insertTemplate(t)}
                              style={{ display: "grid", gap: 2, width: "100%", textAlign: "left", border: 0, background: "transparent", borderRadius: 10, padding: "8px 10px", cursor: "pointer" }}
                            >
                              <b style={{ fontSize: 13.5, color: INK }}>{t.title}</b>
                              <span style={{ fontSize: 12, color: SUB, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{t.content.replace(/\s+/g, " ")}</span>
                            </button>
                          ))}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
                {actionError ? (
                  <div style={{ background: "#fee2e2", color: "#991b1b", borderRadius: 8, padding: "6px 10px", fontSize: 12.5, fontWeight: 600 }}>
                    {actionError}
                  </div>
                ) : null}
                {photo ? (
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={photo.preview} alt="Pratinjau foto" style={{ height: 64, borderRadius: 8, border: `1px solid ${LINE}` }} />
                    <button
                      type="button"
                      onClick={() => setPhoto(null)}
                      style={{ border: 0, background: "transparent", color: "#991b1b", fontSize: 12.5, fontWeight: 700, cursor: "pointer" }}
                    >
                      Hapus foto
                    </button>
                  </div>
                ) : null}
                <div style={{ display: "flex", alignItems: "flex-end", gap: 8, flexWrap: isMobile ? "wrap" : "nowrap" }}>
                  <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" onChange={onPickPhoto} style={{ display: "none" }} />
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    disabled={sending}
                    title="Lampirkan foto"
                    aria-label="Lampirkan foto"
                    style={{ border: `1px solid ${LINE}`, background: "#fff", borderRadius: 10, width: 40, height: 40, fontSize: 18, cursor: "pointer" }}
                  >
                    📎
                  </button>
                  <button
                    type="button"
                    onClick={toggleTemplates}
                    disabled={sending}
                    title="Pilih template balasan"
                    aria-label="Pilih template balasan"
                    aria-expanded={tplOpen}
                    style={{ border: `1px solid ${tplOpen ? INK : LINE}`, background: tplOpen ? INK : "#fff", color: tplOpen ? "#fff" : INK, borderRadius: 10, height: 40, padding: "0 12px", fontSize: 13, fontWeight: 800, cursor: "pointer" }}
                  >
                    Template
                  </button>
                  <textarea
                    ref={draftRef}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      // Enter = kirim, Shift+Enter = baris baru. Saat memilih huruf lewat IME, Enter tidak mengirim.
                      if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        void onSend();
                      }
                    }}
                    rows={2}
                    placeholder={isMobile ? "Ketik balasan…" : "Ketik balasan… (Enter kirim, Shift+Enter baris baru)"}
                    disabled={sending}
                    style={{ flex: isMobile ? "1 1 100%" : 1, minWidth: 0, order: isMobile ? -1 : 0, border: `1px solid ${LINE}`, borderRadius: 10, padding: "8px 12px", fontSize: 13.5, resize: "none", outline: "none", fontFamily: "inherit" }}
                  />
                  <button
                    type="button"
                    onClick={() => void onSend()}
                    disabled={sending || (!draft.trim() && !photo)}
                    style={{
                      border: 0,
                      background: sending || (!draft.trim() && !photo) ? "#cbd5e1" : "#16a34a",
                      color: "#fff",
                      borderRadius: 10,
                      height: 40,
                      flex: isMobile ? 1 : undefined,
                      padding: "0 18px",
                      fontSize: 13.5,
                      fontWeight: 800,
                      cursor: sending ? "wait" : "pointer",
                    }}
                  >
                    {sending ? "Mengirim…" : "Kirim"}
                  </button>
                </div>
              </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Centang dua ala WhatsApp Web. Abu-abu = terkirim. Biru = sudah dibaca: WhatsApp tidak memberi data "dibaca", jadi biru
 * dipakai hanya kalau pelanggan sudah membalas SETELAH pesan kita (pasti sudah dibaca). Aturan sama dengan inbox Academy.
 */
function Ticks({ read }: { read: boolean }) {
  return (
    <span title={read ? "Dibaca" : "Terkirim"} style={{ display: "inline-block", lineHeight: 0, verticalAlign: "middle", marginRight: 4, color: read ? "#53bdeb" : "#8696a0" }}>
      <svg viewBox="0 0 16 11" width="16" height="11" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M1.5 5.9 4.4 8.8 10.3 1.4" />
        <path d="M5.6 5.9 8.5 8.8 14.4 1.4" />
      </svg>
    </span>
  );
}

const isVideoUrl =(url: string) => /\.(mp4|mov|webm|m4v)(\?|#|$)/i.test(String(url || ""));

/**
 * Lampiran di dalam gelembung: foto tampil langsung (klik = buka ukuran penuh), video bisa diputar. Kalau filenya
 * bukan gambar atau gagal dimuat (PDF, tautan kedaluwarsa), jatuh ke tautan bernama file.
 */
function Media({ url, name }: { url: string; name?: string | null }) {
  const [failed, setFailed] = useState(false);
  if (isVideoUrl(url)) {
    return <video src={url} controls preload="metadata" style={{ maxWidth: 260, borderRadius: 8, display: "block" }} />;
  }
  if (failed) {
    return (
      <a href={url} target="_blank" rel="noreferrer" style={{ color: "#0369a1", fontSize: 12.5, fontWeight: 600 }}>
        📎 {name || "Lampiran"}
      </a>
    );
  }
  return (
    <a href={url} target="_blank" rel="noreferrer" style={{ display: "block" }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={url}
        alt={name || "Lampiran"}
        loading="lazy"
        onError={() => setFailed(true)}
        style={{ maxWidth: 260, maxHeight: 320, borderRadius: 8, display: "block", objectFit: "cover" }}
      />
    </a>
  );
}

function Bubble({
  side,
  time,
  who,
  read,
  children,
}: {
  side: "left" | "right";
  time: string;
  who?: string;
  /** Hanya untuk gelembung kita: true = centang biru (dibaca), false = abu-abu (terkirim), kosong = tanpa centang. */
  read?: boolean;
  children: React.ReactNode;
}) {
  const right = side === "right";
  return (
    <div style={{ display: "flex", justifyContent: right ? "flex-end" : "flex-start" }}>
      <div
        style={{
          maxWidth: "76%",
          background: right ? "#d9fdd3" : "#fff",
          borderRadius: 10,
          padding: "7px 10px 5px",
          boxShadow: "0 1px 1px rgba(0,0,0,0.08)",
          fontSize: 13.5,
          color: INK,
          whiteSpace: "pre-wrap",
          wordBreak: "break-word",
          display: "grid",
          gap: 2,
        }}
      >
        {who ? <b style={{ fontSize: 11, color: "#0f766e" }}>{who}</b> : null}
        {children}
        <span style={{ fontSize: 10.5, color: SUB, justifySelf: "end", display: "inline-flex", alignItems: "center" }}>
          {typeof read === "boolean" ? <Ticks read={read} /> : null}
          {clock(time)}
        </span>
      </div>
    </div>
  );
}
