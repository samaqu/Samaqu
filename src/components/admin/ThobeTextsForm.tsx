"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useToast } from "@/components/AdminToast";
import { Field, SettingsCard } from "@/components/admin/SettingsCard";
import { THOBE_TEXT_DEFAULTS, THOBE_TEXT_LABELS, thobeText, type ThobeTextKey, type ThobeTexts } from "@/lib/series-info";

const KEYS = Object.keys(THOBE_TEXT_DEFAULTS) as ThobeTextKey[];
const isiPenuh = (texts?: ThobeTexts | null) =>
  Object.fromEntries(KEYS.map((key) => [key, thobeText(key, texts)])) as Record<ThobeTextKey, string>;

/** Teks detail Thobe (katalog dan Open Order): 6 series, catatan kabak, keterangan cover. Disimpan di `store_settings.thobe_texts`. */
export default function ThobeTextsForm() {
  const [form, setForm] = useState(isiPenuh());
  const [original, setOriginal] = useState(isiPenuh());
  const [siap, setSiap] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const toast = useToast();

  useEffect(() => {
    void supabase.from("store_settings").select("thobe_texts").eq("id", 1).single().then(({ data, error }) => {
      // Gagal dibaca: form tidak dibuka, supaya menyimpan tidak menimpa teks yang sudah ada dengan teks bawaan.
      if (error) return;
      setForm(isiPenuh(data.thobe_texts));
      setOriginal(isiPenuh(data.thobe_texts));
      setSiap(true);
    });
  }, []);

  async function save() {
    // Yang kosong atau sama dengan bawaan tidak disimpan: kembali ke teks bawaan.
    const thobe_texts = Object.fromEntries(
      KEYS.map((key) => [key, form[key].trim()]).filter(([key, text]) => text && text !== THOBE_TEXT_DEFAULTS[key as ThobeTextKey]),
    );
    setSaving(true);
    const { data, error } = await supabase
      .from("store_settings")
      .update({ thobe_texts, updated_at: new Date().toISOString() })
      .eq("id", 1)
      .select("id");
    setSaving(false);
    if (error || !data?.length) {
      toast.showToast("error", error?.message || "Tidak tersimpan. Coba login ulang.");
      return;
    }
    setForm(isiPenuh(thobe_texts));
    setOriginal(isiPenuh(thobe_texts));
    setEditing(false);
    toast.showToast("success", "Teks Thobe disimpan");
  }

  if (!siap) return null;
  return (
    <SettingsCard
      title="Teks Series Thobe"
      description="Tampil di detail produk Thobe, untuk semua warna. Kosongkan satu kotak untuk kembali ke teks bawaan."
      editing={editing}
      onEdit={() => setEditing(true)}
      onCancel={() => { setForm(original); setEditing(false); }}
      onSave={() => void save()}
      saving={saving}
      canSave={KEYS.some((key) => form[key] !== original[key])}
    >
      {KEYS.map((key) => (
        <Field
          key={key}
          label={THOBE_TEXT_LABELS[key]}
          value={form[key]}
          editing={editing}
          onChange={(text) => setForm({ ...form, [key]: text })}
          placeholder={THOBE_TEXT_DEFAULTS[key]}
          multiline
          rows={4}
        />
      ))}
    </SettingsCard>
  );
}
