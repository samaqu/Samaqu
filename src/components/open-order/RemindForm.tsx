"use client";

/**
 * "Kabari saya": tombol yang berubah jadi isian nomor WhatsApp di tempat yang sama.
 * Nomor disimpan lewat /api/open-order/reminder dan dikabari saat Open Order dibuka.
 */

import { useEffect, useId, useRef, useState } from "react";
import { Bell, Check } from "lucide-react";
import { normalizeReminderPhone } from "@/lib/open-order-reminder";

const TONE = {
  dark: {
    main: "bg-white text-neutral-950",
    ghost: "border-white/30 text-white",
    field: "border-white/30 bg-white/10 text-white focus-within:border-white",
    input: "text-white placeholder:text-white/45",
    muted: "text-white/60",
    error: "text-[#ffb4a8]",
    valid: "text-emerald-300",
  },
  light: {
    main: "bg-neutral-950 text-white",
    ghost: "border-black/20 text-neutral-900",
    field: "border-black/20 bg-white text-neutral-950 focus-within:border-black",
    input: "text-neutral-950 placeholder:text-neutral-400",
    muted: "text-neutral-600",
    error: "text-[#b42318]",
    valid: "text-emerald-600",
  },
};

export default function RemindForm({
  tone,
  saved,
  onSaved,
  productId,
  label = "Kabari Saya",
  openSignal = 0,
}: {
  tone: keyof typeof TONE;
  /** Nomor tersamar yang sudah tersimpan untuk batch ini; kosong = belum mendaftar. */
  saved: string;
  onSaved: (maskedPhone: string) => void;
  productId?: string;
  label?: string;
  /** Naik satu = buka isian dan gulir ke sini (dipakai tombol di bar bawah). */
  openSignal?: number;
}) {
  const c = TONE[tone];
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [phone, setPhone] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const valid = normalizeReminderPhone(phone) !== null;

  useEffect(() => {
    if (!openSignal) return;
    if (!saved) setOpen(true);
    root.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [openSignal, saved]);

  useEffect(() => {
    if (open) input.current?.focus({ preventScroll: true });
  }, [open]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    if (!valid) {
      setError(phone.trim() ? "Nomornya belum benar. Contoh: 081234567890" : "Isi nomor WhatsApp dulu ya.");
      input.current?.focus();
      return;
    }
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/open-order/reminder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone, productId }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Nomor belum tersimpan. Coba sekali lagi ya.");
      setOpen(false);
      setPhone("");
      onSaved(String(json.phone));
    } catch (err) {
      setError(err instanceof TypeError ? "Koneksinya terputus. Coba sekali lagi ya." : (err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const button = "inline-flex h-14 w-full items-center justify-center gap-2 rounded-full px-7 text-[15px] font-semibold transition active:scale-[.98] disabled:opacity-60";

  return (
    <div ref={root} className="mx-auto w-full max-w-md">
      {open ? (
        <form onSubmit={submit} noValidate className="oo-remind-in text-left">
          <label htmlFor={id} className="block text-[13px] font-medium">
            Nomor WhatsApp kamu
          </label>
          <div className={`mt-2 flex h-14 items-center gap-2 rounded-2xl border px-4 transition-colors ${c.field}`}>
            <input
              ref={input}
              id={id}
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              value={phone}
              onChange={(e) => {
                setPhone(e.target.value);
                setError("");
              }}
              placeholder="0812 3456 7890"
              aria-invalid={!!error}
              aria-describedby={`${id}-error`}
              className={`min-w-0 flex-1 bg-transparent text-[18px] font-medium tracking-wide outline-none ${c.input}`}
            />
            {valid && <Check size={20} strokeWidth={2.5} className={`oo-remind-in shrink-0 ${c.valid}`} aria-hidden />}
          </div>
          <p id={`${id}-error`} aria-live="polite" className={`min-h-[22px] pt-1 text-[13px] ${c.error}`}>
            {error}
          </p>
          <button type="submit" disabled={saving} className={`${button} mt-1 ${c.main}`}>
            {saving ? "Menyimpan…" : "Simpan Nomor"}
          </button>
          <p className={`mt-3 text-center text-[12.5px] ${c.muted}`}>Cuma dipakai untuk kabar Open Order.</p>
        </form>
      ) : saved ? (
        <div className="oo-remind-in text-center" role="status">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-emerald-100 text-emerald-800">
            <Check size={24} strokeWidth={2.5} aria-hidden />
          </span>
          <p className="mt-3 text-[16px] font-semibold">Nomormu sudah tersimpan</p>
          <p className={`mt-1 text-[14px] ${c.muted}`}>Kami kabari ke {saved} begitu Open Order dibuka.</p>
          <button
            type="button"
            onClick={() => setOpen(true)}
            className={`mt-4 inline-flex h-11 items-center justify-center rounded-full border px-5 text-[13px] font-semibold ${c.ghost}`}
          >
            Daftarkan nomor lain
          </button>
        </div>
      ) : (
        <button type="button" onClick={() => setOpen(true)} className={`${button} ${c.main}`}>
          <Bell size={17} strokeWidth={2} aria-hidden />
          {label}
        </button>
      )}
    </div>
  );
}
