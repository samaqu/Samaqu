/**
 * Halaman Follow-up (tindak lanjut calon pelanggan) di panel admin.
 *
 * Memakai halaman yang SAMA dengan dashboard ops (`/ops/follow-up`) — bukan disalin — supaya daftar tugas,
 * filter, drawer hasil, dan aturan status berperilaku identik. Pola yang sama dengan halaman Leads dan Transaksi.
 *
 * Dibungkus `.ops-root` + `ops.css` karena halaman ops memakai token & font tema ops. React Query dan Toaster
 * sudah disediakan `PanelShell`.
 */
import "@/app/(internal)/ops/ops.css";
import OpsFollowUp from "@/app/(internal)/ops/follow-up/page";

export default function PanelFollowUpPage() {
  return (
    <div className="ops-root panel-ops">
      <OpsFollowUp />
    </div>
  );
}
