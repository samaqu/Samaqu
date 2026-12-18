"use client";

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, CheckCircle, Loader2, Package, Plus, Send, X } from "lucide-react";
import { useToast } from "@/components/ops/ui/use-toast";

/**
 * Menunggu Restock: customer yang minta dikabari saat barang ready lagi.
 * Bot mencatat sendiri; admin menambah lewat form (nama opsional). Notif dikirim cron saat stok masuk,
 * atau manual lewat tombol "Kabari".
 */

type Row = {
  id: string;
  created_at: string;
  nomor: string;
  nama: string | null;
  product_id: string;
  produk: string;
  warna: string | null;
  size: string;
  sumber: "bot" | "admin";
  status: "menunggu" | "dikabari" | "batal" | "kedaluwarsa";
  notified_at: string | null;
  stok: number | null;
  /** Label dari API: "Thobe Superblack (Karim)". */
  barang?: string;
  /** Produknya tidak ditemukan di master, jadi series tidak bisa ditampilkan (tidak ditebak). */
  series_belum_tercatat?: boolean;
};
type Variant = { product_id: string; product_name: string; series_name?: string; category?: string | null; jenis_kain_name?: string | null; color: string; service?: boolean; stock_efektif?: Record<string, number> };
type Group = { key: string; name: string; kain: string; category: string; rows: Variant[]; twin?: Group; isTwin?: boolean };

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

const STATUS: Record<Row["status"], { label: string; bg: string; fg: string }> = {
  menunggu: { label: "Menunggu", bg: "#fef3c7", fg: "#92400e" },
  dikabari: { label: "Sudah dikabari", bg: "#dcfce7", fg: "#166534" },
  batal: { label: "Dibatalkan", bg: "#f1f5f9", fg: "#475569" },
  kedaluwarsa: { label: "Kedaluwarsa", bg: "#f1f5f9", fg: "#475569" },
};
type Filter = "menunggu" | "siap" | "dikabari" | "semua";
const SIZES = ["XS", "S", "M", "L", "XL", "XXL"];
const dateText = (iso: string) => new Date(iso).toLocaleDateString("id-ID", { day: "numeric", month: "short", timeZone: "Asia/Jakarta" });

