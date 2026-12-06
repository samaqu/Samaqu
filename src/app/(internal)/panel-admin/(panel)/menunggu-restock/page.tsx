/** Daftar customer yang menunggu barang ready lagi (diisi bot atau admin). Gaya mengikuti halaman Follow-up. */
import "@/app/(internal)/ops/ops.css";
import RestockPanelView from "@/components/ops/restock/RestockPanelView";

export default function PanelRestockPage() {
  return (
    <div className="ops-root panel-ops">
      <RestockPanelView />
    </div>
  );
}
