"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { useToast } from "@/components/ops/ui/use-toast";

/** Nomor customer + tombol salin, dipakai kartu Follow-up dan Follow-up Agent. Tidak dicatat sebagai aktivitas follow-up. */
export default function CopyNomor({ nomor }: { nomor: string }) {
  const { toast } = useToast();
  const [tersalin, setTersalin] = useState(false);

  const salin = async () => {
    try {
      await navigator.clipboard.writeText(nomor);
    } catch {
      toast({ title: "Nomor gagal disalin", description: "Izin clipboard ditolak browser. Blok nomornya lalu salin manual.", variant: "destructive" });
      return;
    }
    setTersalin(true);
    setTimeout(() => setTersalin(false), 2000);
    toast({ title: "Nomor disalin", description: nomor, variant: "success" });
  };

  return (
    <div className="flex items-center gap-1.5">
      <p className="break-all text-lg font-black leading-tight" style={{ color: "#16293a" }}>{nomor}</p>
      <button
        type="button"
        onClick={() => void salin()}
        aria-label={`Salin nomor ${nomor}`}
        title="Salin nomor"
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition hover:bg-slate-200 active:scale-95"
        style={{ color: tersalin ? "#1f8a5b" : "#3d5566" }}
      >
        {tersalin ? <Check size={16} /> : <Copy size={16} />}
      </button>
    </div>
  );
}
