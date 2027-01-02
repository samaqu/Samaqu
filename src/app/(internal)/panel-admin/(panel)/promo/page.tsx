/**
 * Menu "Promo" di panel-admin. Tampilannya khusus panel (`PromoPanelView`); data dan cara simpannya
 * memakai hook yang sama dengan /admin/promo supaya pengaturan tidak pernah berbeda.
 */
import "@/app/(internal)/ops/ops.css";
import PromoPanelView from "@/components/admin/promo-panel/PromoPanelView";

export default function PanelAdminPromoPage() {
  return (
    <div className="ops-root panel-ops">
      <PromoPanelView />
    </div>
  );
}
