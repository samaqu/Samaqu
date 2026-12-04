/** Data Pelanggan di panel admin — halaman yang SAMA dengan `/ops/pelanggan`, bukan salinan. */
import "@/app/(internal)/ops/ops.css";
import OpsPelanggan from "@/app/(internal)/ops/pelanggan/page";

export default function PanelPelangganPage() {
  return (
    <div className="ops-root panel-ops">
      <OpsPelanggan />
    </div>
  );
}
