import type { RsStatus } from "@/lib/reseller/format";

/** Badge status mutasi untuk sisi admin (warna mengikuti tone helper). */
const TONE: Record<RsStatus["tone"], string> = {
  ok: "aman",
  warn: "menipis",
  err: "habis",
  muted: "biasa",
};

export default function MutationBadge({ status }: { status: RsStatus | null | undefined }) {
  if (!status) return null;
  return (
    <span className={`pd-cip ${TONE[status.tone]}`}>
      {status.label}
    </span>
  );
}
