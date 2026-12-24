"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { supabase } from "@/lib/supabase";
import { validateAdminHours, type BotScheduleSettings, type BotScheduleStatus } from "@/lib/wa-bot-schedule";
import { DaySelect, TimeSelect24 } from "./schedule-pickers";

/**
 * Bagian "Jadwal bot" di dalam kartu "Bot WhatsApp" (Beranda panel admin).
 *
 * - Status jelas: "Bot aktif sekarang" / "Bot diam (jam admin) sampai 16.30" / "Mode libur sampai Senin 08.00".
 * - Jam kerja admin (mulai-selesai, WIB): di jam itu bot diam, di luar jam itu bot aktif otomatis.
 * - Mode libur: bot aktif 24 jam sampai waktu yang dipilih, lalu kembali ke jadwal biasa sendiri.
 * Jadwal hanya berlaku di atas mode bot di atasnya; "Mati total" tetap mengalahkan jadwal.
 * Data: /api/admin/wa-bot-schedule (lihat lib/wa-bot-schedule.ts).
 */

type ScheduleData = {
  settings: BotScheduleSettings;
  holiday_active: boolean;
  status: BotScheduleStatus;
};

const WIB_MS = 7 * 3600_000;
const TONES = {
  aktif: { bg: "#e7f5ec", border: "#bfe0cb", fg: "#1f6b43", dot: "#2e9e63" },
  diam: { bg: "#eef2f6", border: "#d5dde6", fg: "#3d4c5c", dot: "#7a8896" },
  libur: { bg: "#fbf2dc", border: "#ecd9a6", fg: "#7a5210", dot: "#d9a21b" },
  mati: { bg: "#fdecea", border: "#f3cbc6", fg: "#9b2c22", dot: "#d64a3b" },
} as const;

const box: CSSProperties = { border: "1px solid #dbe5ee", borderRadius: 12, padding: "12px 14px", background: "#fff", display: "grid", gap: 10, alignContent: "start" };
const title: CSSProperties = { fontWeight: 800, fontSize: 13, color: "#2a1a22" };
const hint: CSSProperties = { fontSize: 12, color: "#6b7785", lineHeight: 1.45 };
const label: CSSProperties = { display: "grid", gap: 4, fontSize: 12, fontWeight: 700, color: "#6b7785" };
const primary: CSSProperties = { height: 40, border: "none", borderRadius: 10, padding: "0 14px", fontSize: 13, fontWeight: 700, background: "var(--il-1, #2f6f9e)", color: "#fff", cursor: "pointer" };
const ghost: CSSProperties = { height: 40, border: "1px solid #dbe5ee", borderRadius: 10, padding: "0 14px", fontSize: 13, fontWeight: 700, background: "#fff", color: "#2a1a22", cursor: "pointer" };
const chip: CSSProperties = { height: 32, border: "1px solid #dbe5ee", borderRadius: 999, padding: "0 12px", fontSize: 12, fontWeight: 700, background: "#f5f8fb", color: "var(--il-1, #2f6f9e)", cursor: "pointer" };

/** ms epoch -> teks "YYYY-MM-DDTHH:MM" dalam WIB (nilai internal pemilih hari + jam). */
const toWibInput = (ms: number) => new Date(ms + WIB_MS).toISOString().slice(0, 16);
/** teks "YYYY-MM-DDTHH:MM" (dianggap WIB) -> ISO UTC. */
const fromWibInput = (value: string) => new Date(`${value}:00+07:00`).toISOString();

/** Waktu WIB hari ke-`plusDays` dari sekarang pada jam `hm` ("08:00"), sebagai teks "YYYY-MM-DDTHH:MM". */
function wibDayAt(plusDays: number, hm: string): string {
  const w = new Date(Date.now() + WIB_MS);
  const [h, m] = hm.split(":").map(Number);
  return toWibInput(Date.UTC(w.getUTCFullYear(), w.getUTCMonth(), w.getUTCDate() + plusDays, h, m) - WIB_MS);
}

/** Selisih hari ke Senin berikutnya (1-7) dari hari ini menurut WIB. */
function daysToNextMonday(): number {
  const day = new Date(Date.now() + WIB_MS).getUTCDay();
  return ((8 - day) % 7) || 7;
}