export default function RestockPanelView() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [filter, setFilter] = useState<Filter>("menunggu");
  const [busy, setBusy] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ["restock-waitlist"],
    queryFn: async () => (await opsFetch("/api/ops/restock")) as { rows: Row[] },
    refetchInterval: 120_000,
  });
  const rows = data?.rows ?? [];

  const kpi = useMemo(() => {
    const menunggu = rows.filter((r) => r.status === "menunggu");
    const weekAgo = Date.now() - 7 * 86400000;
    return {
      menunggu: menunggu.length,
      siap: menunggu.filter((r) => (r.stok ?? 0) > 0).length,
      dikabari: rows.filter((r) => r.status === "dikabari" && r.notified_at && Date.parse(r.notified_at) >= weekAgo).length,
    };
  }, [rows]);

  const shown = rows.filter((r) =>
    filter === "semua" ? true : filter === "menunggu" ? r.status === "menunggu" : filter === "siap" ? r.status === "menunggu" && (r.stok ?? 0) > 0 : r.status === "dikabari",
  );

  async function act(row: Row, action: "kabari" | "batal") {
    setBusy(row.id + action);
    try {
      await opsFetch("/api/ops/restock", { method: "PATCH", body: JSON.stringify({ id: row.id, action }) });
      toast({ title: action === "kabari" ? "Customer sudah dikabari" : "Dibatalkan", description: "", variant: "success" });
      await qc.invalidateQueries({ queryKey: ["restock-waitlist"] });
    } catch (e) {
      toast({ title: "Gagal", description: (e as Error).message, variant: "destructive" });
    } finally {
      setBusy(null);
    }
  }

  const card = (icon: React.ReactNode, label: string, value: number, tint: string) => (
    <div style={{ background: "#fff", borderRadius: 18, padding: "16px 18px", display: "flex", gap: 14, alignItems: "center", boxShadow: "0 1px 2px rgba(15,23,42,.06), 0 10px 28px -14px rgba(15,23,42,.18)" }}>
      <span style={{ width: 42, height: 42, borderRadius: 14, display: "grid", placeItems: "center", background: tint, color: "#0f172a" }}>{icon}</span>
      <div>
        <div style={{ fontSize: 26, fontWeight: 800, lineHeight: 1, color: "#0f172a" }}>{value}</div>
        <div style={{ fontSize: 12.5, color: "#64748b", marginTop: 4 }}>{label}</div>
      </div>
    </div>
  );

  return (
    <div style={{ display: "grid", gap: 16, maxWidth: 1100, margin: "0 auto" }}>
      <div style={{ borderRadius: 22, padding: "22px 24px", background: "linear-gradient(135deg,#0f172a,#1e293b)", color: "#fff", display: "flex", justifyContent: "space-between", gap: 16, flexWrap: "wrap", alignItems: "center" }}>
        <div>
          <div style={{ fontSize: 22, fontWeight: 800 }}>Menunggu Restock</div>
          <div style={{ fontSize: 13.5, opacity: 0.8, marginTop: 6, maxWidth: 520 }}>
            Customer yang minta dikabari kalau barangnya ready lagi. Bot mencatat sendiri; begitu stok masuk, mereka dikabari otomatis.
          </div>
        </div>
        <button onClick={() => setAdding(true)} style={{ display: "inline-flex", alignItems: "center", gap: 8, border: 0, background: "#fff", color: "#0f172a", fontWeight: 700, borderRadius: 14, padding: "11px 18px", cursor: "pointer" }}>
          <Plus size={16} /> Tambah manual
        </button>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(210px,1fr))", gap: 12 }}>
        {card(<Bell size={20} />, "Sedang menunggu", kpi.menunggu, "#fef3c7")}
        {card(<Package size={20} />, "Stoknya sudah ada", kpi.siap, "#dcfce7")}
        {card(<CheckCircle size={20} />, "Dikabari 7 hari terakhir", kpi.dikabari, "#dbeafe")}
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {([["menunggu", "Menunggu"], ["siap", "Stok sudah ada"], ["dikabari", "Sudah dikabari"], ["semua", "Semua"]] as [Filter, string][]).map(([key, label]) => (
          <button key={key} onClick={() => setFilter(key)} style={{ border: "1px solid " + (filter === key ? "#0f172a" : "#cbd5e1"), background: filter === key ? "#0f172a" : "#fff", color: filter === key ? "#fff" : "#334155", borderRadius: 999, padding: "8px 16px", fontWeight: 600, fontSize: 13.5, cursor: "pointer" }}>
            {label}
          </button>
        ))}
      </div>

      <div style={{ background: "#fff", borderRadius: 18, overflow: "hidden", boxShadow: "0 1px 2px rgba(15,23,42,.06), 0 10px 28px -14px rgba(15,23,42,.18)" }}>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 760, fontSize: 14 }}>
            <thead>
              <tr style={{ textAlign: "left", color: "#64748b", fontSize: 12.5 }}>
                {["Customer", "Barang", "Ukuran", "Daftar", "Status", ""].map((h) => (
                  <th key={h} style={{ padding: "12px 16px", fontWeight: 600, borderBottom: "1px solid #e2e8f0" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr><td colSpan={6} style={{ padding: 28, textAlign: "center", color: "#64748b" }}><Loader2 size={18} className="animate-spin" style={{ display: "inline" }} /> Memuat…</td></tr>
              ) : shown.length === 0 ? (
                <tr><td colSpan={6} style={{ padding: 28, textAlign: "center", color: "#64748b" }}>Belum ada data di tampilan ini.</td></tr>
              ) : (
                shown.map((r) => {
                  const st = STATUS[r.status];
                  const ready = r.status === "menunggu" && (r.stok ?? 0) > 0;
                  return (
                    <tr key={r.id} style={{ borderBottom: "1px solid #f1f5f9" }}>
                      <td style={{ padding: "12px 16px" }}>
                        <div style={{ fontWeight: 700, color: "#0f172a" }}>{r.nama || "Tanpa nama"}</div>
                        <div style={{ fontSize: 12.5, color: "#64748b" }}>{r.nomor} · {r.sumber === "bot" ? "dicatat bot" : "dicatat admin"}</div>
                      </td>
                      <td style={{ padding: "12px 16px", color: "#0f172a" }}>
                        <div>{r.barang ?? `${r.produk}${r.warna ? ` · ${r.warna}` : ""}`}</div>
                        {r.series_belum_tercatat ? <div style={{ fontSize: 12.5, color: "#b45309" }}>Series belum tercatat</div> : null}
                      </td>
                      <td style={{ padding: "12px 16px", fontWeight: 700 }}>{r.size}</td>
                      <td style={{ padding: "12px 16px", color: "#475569" }}>{dateText(r.created_at)}</td>
                      <td style={{ padding: "12px 16px" }}>
                        <span style={{ background: ready ? "#dcfce7" : st.bg, color: ready ? "#166534" : st.fg, borderRadius: 999, padding: "4px 11px", fontSize: 12.5, fontWeight: 700 }}>
                          {ready ? `Stok ada (${r.stok})` : st.label}
                        </span>
                      </td>
                      <td style={{ padding: "12px 16px", textAlign: "right", whiteSpace: "nowrap" }}>
                        {r.status === "menunggu" && (
                          <>
                            <button disabled={!!busy} onClick={() => act(r, "kabari")} title="Kirim WhatsApp sekarang" style={{ border: 0, background: "#0f172a", color: "#fff", borderRadius: 10, padding: "7px 12px", fontWeight: 700, fontSize: 13, cursor: "pointer", marginRight: 6 }}>
                              {busy === r.id + "kabari" ? <Loader2 size={14} className="animate-spin" /> : <><Send size={13} style={{ display: "inline", marginRight: 5 }} />Kabari</>}
                            </button>
                            <button disabled={!!busy} onClick={() => act(r, "batal")} style={{ border: "1px solid #cbd5e1", background: "#fff", color: "#475569", borderRadius: 10, padding: "7px 12px", fontWeight: 600, fontSize: 13, cursor: "pointer" }}>Batal</button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {adding && <AddModal onClose={() => setAdding(false)} onSaved={async () => { setAdding(false); await qc.invalidateQueries({ queryKey: ["restock-waitlist"] }); }} />}
    </div>
  );
}

const sizeSum = (v: Variant[]) => v.reduce((t, r) => t + Object.values(r.stock_efektif || {}).reduce((a, n) => a + (Number(n) || 0), 0), 0);
const isPendekName = (n: string) => /lengan pendek$/i.test(n.trim());

function AddModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void | Promise<void> }) {
  const { toast } = useToast();
  const [nama, setNama] = useState("");
  const [nomor, setNomor] = useState("");
  const [search, setSearch] = useState("");
  const [cat, setCat] = useState("all");
  const [groupKey, setGroupKey] = useState("");
  const [pendek, setPendek] = useState(false);
  const [productId, setProductId] = useState("");
  const [warna, setWarna] = useState("");
  const [size, setSize] = useState("");
  const [saving, setSaving] = useState(false);

  const { data } = useQuery({
    queryKey: ["restock-variants"],
    queryFn: async () => (await opsFetch("/api/ops/product-variants?for=sale")) as { items: Variant[] },
    staleTime: 5 * 60_000,
  });

  // Dikelompokkan seperti form Transaksi: per nama produk + jenis kain; Koko Lengan Pendek jadi pilihan Model.
  const groups = useMemo(() => {
    const map = new Map<string, Group>();
    for (const v of (data?.items ?? []).filter((x) => !x.service)) {
      const kain = v.jenis_kain_name || "";
      const key = `${v.category || ""}|${kain}|${v.product_name}`;
      const g = map.get(key) ?? { key, name: v.product_name, kain, category: v.category || "Lainnya", rows: [] };
      g.rows.push(v);
      map.set(key, g);
    }
    const list = [...map.values()];
    for (const t of list) {
      if (!isPendekName(t.name)) continue;
      const base = list.find((g) => g !== t && g.category === t.category && g.kain === t.kain && g.name.toLowerCase() === t.name.replace(/\s*lengan pendek$/i, "").trim().toLowerCase());
      if (base) { base.twin = t; t.isTwin = true; }
    }
    return list;
  }, [data]);

  const categories = useMemo(() => [...new Set(groups.filter((g) => !g.isTwin).map((g) => g.category))].sort(), [groups]);
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return groups
      .filter((g) => !g.isTwin && (cat === "all" || g.category === cat))
      .filter((g) => !q || `${g.name} ${g.kain} ${g.category} ${g.rows.map((r) => r.color).join(" ")}`.toLowerCase().includes(q))
      .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
  }, [groups, search, cat]);

  const base = groups.find((g) => g.key === groupKey) || null;
  const active = base ? (pendek && base.twin ? base.twin : base) : null;
  const seriesList = active ? [...new Map(active.rows.map((r) => [r.product_id, r.series_name || ""])).entries()] : [];
  const chosenRows = active ? active.rows.filter((r) => r.product_id === productId) : [];
  const colors = chosenRows.map((r) => r.color).filter((c) => c && c !== "default");
  const stockRow = chosenRows.find((r) => (colors.length ? r.color === warna : true)) || chosenRows[0];

  function pickGroup(g: Group | null) {
    setGroupKey(g?.key ?? ""); setPendek(false); setWarna(""); setSize("");
    const ids = g ? [...new Set(g.rows.map((r) => r.product_id))] : [];
    setProductId(ids.length === 1 ? ids[0] : "");
  }
  function pickModel(wantPendek: boolean) {
    if (!base) return;
    setPendek(wantPendek); setWarna(""); setSize("");
    const t = wantPendek && base.twin ? base.twin : base;
    const ids = [...new Set(t.rows.map((r) => r.product_id))];
    setProductId(ids.length === 1 ? ids[0] : "");
  }

  const field = { width: "100%", border: "1px solid #cbd5e1", borderRadius: 12, padding: "11px 13px", fontSize: 15, background: "#fff", color: "#0f172a" } as const;
  const lbl = { display: "block", fontSize: 13, fontWeight: 600, color: "#475569", marginBottom: 6 } as const;
  const chip = (on: boolean, disabled = false) => ({ padding: "9px 14px", borderRadius: 12, border: "1.5px solid " + (on ? "#0f172a" : "#cbd5e1"), background: on ? "#0f172a" : "#fff", color: on ? "#fff" : "#0f172a", fontWeight: 700, cursor: disabled ? "not-allowed" : "pointer", opacity: disabled ? 0.5 : 1 }) as const;
  const produkName = active ? `${active.name}${seriesList.length > 1 && seriesList.find(([id]) => id === productId)?.[1] ? ` ${seriesList.find(([id]) => id === productId)?.[1]}` : ""}` : "";
  const ready = !!nomor && !!productId && !!size && (colors.length === 0 || !!warna);

  async function save() {
    setSaving(true);
    try {
      await opsFetch("/api/ops/restock", { method: "POST", body: JSON.stringify({ nama, nomor, product_id: productId, produk: produkName, warna, size }) });
      toast({ title: "Tercatat di daftar tunggu", description: "", variant: "success" });
      await onSaved();
    } catch (e) {
      toast({ title: "Gagal", description: (e as Error).message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 100, background: "rgba(15,23,42,.5)", display: "flex", justifyContent: "flex-end" }}>
      <style>{`@keyframes restockDrawerIn{from{transform:translateX(100%)}to{transform:none}}`}</style>
      <aside onClick={(e) => e.stopPropagation()} style={{ background: "#fff", width: "min(480px,100vw)", height: "100%", padding: 24, display: "grid", gap: 14, alignContent: "start", overflowY: "auto", boxShadow: "-18px 0 48px -12px rgba(15,23,42,.3)", animation: "restockDrawerIn .22s ease-out" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <b style={{ fontSize: 18, color: "#0f172a" }}>Tambah ke daftar tunggu</b>
          <button onClick={onClose} aria-label="Tutup" style={{ border: 0, background: "transparent", cursor: "pointer" }}><X size={20} /></button>
        </div>
        <div><label style={lbl}>Nama (boleh kosong)</label><input style={field} value={nama} onChange={(e) => setNama(e.target.value)} placeholder="Contoh: Budi" /></div>
        <div><label style={lbl}>Nomor telepon *</label><input style={field} inputMode="tel" value={nomor} onChange={(e) => setNomor(e.target.value)} placeholder="0812 3456 7890" /></div>

        <div style={{ display: "grid", gap: 8 }}>
          <label style={{ ...lbl, marginBottom: 0 }}>Barang *</label>
          {!base ? (
            <>
              <input style={field} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Cari produk… (mis. super, grey, b-01)" aria-label="Cari produk" />
              {categories.length > 1 && (
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {["all", ...categories].map((c) => (
                    <button key={c} type="button" onClick={() => setCat(c)} style={{ ...chip(cat === c), padding: "5px 12px", fontSize: 12 }}>{c === "all" ? "Semua" : c}</button>
                  ))}
                </div>
              )}
              <div style={{ border: "1px solid #e2e8f0", borderRadius: 12, maxHeight: 230, overflowY: "auto" }}>
                {!data ? (
                  <p style={{ padding: 12, fontSize: 13, color: "#64748b", margin: 0 }}>Memuat daftar produk…</p>
                ) : visible.length === 0 ? (
                  <p style={{ padding: 12, fontSize: 13, color: "#64748b", margin: 0 }}>Produk tidak ditemukan. Coba kata lain.</p>
                ) : (
                  visible.map((g) => {
                    const stok = sizeSum(g.rows);
                    const nSeries = new Set(g.rows.map((r) => r.series_name || "")).size;
                    return (
                      <button key={g.key} type="button" onClick={() => pickGroup(g)} style={{ width: "100%", display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center", textAlign: "left", padding: "10px 12px", border: 0, borderBottom: "1px solid #f1f5f9", background: "#fff", cursor: "pointer" }}>
                        <span style={{ minWidth: 0 }}>
                          <span style={{ display: "block", fontSize: 14, fontWeight: 700, color: "#0f172a" }}>{g.name}</span>
                          <span style={{ display: "block", fontSize: 11.5, color: "#64748b" }}>{[g.kain ? `Kain ${g.kain}` : "", g.category, nSeries > 1 ? `${nSeries} series` : ""].filter(Boolean).join(" · ")}</span>
                        </span>
                        <span style={{ fontSize: 11.5, fontWeight: 700, color: stok > 0 ? "#059669" : "#94a3b8", flexShrink: 0 }}>{stok > 0 ? `sisa ${stok}` : "habis"}</span>
                      </button>
                    );
                  })
                )}
              </div>
            </>
          ) : (
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, background: "#f8fafc", borderRadius: 12, padding: "10px 12px" }}>
              <span style={{ fontSize: 14, fontWeight: 700, color: "#0f172a" }}>{base.name}{base.kain ? <span style={{ fontWeight: 600, color: "#64748b" }}> · Kain {base.kain}</span> : null}</span>
              <button type="button" onClick={() => pickGroup(null)} style={{ border: 0, background: "transparent", color: "#64748b", fontWeight: 700, fontSize: 12, cursor: "pointer" }}>Ganti</button>
            </div>
          )}
        </div>

        {base?.twin && (
          <div>
            <label style={lbl}>Model</label>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <button type="button" onClick={() => pickModel(false)} style={chip(!pendek)}>Lengan Panjang</button>
              <button type="button" onClick={() => pickModel(true)} style={chip(pendek)}>Lengan Pendek</button>
            </div>
          </div>
        )}
        {active && seriesList.length > 1 && (
          <div>
            <label style={lbl}>Series</label>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {seriesList.map(([id, name]) => <button key={id} type="button" onClick={() => { setProductId(id); setWarna(""); setSize(""); }} style={chip(productId === id)}>{name || "Standar"}</button>)}
            </div>
          </div>
        )}
        {colors.length > 0 && (
          <div>
            <label style={lbl}>Warna *</label>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {colors.map((c) => <button key={c} type="button" onClick={() => { setWarna(c); setSize(""); }} style={chip(warna === c)}>{c}</button>)}
            </div>
          </div>
        )}
        {productId && (
          <div>
            <label style={lbl}>Ukuran *</label>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {SIZES.map((sz) => {
                const n = Number(stockRow?.stock_efektif?.[sz] ?? 0);
                return (
                  <button key={sz} type="button" onClick={() => setSize(sz)} style={{ ...chip(size === sz), minWidth: 56, padding: "8px 0", lineHeight: 1.2 }}>
                    {sz}
                    <span style={{ display: "block", fontSize: 10.5, fontWeight: 600, opacity: 0.8 }}>{n > 0 ? `sisa ${n}` : "habis"}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
        <button onClick={save} disabled={saving || !ready} style={{ border: 0, borderRadius: 14, padding: "13px 0", fontWeight: 800, fontSize: 15, background: "#0f172a", color: "#fff", cursor: "pointer", opacity: saving || !ready ? 0.5 : 1 }}>
          {saving ? "Menyimpan…" : "Simpan"}
        </button>
      </aside>
    </div>
  );
}
