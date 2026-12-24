"use client";

/** Pencarian katalog versi HP (< md): kolom cari dengan "Tanya AI" di dalamnya, dan tombol filter di sampingnya. */

import { Search, SlidersHorizontal, X } from "lucide-react";
import TombolChatHp from "@/components/chat/TombolChatHp";
import { RobotIcon } from "@/components/chat/shared";
import { useSafeTranslations } from "@/lib/safe-i18n";

export default function CariHp({ value, onChange, jumlahFilter, onFilter }: { value: string; onChange: (v: string) => void; jumlahFilter: number; onFilter: () => void }) {
  const t = useSafeTranslations("katalog");
  return (
    <div className="md:hidden flex items-center gap-2.5 mb-3">
      <label className="flex flex-1 min-w-0 items-center gap-2.5 h-[52px] rounded-2xl bg-white pl-4 pr-1.5 transition-colors duration-200 border border-black/10 focus-within:border-black">
        <Search size={20} strokeWidth={1.9} className="shrink-0" aria-hidden />
        {/* 16px: di bawah itu iPhone memperbesar layar saat kolom disentuh. */}
        <input
          type="text"
          inputMode="search"
          enterKeyHint="search"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={t("searchHp")}
          aria-label={t("searchHp")}
          className="flex-1 min-w-0 bg-transparent outline-none font-ui text-[16px] text-black placeholder:text-[15px] placeholder:text-[#6b6b6b]"
        />
        {value ? (
          <button type="button" onClick={() => onChange("")} aria-label={t("clearAll")} className="grid shrink-0 place-items-center w-10 h-10 rounded-full">
            <X size={18} aria-hidden />
          </button>
        ) : (
          <TombolChatHp className="shrink-0 h-10 gap-1.5 rounded-xl pl-2.5 pr-3 text-[13px] font-semibold whitespace-nowrap" style={{ background: "#111", color: "#fff" }}>
            <RobotIcon size={17} />
            {t("askAi")}
          </TombolChatHp>
        )}
      </label>
      <button type="button" onClick={onFilter} aria-label={t("filter")} className="relative grid shrink-0 place-items-center w-[52px] h-[52px] rounded-2xl bg-white border border-black/10">
        <SlidersHorizontal size={20} strokeWidth={1.9} aria-hidden />
        {jumlahFilter > 0 && (
          <span className="absolute -top-1.5 -right-1.5 grid place-items-center min-w-5 h-5 px-1 rounded-full text-[11px] font-ui font-semibold" style={{ background: "#111", color: "#fff" }}>{jumlahFilter}</span>
        )}
      </button>
    </div>
  );
}
