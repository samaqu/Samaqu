"use client";

import type { CSSProperties } from "react";

/**
 * Pemilih jam 24 jam (tanpa AM/PM) dan pemilih hari untuk jadwal bot.
 *
 * Input bawaan browser (`type="time"` / `datetime-local`) mengikuti bahasa browser dan bisa menampilkan AM/PM. Di sini
 * dipakai dropdown biasa supaya tampil sama di semua browser dan HP (roda pilih bawaan HP, angka 00-23).
 * Nilai yang dikirim/diterima tetap teks: "HH:MM" untuk jam, "YYYY-MM-DD" untuk hari (WIB).
 */

const WIB_MS = 7 * 3600_000;
const pad = (n: number) => String(n).padStart(2, "0");

const select: CSSProperties = {
  height: 40,
  border: "1px solid #dbe5ee",
  borderRadius: 10,
  padding: "0 8px",
  fontSize: 14,
  color: "#2a1a22",
  background: "#fff",
  width: "100%",
  boxSizing: "border-box",
};

/** Jam 24 jam: dua dropdown (jam 00-23, menit per `step`). `value` = "HH:MM". */
export function TimeSelect24({
  value,
  onChange,
  label,
  step = 5,
}: {
  value: string;
  onChange: (next: string) => void;
  /** Nama untuk pembaca layar, mis. "Jam mulai". */
  label: string;
  step?: number;
}) {
  const [h = "08", m = "00"] = value.split(":");
  const hours = Array.from({ length: 24 }, (_, i) => pad(i));
  const minutes = Array.from({ length: Math.ceil(60 / step) }, (_, i) => pad(i * step));
  // Menit yang sudah tersimpan tapi bukan kelipatan `step` tetap bisa tampil dan dipilih.
  if (!minutes.includes(m)) minutes.push(m);
  minutes.sort();

  return (
    <div role="group" aria-label={label} style={{ display: "grid", gridTemplateColumns: "1fr auto 1fr", gap: 6, alignItems: "center" }}>
      <select aria-label={`${label}, jam`} value={h} onChange={(e) => onChange(`${e.target.value}:${m}`)} style={select}>
        {hours.map((hour) => (
          <option key={hour} value={hour}>
            {hour}
          </option>
        ))}
      </select>
      <span aria-hidden style={{ fontWeight: 800, color: "#6b7785" }}>
        .
      </span>
      <select aria-label={`${label}, menit`} value={m} onChange={(e) => onChange(`${h}:${e.target.value}`)} style={select}>
        {minutes.map((minute) => (
          <option key={minute} value={minute}>
            {minute}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Hari ke-`plusDays` dari sekarang menurut WIB, sebagai { value: "YYYY-MM-DD", label: "Sen, 14 Des" }. */
function wibDay(plusDays: number) {
  const base = new Date(Date.now() + WIB_MS);
  const ms = Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate() + plusDays);
  const d = new Date(ms);
  const value = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const text = new Intl.DateTimeFormat("id-ID", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(d);
  const prefix = plusDays === 0 ? "Hari ini · " : plusDays === 1 ? "Besok · " : "";
  return { value, label: `${prefix}${text}` };
}

/** Pemilih hari (hari ini sampai `days` hari ke depan, WIB). `value` = "YYYY-MM-DD". */
export function DaySelect({
  value,
  onChange,
  label,
  days = 45,
}: {
  value: string;
  onChange: (next: string) => void;
  label: string;
  days?: number;
}) {
  const options = Array.from({ length: days + 1 }, (_, i) => wibDay(i));
  // Tanggal tersimpan yang di luar daftar (mis. sudah lewat) tetap tampil supaya pilihan tidak "hilang".
  if (value && !options.some((o) => o.value === value)) options.unshift({ value, label: value });
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} style={select}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}
