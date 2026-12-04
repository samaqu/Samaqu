"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

async function api(method, body) {
  const { data } = await supabase.auth.getSession();
  const res = await fetch("/api/ops/preorder/reminder", {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session?.access_token || ""}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(json?.error || "Gagal");
  return json;
}

/** Pengaturan pengingat deadline ke WA tim produksi (menu Pre-Order). */
export default function PreorderReminderCard() {
  const [form, setForm] = useState(null);
  const [saved, setSaved] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    api("GET")
      .then((s) => {
        setForm(s);
        setSaved(s.numbers);
      })
      .catch((e) => setMsg(e.message));
  }, []);

  async function run(action) {
    setBusy(true);
    setMsg("");
    try {
      if (action === "test") {
        if (!window.confirm(`Kirim pesan tes ke ${saved}?`)) return;
        const r = await api("POST", { action });
        setMsg(`Pesan tes terkirim (${r.count} pre-order menunggu stok).`);
      } else {
        const s = await api("POST", { action: "save", enabled: form.enabled, numbers: form.numbers });
        setForm(s);
        setSaved(s.numbers);
        setMsg("Tersimpan.");
      }
    } catch (e) {
      setMsg(e.message);
    } finally {
      setBusy(false);
    }
  }

  const btn = "rounded-xl px-4 py-2.5 text-sm font-bold disabled:opacity-50";
  return (
    <details className="mb-3 rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 dark:border-slate-800 dark:bg-[#1a1d28] dark:text-white">
      <summary className="cursor-pointer text-sm font-black">
        Pengingat deadline ke tim produksi
        {form ? (
          <span className={`ml-2 rounded-full px-2 py-0.5 text-[11px] ${form.enabled ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>
            {form.enabled ? "Nyala" : "Mati"}
          </span>
        ) : null}
      </summary>
      <p className="mt-2 text-xs text-slate-500">
        WA otomatis jam 08.00: 3 hari sebelum, 1 hari sebelum, hari deadline, lalu tiap hari selama terlambat. Hanya pre-order yang masih menunggu stok.
      </p>
      {form && !form.ready ? (
        <p className="mt-2 text-xs font-bold text-red-600">Tabel pengaturan belum dibuat di database.</p>
      ) : null}
      {form ? (
        <>
          <label className="mt-3 block text-xs font-bold">
            Nomor WA tim produksi (pisahkan dengan koma)
            <input
              value={form.numbers}
              inputMode="tel"
              onChange={(e) => setForm({ ...form, numbers: e.target.value })}
              placeholder="0812xxxx, 0857xxxx"
              className="mt-1 block w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-normal dark:border-slate-700 dark:bg-slate-900"
            />
          </label>
          <label className="mt-3 flex items-center gap-2 text-sm font-semibold">
            <input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
            Nyalakan pengingat
          </label>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" disabled={busy || !form.ready} onClick={() => run("save")} className={`${btn} bg-slate-900 text-white dark:bg-white dark:text-slate-900`}>
              Simpan
            </button>
            <button type="button" disabled={busy || !saved} onClick={() => run("test")} className={`${btn} border border-slate-200 dark:border-slate-700`}>
              Tes kirim
            </button>
          </div>
        </>
      ) : null}
      {msg ? <p className="mt-2 text-xs font-semibold">{msg}</p> : null}
    </details>
  );
}
