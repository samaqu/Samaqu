"use client";

/** Buat password pertama kali dari tautan WhatsApp. Menyimpan lewat langkah 3 reset password yang sudah ada. */
import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { CheckCircle2, Lock, Package, Star, Truck } from "lucide-react";
import AuthHeader from "@/components/akun/AuthHeader";

const SERIF = "var(--font-cormorant), Georgia, serif";
const MANFAAT = [
  [Package, "Lihat detail dan status pesanan"],
  [Truck, "Cek nomor resi pengiriman"],
  [Star, "Beri ulasan setelah paket sampai"],
] as const;

export default function AktivasiPage() {
  const locale = (useParams()?.locale as string) || "id";
  const [token, setToken] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [ulang, setUlang] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [selesai, setSelesai] = useState(false);
  const [lihat, setLihat] = useState(false);

  useEffect(() => {
    setToken(new URLSearchParams(window.location.search).get("t") || "");
  }, []);

  async function simpan(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (password.length < 6) return setError("Password minimal 6 karakter.");
    if (password !== ulang) return setError("Password dan ulangannya belum sama.");
    setLoading(true);
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resetToken: token, password }),
      });
      const json = await res.json().catch(() => null);
      if (res.ok) setSelesai(true);
      else if (res.status === 400) setError("Link ini sudah dipakai atau kedaluwarsa. Pakai \"Lupa password\" dengan nomor WhatsApp kamu.");
      else setError(json?.error || "Gagal menyimpan password. Coba lagi.");
    } catch {
      setError("Koneksi bermasalah. Coba lagi.");
    } finally {
      setLoading(false);
    }
  }

  const field = (label: string, value: string, set: (v: string) => void, placeholder: string) => (
    <label className="block text-sm font-medium" style={{ color: "var(--espresso)" }}>
      {label}
      <span className="relative block mt-1.5">
        <Lock size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2" style={{ color: "var(--text-muted)" }} />
        <input
          type={lihat ? "text" : "password"}
          className="w-full rounded-xl pl-10 pr-4 py-3.5 text-base outline-none bg-white focus:ring-2 focus:ring-black"
          style={{ border: "1px solid rgba(0,0,0,.15)", color: "var(--espresso)" }}
          value={value}
          onChange={(e) => set(e.target.value)}
          autoComplete="new-password"
          placeholder={placeholder}
          required
        />
      </span>
    </label>
  );
  const cukup = password.length >= 6;
  const sama = !!ulang && password === ulang;

  return (
    <section className="relative min-h-screen flex" style={{ background: "#f0f2f5" }}>
      <AuthHeader title="Buat Password" />
      <div className="hidden lg:flex lg:w-[55%] relative overflow-hidden" style={{ background: "var(--espresso)" }}>
        <div className="relative z-10 flex flex-col justify-between p-12 lg:p-16 w-full">
          <div>
            <span className="text-3xl tracking-[0.2em] font-medium" style={{ fontFamily: SERIF, color: "var(--cream)" }}>SAMAQU</span>
            <p className="text-[11px] tracking-[0.28em] uppercase mt-2" style={{ color: "rgba(255,255,255,.6)" }}>Customer Account</p>
          </div>
          <div className="max-w-md">
            <h1 className="text-4xl lg:text-5xl font-medium leading-tight mb-6" style={{ fontFamily: SERIF, color: "var(--cream)" }}>
              Akun kamu<br />sudah siap
            </h1>
            <ul className="space-y-3 text-sm" style={{ color: "rgba(255,255,255,.75)" }}>
              {MANFAAT.map(([Ikon, teks]) => (
                <li key={teks} className="flex items-center gap-3"><Ikon size={18} aria-hidden="true" />{teks}</li>
              ))}
            </ul>
          </div>
          <p className="text-xs" style={{ color: "rgba(255,255,255,.4)" }}>© 2026 SAMAQU. Semua hak cipta dilindungi.</p>
        </div>
      </div>

      <div className="flex-1 flex items-center justify-center px-6 pt-16 pb-12 lg:px-16 lg:py-12">
        <div className="w-full max-w-sm">
          <div className="lg:hidden text-center mb-8">
            <span className="text-3xl tracking-[0.2em] font-medium" style={{ fontFamily: SERIF, color: "var(--espresso)" }}>SAMAQU</span>
            <p className="text-[11px] tracking-[0.28em] uppercase mt-2" style={{ color: "var(--text-muted)" }}>Customer Account</p>
          </div>

          {selesai ? (
            <div className="text-center">
              <CheckCircle2 size={48} className="mx-auto mb-4 text-green-600" aria-hidden="true" />
              <h2 className="text-2xl font-medium mb-2" style={{ fontFamily: SERIF, color: "var(--espresso)" }}>Password sudah dibuat</h2>
              <p className="text-sm mb-6" style={{ color: "var(--text-muted)" }}>Masuk pakai nomor WhatsApp kamu dan password tadi.</p>
              <Link href={`/${locale}/akun/login`} className="block w-full py-3.5 rounded-xl text-sm font-semibold text-white" style={{ background: "var(--espresso)" }}>Masuk</Link>
            </div>
          ) : token === "" ? (
            <p className="text-sm text-center" style={{ color: "var(--espresso)" }}>Link tidak lengkap. Buka lagi link dari pesan WhatsApp SAMAQU.</p>
          ) : (
            <>
              <h2 className="text-2xl font-medium mb-2" style={{ fontFamily: SERIF, color: "var(--espresso)" }}>Buat password</h2>
              <p className="text-sm mb-6" style={{ color: "var(--text-muted)" }}>Satu kali saja. Setelah itu masuk pakai nomor WhatsApp kamu.</p>
              <form onSubmit={simpan} className="space-y-4">
                {field("Password baru", password, setPassword, "Minimal 6 karakter")}
                {field("Ulangi password", ulang, setUlang, "Ketik sekali lagi")}
                <label className="flex items-center gap-2 text-sm cursor-pointer" style={{ color: "var(--espresso)" }}>
                  <input type="checkbox" checked={lihat} onChange={(e) => setLihat(e.target.checked)} className="w-4 h-4 accent-black" />
                  Tampilkan password
                </label>
                <p className="text-xs" aria-live="polite" style={{ color: cukup && sama ? "#15803d" : "var(--text-muted)" }}>
                  {!cukup ? "Password minimal 6 karakter." : !ulang ? "Ulangi password di kolom kedua." : sama ? "Password cocok." : "Password belum sama."}
                </p>
                {error ? <p role="alert" className="rounded-xl px-4 py-3 text-[13px] bg-red-50 text-red-700 border border-red-200">{error}</p> : null}
                <button type="submit" disabled={loading} className="w-full py-3.5 rounded-xl text-sm font-semibold text-white disabled:opacity-60" style={{ background: "var(--espresso)", boxShadow: "0 4px 14px -4px rgba(0,0,0,.4)" }}>
                  {loading ? "Menyimpan…" : "Simpan password"}
                </button>
              </form>
              <ul className="lg:hidden mt-8 space-y-3 text-sm" style={{ color: "var(--text-muted)" }}>
                {MANFAAT.map(([Ikon, teks]) => (
                  <li key={teks} className="flex items-center gap-3"><Ikon size={18} aria-hidden="true" />{teks}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
