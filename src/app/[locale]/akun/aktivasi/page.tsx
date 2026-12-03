"use client";

/** Buat password pertama kali dari tautan WhatsApp. Menyimpan lewat langkah 3 reset password yang sudah ada. */
import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import AuthHeader from "@/components/akun/AuthHeader";

const INPUT = "w-full rounded-xl px-4 py-3.5 text-base outline-none focus:ring-2 focus:ring-black bg-white text-black border border-black/15";

export default function AktivasiPage() {
  const locale = (useParams()?.locale as string) || "id";
  const [token, setToken] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [ulang, setUlang] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [selesai, setSelesai] = useState(false);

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

  return (
    <section className="min-h-screen flex items-center justify-center px-6 pt-20 pb-12" style={{ background: "#f0f2f5" }}>
      <AuthHeader title="Buat Password" />
      <div className="w-full max-w-sm rounded-2xl bg-white p-6 text-black border border-black/10">
        {selesai ? (
          <>
            <h2 className="text-xl font-semibold mb-2">Password sudah dibuat</h2>
            <p className="text-sm mb-5">Masuk pakai nomor WhatsApp kamu dan password tadi.</p>
            <Link href={`/${locale}/akun/login`} className="block text-center w-full py-3.5 rounded-xl text-sm font-semibold text-white bg-black">Masuk</Link>
          </>
        ) : token === "" ? (
          <p className="text-sm">Link tidak lengkap. Buka lagi link dari pesan WhatsApp SAMAQU.</p>
        ) : (
          <form onSubmit={simpan} className="space-y-4">
            <p className="text-sm">Akun SAMAQU kamu sudah disiapkan. Buat password untuk melihat pesanan.</p>
            <label className="block text-sm font-medium">
              Password baru
              <input type="password" className={`${INPUT} mt-1.5`} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" placeholder="Minimal 6 karakter" required />
            </label>
            <label className="block text-sm font-medium">
              Ulangi password
              <input type="password" className={`${INPUT} mt-1.5`} value={ulang} onChange={(e) => setUlang(e.target.value)} autoComplete="new-password" required />
            </label>
            {error ? <p role="alert" className="rounded-xl px-4 py-3 text-[13px] bg-red-50 text-red-700 border border-red-200">{error}</p> : null}
            <button type="submit" disabled={loading} className="w-full py-3.5 rounded-xl text-sm font-semibold text-white bg-black disabled:opacity-60">
              {loading ? "Menyimpan…" : "Simpan password"}
            </button>
          </form>
        )}
      </div>
    </section>
  );
}
