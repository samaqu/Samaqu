"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { startVisiblePolling } from "@/lib/visible-poll";
import type { PesanMenunggu } from "@/lib/bot-belum-dijawab";

const POLL_MS = 2 * 60 * 1000;

/** Customer yang belum dijawab bot, untuk lonceng panel admin. `gagal` = daftar tidak terbaca, jangan dianggap kosong. */
export function useBelumDijawab(enabled: boolean) {
  const [items, setItems] = useState<PesanMenunggu[]>([]);
  const [gagal, setGagal] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) return;
      const res = await fetch("/api/ops/belum-dijawab", {
        cache: "no-store",
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setItems((await res.json()).items);
      setGagal(false);
    } catch {
      setGagal(true);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void refresh();
    return startVisiblePolling(() => { void refresh(); }, POLL_MS);
  }, [enabled, refresh]);

  return { items, gagal, refresh };
}
