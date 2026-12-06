"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Bell } from "lucide-react";
import { opsGet } from "@/app/(internal)/panel-admin/panel-api";

/** Ringkasan daftar tunggu restock (bot mencatat otomatis). Menaut ke halaman Menunggu Restock. */
export default function RestockCard() {
  const [stat, setStat] = useState<{ menunggu: number; siap: number; bot: number } | null>(null);

  useEffect(() => {
    let alive = true;
    opsGet("/api/ops/restock")
      .then((json: any) => {
        if (!alive) return;
        const rows = ((json?.rows || []) as any[]).filter((r) => r.status === "menunggu");
        setStat({ menunggu: rows.length, siap: rows.filter((r) => (r.stok ?? 0) > 0).length, bot: rows.filter((r) => r.sumber === "bot").length });
      })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  if (!stat) return null;
  const tone = "#b7791f";
  return (
    <Link href="/panel-admin/menunggu-restock" className="block rounded-2xl border bg-white p-4 shadow-sm transition-shadow hover:shadow-md" style={{ borderColor: "#e3ebf1" }}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-bold uppercase tracking-wider" style={{ color: "#7c93a6" }}>Menunggu restock</p>
        <span className="flex h-8 w-8 items-center justify-center rounded-lg" style={{ background: `${tone}14`, color: tone }}><Bell size={16} /></span>
      </div>
      <p className="mt-2 text-2xl font-black tabular-nums" style={{ color: "#2a1a22" }}>{stat.menunggu} <span className="text-sm font-bold">customer</span></p>
      <p className="mt-1 text-[11px] font-semibold" style={{ color: "#8a7d83" }}>
        {stat.siap > 0 ? `${stat.siap} sudah ada stoknya, siap dikabari` : "Dikabari otomatis begitu stok masuk"} · {stat.bot} dicatat bot
      </p>
    </Link>
  );
}
