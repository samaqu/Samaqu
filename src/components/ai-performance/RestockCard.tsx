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
  return (
    <Link href="/panel-admin/menunggu-restock" className="aip-kartu">
      <div className="baris">
        <span className="nama">Menunggu restock</span>
        <span className="ikon"><Bell size={18} aria-hidden="true" /></span>
      </div>
      <strong className="angka">{stat.menunggu}</strong>
      <p className="ket">{stat.siap > 0 ? <><b>{stat.siap} sudah ada stoknya</b>, siap dikabari</> : "Customer dikabari begitu stok masuk"}</p>
    </Link>
  );
}
