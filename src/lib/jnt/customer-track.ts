import { parseJntTime, type TrackingRow } from "@/lib/jnt/track-status";

/** Jenis peristiwa untuk ikon di tampilan customer. */
export type TrackKind = "created" | "arrived" | "moving" | "courier" | "delivered" | "warning" | "cancelled" | "other";

export interface CustomerTrackEvent {
  kind: TrackKind;
  /** Judul pendek yang enak dibaca. */
  title: string;
  /** Keterangan kecil (lokasi, penerima, catatan). */
  detail: string;
  dateTime: string;
}

/** "Label (KODE)" → "Label"; kode mentah (DPK_GATEWAY) → "Dpk Gateway". Kode asli tidak ditampilkan ke customer. */
function place(text: string): string {
  let noCode = text.trim();
  // Buang "(KODE)" di ujung; ulangi kalau label sudah memuat kurung sendiri.
  for (let i = 0; i < 3 && /\([^()]*\)\s*$/.test(noCode); i++) noCode = noCode.replace(/\s*\([^()]*\)\s*$/, "").trim();
  if (/^[A-Z0-9_]+$/.test(noCode)) {
    return noCode
      .split("_")
      .map((w) => (w.length <= 3 ? w : w[0] + w.slice(1).toLowerCase()))
      .join(" ");
  }
  return noCode;
}

/**
 * Ubah satu baris riwayat J&T jadi kalimat yang mudah dibaca customer. Teks yang tidak dikenali
 * dipakai apa adanya (tidak ada status yang dikarang). Hanya untuk tampilan customer.
 */
export function customerTrackEvent(row: TrackingRow, code?: number | null): CustomerTrackEvent {
  const raw = row.status.trim();
  const base = { dateTime: row.dateTime };
  const note = [row.location && place(row.location), row.receiver && `Diterima oleh ${row.receiver}`, row.note]
    .filter(Boolean)
    .join(" · ");
  const c = Number(code);

  if (c === 101 || raw.toLowerCase() === "resi dibuat")
    return { ...base, kind: "created", title: "Resi dibuat", detail: "Paketmu sudah terdaftar di J&T" };
  if (c === 200) return { ...base, kind: "delivered", title: "Paket sudah diterima", detail: note };
  if (c === 162) return { ...base, kind: "cancelled", title: "Resi dibatalkan", detail: "Dibatalkan oleh penjual" };
  if (c === 151) return { ...base, kind: "warning", title: "Pengambilan paket tertunda", detail: "J&T akan menjadwalkan ulang" };
  if (c === 150 || c === 152) return { ...base, kind: "warning", title: "Paket menginap di gudang J&T", detail: note };

  if (/alamat penerima/i.test(raw))
    return { ...base, kind: "courier", title: "Kurir sedang mengantar ke alamatmu", detail: note };

  let m = /^Paket telah sampai di (.+)$/i.exec(raw);
  if (m) return { ...base, kind: "arrived", title: `Tiba di ${place(m[1])}`, detail: note };
  m = /^Paket akan dikirimkan ke (.+)$/i.exec(raw);
  if (m) return { ...base, kind: "moving", title: `Menuju ${place(m[1])}`, detail: note };
  m = /^Paket telah diterima oleh (.+)$/i.exec(raw);
  // Scan pertama di drop point/depo = kurir sudah mengambil paket (di portal J&T VIP tertulis "Sudah Diambil Kurir").
  if (m) return { ...base, kind: "courier", title: "Paket sudah diambil kurir", detail: `Diproses di ${place(m[1])}` };

  return { ...base, kind: c === 100 ? "moving" : "other", title: raw || "Pembaruan pengiriman", detail: note };
}

/** "22 Des 2026" untuk judul kelompok per hari; "Hari ini"/"Kemarin" bila cocok. Waktu J&T = WIB. */
export function trackDayLabel(dateTime: string, now = new Date()): string {
  const d = parseJntTime(dateTime);
  if (!d) return "";
  const wib = (x: Date) => new Date(x.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
  const key = wib(d);
  if (key === wib(now)) return "Hari ini";
  if (key === wib(new Date(now.getTime() - 86_400_000))) return "Kemarin";
  const months = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
  return `${Number(key.slice(8))} ${months[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
}

/** Jam WIB "20.38". */
export function trackClock(dateTime: string): string {
  const d = parseJntTime(dateTime);
  if (!d) return "";
  const w = new Date(d.getTime() + 7 * 3600_000);
  return `${String(w.getUTCHours()).padStart(2, "0")}.${String(w.getUTCMinutes()).padStart(2, "0")}`;
}
