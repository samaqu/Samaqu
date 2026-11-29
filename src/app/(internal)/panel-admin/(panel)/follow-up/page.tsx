/**
 * Halaman Follow-up (tindak lanjut calon pelanggan) di panel admin.
 *
 * Tampilan BARU untuk panel (`FollowUpPanelView`: HP dulu, satu layar, bahasa sehari-hari), tetapi memakai API dan
 * aturan status yang SAMA dengan halaman Office (`/api/ops/followups`). Halaman Office tidak diubah.
 *
 * Dibungkus `.ops-root` + `ops.css` karena komponen ops memakai token & font tema ops. React Query dan Toaster
 * sudah disediakan `PanelShell`.
 */
import "@/app/(internal)/ops/ops.css";
import FollowUpPanelView from "@/components/ops/followup/FollowUpPanelView";

export default function PanelFollowUpPage() {
  return (
    <div className="ops-root panel-ops">
      <FollowUpPanelView />
    </div>
  );
}
