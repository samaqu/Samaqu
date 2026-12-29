"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { getCurrentCustomer } from "@/lib/customer-auth";
import { useSafeLocale } from "@/lib/safe-i18n";
import { AkunHeader } from "@/components/akun/AkunShell";
import { localPhone } from "@/lib/whatsapp";
import WilayahSelect from "@/components/wilayah/WilayahSelect";

/** Daftar wilayah dari data area J&T (sama dengan checkout). Kosong selama `query` null atau gagal dimuat. */
function useWilayah(query: string | null) {
  const [hasil, setHasil] = useState<{ query: string; data: string[] }>({ query: "", data: [] });
  useEffect(() => {
    if (query === null) return;
    let active = true;
    fetch(`/api/shipping/wilayah?${query}`)
      .then((res) => res.json())
      .then((json) => {
        if (active && Array.isArray(json?.data)) setHasil({ query, data: json.data.map((o: { name: string }) => o.name) });
      })
      .catch(() => {});
    return () => { active = false; };
  }, [query]);
  return query !== null && hasil.query === query ? hasil.data : [];
}

const EMPTY = { label: "Rumah", recipient_name: "", phone: "", address: "", province: "", city: "", kecamatan: "", postal_code: "", is_default: false };

export default function AlamatBaruPage() {
  const params = useParams();
  const id = params.id ? String(params.id) : null;
  const isEdit = Boolean(id) && id !== "baru";
  const router = useRouter();
  const locale = useSafeLocale();
  const to = (href: string) => `/${locale}${href}`;
  const [form, setForm] = useState(EMPTY);
  const [loading, setLoading] = useState(isEdit);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [manual, setManual] = useState(false);
  const provinsi = useWilayah("");
  // Alamat lama menyimpan "JAWA BARAT", data wilayah memakai "Jawa Barat".
  const namaProvinsi = provinsi.find((p) => p.toLowerCase() === form.province.toLowerCase()) ?? form.province;
  const kota = useWilayah(namaProvinsi ? `province=${encodeURIComponent(namaProvinsi)}` : null);
  const kecamatan = useWilayah(form.city ? `city=${encodeURIComponent(form.city)}` : null);

  useEffect(() => {
    async function init() {
      if (!isEdit) return;
      const c = await getCurrentCustomer();
      if (!c) return;
      const { data } = await supabase.from("saved_addresses").select("*").eq("id", id).single();
      if (data) {
        setForm({
          label: data.label || "Alamat",
          recipient_name: data.recipient_name || "",
          phone: data.phone || "",
          address: data.address || "",
          province: data.province || "",
          city: data.city || "",
          kecamatan: data.kecamatan || "",
          postal_code: data.postal_code || "",
          is_default: !!data.is_default,
        });
      }
      setLoading(false);
    }
    init();
  }, [id, isEdit]);

  function validate() {
    const e: Record<string, string> = {};
    if (!form.recipient_name.trim()) e.recipient_name = "Nama penerima wajib diisi";
    if (!form.phone.trim()) e.phone = "No. HP wajib diisi";
    if (!form.address.trim()) e.address = "Alamat lengkap wajib diisi";
    if (!form.province) e.province = "Provinsi wajib dipilih";
    if (!form.city.trim()) e.city = "Kota wajib diisi";
    if (!form.kecamatan.trim()) e.kecamatan = "Kecamatan wajib diisi";
    if (!form.postal_code.trim()) e.postal_code = "Kode pos wajib diisi";
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  async function simpan() {
    if (!validate()) return;
    setSaving(true);
    const c = await getCurrentCustomer();
    if (!c) { setSaving(false); return; }

    if (form.is_default) {
      await supabase.from("saved_addresses").update({ is_default: false }).eq("customer_id", c.id);
    }
    const payload = { ...form, phone: localPhone(form.phone), customer_id: c.id };
    if (isEdit) await supabase.from("saved_addresses").update(payload).eq("id", id).eq("customer_id", c.id);
    else await supabase.from("saved_addresses").insert(payload);

    setSaving(false);
    router.push(to("/akun/alamat"));
  }

  const set = (k: keyof typeof form, v: string | boolean) => setForm((f) => ({ ...f, [k]: v }));
  // Wilayah diganti: pilihan di bawahnya tidak berlaku lagi, jadi dikosongkan.
  const pilih = (patch: Partial<typeof form>) => {
    setForm((f) => ({ ...f, ...patch }));
    setErrors((e) => ({ ...e, province: "", city: "", kecamatan: "" }));
  };

  return (
    <>
      <AkunHeader title={isEdit ? "Ubah Alamat" : "Tambah Alamat"} back="/akun/alamat" />

      <div className="md:max-w-[600px] md:akun-card md:p-8">
        {loading ? (
          <div className="h-72 animate-pulse rounded-2xl bg-[#f2efe8]" />
        ) : (
          <>
            <div>
              <span className="block text-xs md:text-sm font-bold text-[#777777] mb-2">Label Alamat</span>
              <div className="flex gap-2">
                {["Rumah", "Kantor", "Lainnya"].map((l) => {
                  const on = form.label === l;
                  return (
                    <button
                      key={l}
                      onClick={() => set("label", l)}
                      className={`px-4 py-2.5 rounded-full text-[13px] ${on ? "font-extrabold text-white" : "font-bold bg-white text-[#000000] border border-[#D8D8D8]"}`}
                      style={on ? { background: "#000000" } : undefined}
                    >
                      {l}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-4 md:space-y-5 mt-5">
              <label className="block">
                <span className="block text-xs md:text-sm font-bold text-[#777777] mb-1.5">Nama Penerima</span>
                <input value={form.recipient_name} onChange={(e) => set("recipient_name", e.target.value)} placeholder="Nama lengkap penerima"
                  className="w-full rounded-2xl border bg-white px-4 py-3.5 text-sm md:text-base font-semibold outline-none focus:border-[#000000]"
                  style={{ borderColor: errors.recipient_name ? "#e74c3c" : "#D8D8D8", color: "#000000" }} />
                {errors.recipient_name && <span className="block text-[11px] text-red-600 mt-1.5">{errors.recipient_name}</span>}
              </label>

              <label className="block">
                <span className="block text-xs md:text-sm font-bold text-[#777777] mb-1.5">Nomor HP</span>
                <div className="flex items-center rounded-2xl border border-[#D8D8D8] bg-white overflow-hidden focus-within:border-[#000000]">
                  <span className="px-4 py-3.5 text-sm md:text-base font-bold text-[#777777] border-r border-[#E8E8E8]">+62</span>
                  <input type="tel" value={form.phone} onChange={(e) => set("phone", e.target.value)} placeholder="812 3344 9087"
                    className="flex-1 px-4 py-3.5 text-sm md:text-base font-semibold outline-none" style={{ color: "#000000" }} />
                </div>
                {errors.phone && <span className="block text-[11px] text-red-600 mt-1.5">{errors.phone}</span>}
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-3">
                <WilayahSelect label="Provinsi" variant="akun" required={false} value={namaProvinsi} options={provinsi} error={errors.province}
                  placeholder="Pilih provinsi" onChange={(v) => pilih({ province: v, city: "", kecamatan: "", postal_code: "" })} />
                {manual ? (
                  <>
                    <label className="block">
                      <span className="block text-xs md:text-sm font-bold text-[#777777] mb-1.5">Kota / Kabupaten</span>
                      <input value={form.city} onChange={(e) => set("city", e.target.value)} placeholder="Sleman"
                        className="w-full rounded-2xl border bg-white px-4 py-3.5 text-sm font-semibold outline-none focus:border-[#000000]"
                        style={{ borderColor: errors.city ? "#e74c3c" : "#D8D8D8", color: "#000000" }} />
                      {errors.city && <span className="block text-[11px] text-red-600 mt-1.5">{errors.city}</span>}
                    </label>
                    <label className="block">
                      <span className="block text-xs md:text-sm font-bold text-[#777777] mb-1.5">Kecamatan</span>
                      <input value={form.kecamatan} onChange={(e) => set("kecamatan", e.target.value)} placeholder="Ngaglik"
                        className="w-full rounded-2xl border bg-white px-4 py-3.5 text-sm font-semibold outline-none focus:border-[#000000]"
                        style={{ borderColor: errors.kecamatan ? "#e74c3c" : "#D8D8D8", color: "#000000" }} />
                      {errors.kecamatan && <span className="block text-[11px] text-red-600 mt-1.5">{errors.kecamatan}</span>}
                    </label>
                  </>
                ) : (
                  <>
                    <WilayahSelect label="Kota / Kabupaten" variant="akun" required={false} value={form.city} options={kota} error={errors.city}
                      disabled={!form.province} placeholder={form.province ? "Pilih kota / kabupaten" : "Pilih provinsi dulu"}
                      onChange={(v) => pilih({ city: v, kecamatan: "", postal_code: "" })} />
                    <WilayahSelect label="Kecamatan" variant="akun" required={false} value={form.kecamatan} options={kecamatan} error={errors.kecamatan}
                      disabled={!form.city} placeholder={form.city ? "Pilih kecamatan" : "Pilih kota dulu"}
                      onChange={(v) => pilih({ kecamatan: v, postal_code: "" })} />
                  </>
                )}
                <label className="block">
                  <span className="block text-xs md:text-sm font-bold text-[#777777] mb-1.5">Kode Pos</span>
                  <input inputMode="numeric" value={form.postal_code} onChange={(e) => set("postal_code", e.target.value)} placeholder="55581"
                    className="w-full rounded-2xl border bg-white px-4 py-3.5 text-sm font-semibold outline-none focus:border-[#000000]"
                    style={{ borderColor: errors.postal_code ? "#e74c3c" : "#D8D8D8", color: "#000000" }} />
                  {errors.postal_code && <span className="block text-[11px] text-red-600 mt-1.5">{errors.postal_code}</span>}
                </label>
                <button type="button" onClick={() => setManual((m) => !m)} className="sm:col-span-2 justify-self-start py-1 text-xs font-bold text-[#777777] underline underline-offset-4">
                  {manual ? "Kembali pilih dari daftar" : "Tidak ada di daftar? Ketik sendiri"}
                </button>
              </div>

              <label className="block">
                <span className="block text-xs md:text-sm font-bold text-[#777777] mb-1.5">Alamat Lengkap</span>
                <textarea rows={3} value={form.address} onChange={(e) => set("address", e.target.value)} placeholder="Nama jalan, nomor rumah, RT/RW, patokan"
                  className="w-full rounded-2xl border bg-white px-4 py-3.5 text-sm md:text-base font-semibold outline-none focus:border-[#000000] resize-none"
                  style={{ borderColor: errors.address ? "#e74c3c" : "#D8D8D8", color: "#000000" }} />
                {errors.address && <span className="block text-[11px] text-red-600 mt-1.5">{errors.address}</span>}
              </label>

              <div className="flex items-center gap-3 rounded-2xl bg-white border border-[#E8E8E8] px-4 py-3.5 md:bg-[#faf8f4]">
                <span className="min-w-0 flex-1">
                  <span className="block font-bold text-sm" style={{ color: "#000000" }}>Jadikan Alamat Utama</span>
                  <span className="block text-[11px] md:text-xs text-[#777777] mt-0.5">Dipakai otomatis saat checkout.</span>
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={form.is_default}
                  onClick={() => set("is_default", !form.is_default)}
                  className="relative w-12 h-7 shrink-0 rounded-full transition"
                  style={{ background: form.is_default ? "#000000" : "#D8D8D8" }}
                >
                  <span className="absolute top-1 left-1 w-5 h-5 rounded-full bg-white shadow transition-transform" style={{ transform: form.is_default ? "translateX(20px)" : "none" }} />
                </button>
              </div>
            </div>

            <button onClick={simpan} disabled={saving} className="akun-btn-green w-full mt-7 py-4 rounded-full font-extrabold text-sm md:text-base transition active:scale-[.99] disabled:opacity-60">
              {saving ? "Menyimpan…" : isEdit ? "Simpan Perubahan" : "Simpan Alamat"}
            </button>
          </>
        )}
      </div>
    </>
  );
}