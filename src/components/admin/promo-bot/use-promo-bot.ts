"use client";

/**
 * Data dan cara simpan promo ongkir + Free Cover Hanger bot (`promo_ongkir_*`, `promo_bot_*` di `store_settings`).
 * Dipakai bersama kartu lama (/admin/promo) dan tampilan panel (`PromoPanelView`).
 */

import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { DEFAULT_PROMO_SETTINGS, PROMO_ONGKIR_COLUMNS, parsePromoSettings, type PromoOngkirSettings } from "@/lib/promo/ongkir-promo";
import { kolomBerubah, simpanPengaturanToko } from "../promo-fch/simpan-pengaturan";

/** Bentuk yang diedit di form (teks supaya isian bisa kosong sementara diketik). */
export type PromoBotForm = {
  jaboActive: boolean;
  jaboStart: string;
  jaboEnd: string;
  luarActive: boolean;
  luarStart: string;
  luarEnd: string;
  luarPercent: string;
  jaboMax: string;
  luarMax: string;
  citiesText: string;
  jntDiscountPercent: string;
  fchBotActive: boolean;
  fchBotStart: string;
  fchBotEnd: string;
};

function toForm(s: PromoOngkirSettings): PromoBotForm {
  return {
    jaboActive: s.jaboActive,
    jaboStart: s.jaboStart ?? "",
    jaboEnd: s.jaboEnd ?? "",
    luarActive: s.luarActive,
    luarStart: s.luarStart ?? "",
    luarEnd: s.luarEnd ?? "",
    luarPercent: String(s.luarPercent),
    jaboMax: String(s.jaboMax),
    luarMax: String(s.luarMax),
    citiesText: s.jaboCities.join("\n"),
    jntDiscountPercent: String(s.jntDiscountPercent),
    fchBotActive: s.fchBotActive,
    fchBotStart: s.fchBotStart ?? "",
    fchBotEnd: s.fchBotEnd ?? "",
  };
}

const citiesFrom = (text: string) =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim().toUpperCase().replace(/\s+/g, " "))
    .filter(Boolean);

export type Fase = { text: string; bg: string; bd: string; fg: string };

/** Status satu promo pada hari ini, dalam bahasa sederhana. */
export function faseTeks(active: boolean, start: string, end: string, today: string): Fase {
  if (!active) return { text: "Mati", bg: "#F1F1F1", bd: "#DDDDDD", fg: "#6b6b6b" };
  if (start && today < start) return { text: "Belum mulai", bg: "#FEF6E7", bd: "#F5DDA8", fg: "#8a4b08" };
  if (end && today > end) return { text: "Sudah berakhir", bg: "#F1F1F1", bd: "#DDDDDD", fg: "#6b6b6b" };
  return { text: "Sedang berjalan", bg: "#EAF7F0", bd: "#BFE6D2", fg: "#1F6F45" };
}

const rowOf = (f: PromoBotForm): Record<string, unknown> => ({
  promo_ongkir_jabo_active: f.jaboActive,
  promo_ongkir_jabo_start: f.jaboStart || null,
  promo_ongkir_jabo_end: f.jaboEnd || null,
  promo_ongkir_luar_active: f.luarActive,
  promo_ongkir_luar_start: f.luarStart || null,
  promo_ongkir_luar_end: f.luarEnd || null,
  promo_ongkir_luar_percent: Number(f.luarPercent),
  promo_ongkir_jabo_max: Number(f.jaboMax),
  promo_ongkir_luar_max: Number(f.luarMax),
  promo_ongkir_jabo_cities: citiesFrom(f.citiesText),
  promo_ongkir_jnt_discount_percent: Number(f.jntDiscountPercent),
  promo_bot_fch_active: f.fchBotActive,
  promo_bot_fch_start: f.fchBotStart || null,
  promo_bot_fch_end: f.fchBotEnd || null,
});

export function usePromoBot() {
  const [loading, setLoading] = useState(true);
  const [missingColumn, setMissingColumn] = useState(false);
  const [form, setForm] = useState<PromoBotForm>(toForm(DEFAULT_PROMO_SETTINGS));
  const [saved, setSaved] = useState<PromoBotForm>(toForm(DEFAULT_PROMO_SETTINGS));
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    let alive = true;
    supabase
      .from("store_settings")
      .select(PROMO_ONGKIR_COLUMNS)
      .eq("id", 1)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!alive) return;
        if (error) {
          // Kolom belum dibuat (migrasi belum dijalankan): kartu menampilkan peringatan, halaman tetap terbuka.
          setMissingColumn(true);
          setLoading(false);
          return;
        }
        const next = toForm(parsePromoSettings(data as Record<string, unknown> | null));
        setForm(next);
        setSaved(next);
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const dirty = useMemo(() => JSON.stringify(form) !== JSON.stringify(saved), [form, saved]);
  const patch = (next: Partial<PromoBotForm>) => setForm((prev) => ({ ...prev, ...next }));

  /** Simpan `isi` (bawaan: isi form). Mengembalikan true kalau tersimpan. */
  async function save(isi: PromoBotForm = form): Promise<boolean> {
    setNotice(null);
    const luarPercent = Math.round(Number(isi.luarPercent));
    const jntPercent = Math.round(Number(isi.jntDiscountPercent));
    if (!Number.isFinite(luarPercent) || luarPercent < 0 || luarPercent > 100) {
      setNotice({ kind: "err", text: "Persen potongan harus angka 0 sampai 100." });
      return false;
    }
    const jaboMax = Math.round(Number(isi.jaboMax));
    const luarMax = Math.round(Number(isi.luarMax));
    if (!Number.isFinite(jaboMax) || jaboMax < 0 || !Number.isFinite(luarMax) || luarMax < 0) {
      setNotice({ kind: "err", text: "Potongan maksimal harus angka rupiah 0 atau lebih." });
      return false;
    }
    if (!Number.isFinite(jntPercent) || jntPercent < 0 || jntPercent > 100) {
      setNotice({ kind: "err", text: "Diskon akun J&T harus angka 0 sampai 100." });
      return false;
    }
    for (const [nama, start, end] of [
      ["Free ongkir Jabodetabek", isi.jaboStart, isi.jaboEnd],
      ["Potongan ongkir luar Jabodetabek", isi.luarStart, isi.luarEnd],
      ["Free Cover Hanger bot", isi.fchBotStart, isi.fchBotEnd],
    ] as const) {
      if (start && end && start > end) {
        setNotice({ kind: "err", text: `${nama}: tanggal selesai tidak boleh sebelum tanggal mulai.` });
        return false;
      }
    }
    const cities = citiesFrom(isi.citiesText);
    if (cities.length === 0) {
      setNotice({ kind: "err", text: "Daftar wilayah Jabodetabek tidak boleh kosong." });
      return false;
    }

    const next = { ...isi, luarPercent: String(luarPercent), jaboMax: String(jaboMax), luarMax: String(luarMax), jntDiscountPercent: String(jntPercent), citiesText: cities.join("\n") };
    setSaving(true);
    const gagal = await simpanPengaturanToko(kolomBerubah(rowOf(next), rowOf(saved)));
    setSaving(false);

    if (gagal) {
      setNotice({ kind: "err", text: `Gagal menyimpan: ${gagal}` });
      return false;
    }
    setForm(next);
    setSaved(next);
    setNotice({ kind: "ok", text: "Promo tersimpan. Langsung berlaku di form transaksi, checkout, dan bot." });
    return true;
  }

  function reset() {
    setForm(saved);
    setNotice(null);
  }

  return { loading, missingColumn, saving, dirty, notice, form, saved, patch, save, reset };
}