export default function BotScheduleSection({ mode }: { mode: string }) {
  const [data, setData] = useState<ScheduleData | null>(null);
  const [loadError, setLoadError] = useState("");
  const [start, setStart] = useState("08:00");
  const [end, setEnd] = useState("16:30");
  const hoursDirty = useRef(false);
  const [editingHoliday, setEditingHoliday] = useState(false);
  const [until, setUntil] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const token = async () => (await supabase.auth.getSession()).data.session?.access_token || "";

  const apply = useCallback((json: ScheduleData) => {
    setData(json);
    // Jangan menimpa jam yang sedang diketik admin saat data disegarkan otomatis.
    if (!hoursDirty.current) {
      setStart(json.settings.adminStart);
      setEnd(json.settings.adminEnd);
    }
  }, []);

  const load = useCallback(async () => {
    try {
      const t = await token();
      const res = await fetch("/api/admin/wa-bot-schedule", { cache: "no-store", headers: t ? { Authorization: `Bearer ${t}` } : {} });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || "Gagal memuat jadwal bot.");
      apply(json as ScheduleData);
      setLoadError("");
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Gagal memuat jadwal bot.");
    }
  }, [apply]);

  useEffect(() => {
    void load();
    // Status ikut berubah seiring waktu (mis. jam admin mulai): segarkan tiap 2 menit selama tab terlihat.
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 120_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  async function save(kind: string, body: Record<string, unknown>, success: string) {
    if (busy) return;
    setBusy(kind);
    setError("");
    setNotice("");
    try {
      const t = await token();
      const res = await fetch("/api/admin/wa-bot-schedule", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(t ? { Authorization: `Bearer ${t}` } : {}) },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || "Gagal menyimpan jadwal bot.");
      hoursDirty.current = false;
      apply(json as ScheduleData);
      setEditingHoliday(false);
      setNotice(success);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal menyimpan jadwal bot.");
    } finally {
      setBusy("");
    }
  }

  if (!data) {
    return (
      <div style={{ padding: "0 var(--kartu-sisi, 18px) 16px", fontSize: 12, color: loadError ? "#b3261e" : "#6b7785" }}>
        {loadError ? `${loadError} Bot memakai jadwal lama (aktif 16.30 sampai 07.30, Minggu penuh).` : "Memuat jadwal bot…"}
      </div>
    );
  }

  const off = mode === "off";
  const tone = off ? TONES.mati : TONES[data.status.state];
  const hoursProblem = validateAdminHours(start, end);
  const hoursChanged = start !== data.settings.adminStart || end !== data.settings.adminEnd;
  const untilMs = until ? Date.parse(`${until}:00+07:00`) : NaN;
  const [untilDate, untilTime = "08:00"] = until.split("T");
  const untilProblem = !until ? "Pilih tanggal dan jam." : !Number.isFinite(untilMs) || untilMs <= Date.now() ? "Waktunya harus di masa depan." : "";

  const openHolidayEditor = () => {
    setError("");
    setNotice("");
    const current = data.holiday_active && data.settings.holidayUntil ? Date.parse(data.settings.holidayUntil) : NaN;
    setUntil(Number.isFinite(current) ? toWibInput(current) : wibDayAt(daysToNextMonday(), data.settings.adminStart));
    setEditingHoliday(true);
  };

  return (
    <div style={{ padding: "4px var(--kartu-sisi, 18px) 16px", display: "grid", gap: 12, borderTop: "1px solid #eef2f6" }}>
      <div style={{ ...title, paddingTop: 12 }}>Jadwal bot</div>

      <div
        role="status"
        style={{ display: "flex", gap: 12, alignItems: "center", padding: "12px 14px", borderRadius: 12, border: `1px solid ${tone.border}`, background: tone.bg, color: tone.fg }}
      >
        <span aria-hidden style={{ width: 10, height: 10, borderRadius: 999, background: tone.dot, flexShrink: 0 }} />
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 800, fontSize: 14 }}>{off ? "Bot dimatikan (Mati total)" : data.status.label}</div>
          <div style={{ fontSize: 12, marginTop: 2, opacity: 0.9 }}>
            {off ? "Jadwal di bawah tidak berlaku sampai mode bot diubah dari Mati total." : data.status.detail}
          </div>
        </div>
      </div>

      <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))" }}>
        <section style={box}>
          <div style={title}>Jam kerja admin</div>
          <p style={{ ...hint, margin: 0 }}>Senin sampai Sabtu. Di jam ini bot diam dan chat ditangani admin. Di luar jam ini dan hari Minggu, bot aktif sendiri.</p>
          <div style={{ display: "grid", gap: 10, gridTemplateColumns: "1fr 1fr" }}>
            <div style={label}>
              Mulai
              <TimeSelect24
                label="Jam mulai"
                value={start}
                onChange={(next) => {
                  setStart(next);
                  hoursDirty.current = true;
                }}
              />
            </div>
            <div style={label}>
              Selesai
              <TimeSelect24
                label="Jam selesai"
                value={end}
                onChange={(next) => {
                  setEnd(next);
                  hoursDirty.current = true;
                }}
              />
            </div>
          </div>
          {hoursChanged && hoursProblem ? <div style={{ fontSize: 12, color: "#b3261e" }}>{hoursProblem}</div> : null}
          <button
            type="button"
            style={{ ...primary, opacity: !hoursChanged || hoursProblem || busy ? 0.5 : 1 }}
            disabled={!hoursChanged || Boolean(hoursProblem) || Boolean(busy)}
            onClick={() => void save("jam", { adminStart: start, adminEnd: end }, "Jam kerja admin tersimpan.")}
          >
            {busy === "jam" ? "Menyimpan…" : "Simpan jam"}
          </button>
        </section>

        <section style={box}>
          <div style={title}>Mode libur</div>
          {!editingHoliday ? (
            data.holiday_active && data.settings.holidayUntil ? (
              <>
                <p style={{ ...hint, margin: 0 }}>
                  <b style={{ color: "#7a5210" }}>Menyala.</b> Bot aktif 24 jam. Setelah waktunya habis, bot kembali ke jadwal biasa sendiri.
                </p>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button type="button" style={ghost} disabled={Boolean(busy)} onClick={openHolidayEditor}>
                    Ubah waktu
                  </button>
                  <button
                    type="button"
                    style={{ ...ghost, color: "#9b2c22", borderColor: "#f3cbc6" }}
                    disabled={Boolean(busy)}
                    onClick={() => void save("libur-mati", { holidayUntil: null }, "Mode libur dimatikan. Bot kembali ke jadwal biasa.")}
                  >
                    {busy === "libur-mati" ? "Mematikan…" : "Matikan sekarang"}
                  </button>
                </div>
              </>
            ) : (
              <>
                <p style={{ ...hint, margin: 0 }}>Pakai saat admin libur. Bot aktif 24 jam sampai waktu yang Anda pilih, lalu kembali ke jadwal biasa sendiri.</p>
                <button type="button" style={primary} disabled={Boolean(busy)} onClick={openHolidayEditor}>
                  Nyalakan mode libur
                </button>
              </>
            )
          ) : (
            <>
              <div style={label}>
                Aktif sampai (WIB, format 24 jam)
                <DaySelect label="Hari berakhirnya mode libur" value={untilDate} onChange={(day) => setUntil(`${day}T${untilTime}`)} />
                <TimeSelect24 label="Jam berakhirnya mode libur" value={untilTime} onChange={(hm) => setUntil(`${untilDate}T${hm}`)} />
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button type="button" style={chip} onClick={() => setUntil(wibDayAt(1, data.settings.adminStart))}>
                  Besok {data.settings.adminStart.replace(":", ".")}
                </button>
                <button type="button" style={chip} onClick={() => setUntil(wibDayAt(daysToNextMonday(), data.settings.adminStart))}>
                  Senin {data.settings.adminStart.replace(":", ".")}
                </button>
              </div>
              {untilProblem ? <div style={{ fontSize: 12, color: "#b3261e" }}>{untilProblem}</div> : null}
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button
                  type="button"
                  style={{ ...primary, opacity: untilProblem || busy ? 0.5 : 1 }}
                  disabled={Boolean(untilProblem) || Boolean(busy)}
                  onClick={() => void save("libur", { holidayUntil: fromWibInput(until) }, "Mode libur menyala.")}
                >
                  {busy === "libur" ? "Menyimpan…" : data.holiday_active ? "Simpan waktu" : "Nyalakan"}
                </button>
                <button type="button" style={ghost} disabled={Boolean(busy)} onClick={() => setEditingHoliday(false)}>
                  Batal
                </button>
              </div>
            </>
          )}
        </section>
      </div>

      {error || notice || loadError ? (
        <div role={error ? "alert" : "status"} style={{ fontSize: 12, color: error || loadError ? "#b3261e" : "#1f6b43" }}>
          {error || loadError || notice}
        </div>
      ) : null}
    </div>
  );
}
