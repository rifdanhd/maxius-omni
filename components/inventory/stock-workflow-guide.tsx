import Link from "next/link";
import { ArrowRight } from "lucide-react";

const steps = [
  { id: "connect", title: "Hubungkan barang", href: "/products/mapping", description: "Cocokkan barang, warna, ukuran, dan isi paket di tiap toko." },
  { id: "count", title: "Hitung stok gudang", href: "/inventory/opname", description: "Periksa jumlah barang fisik sebelum menjadikannya acuan stok." },
  { id: "settings", title: "Tinjau izin pengiriman", href: "/inventory/settings#stock-delivery", description: "Periksa stok awal, toko tujuan, dan antrean sebelum mengizinkan pengiriman." },
  { id: "verify", title: "Periksa hasil di toko", href: "/inventory", description: "Buka rincian satu barang dan periksa status pembaruan di setiap toko." },
] as const;

export function StockWorkflowGuide({ current }: { current: typeof steps[number]["id"] }) {
  const step = steps.find((item) => item.id === current)!;

  return (
    <section aria-label="Panduan stok antar toko" className="rounded-xl border border-primary/20 bg-primary/[0.03] p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Mulai dari barang yang sama, lalu pastikan stoknya</h2>
      </div>
      <nav aria-label="Langkah pengaturan stok" className="mt-4">
        <ol className="grid grid-cols-2 gap-2 xl:grid-cols-4">
          {steps.map((item, index) => (
            <li key={item.id} className="min-w-0">
              <Link href={item.href} aria-current={current === item.id ? "step" : undefined}
                className={`flex h-full min-h-14 items-start gap-2 rounded-lg border p-2 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:gap-3 sm:p-3 ${current === item.id ? "border-primary/30 bg-background" : "border-transparent"}`}>
                <span aria-hidden="true" className={`flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${current === item.id ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>{index + 1}</span>
                <span className="min-w-0"><span className="block text-xs font-medium sm:text-sm">{item.title}</span><span className="mt-1 hidden text-xs leading-relaxed text-muted-foreground sm:block">{item.description}</span></span>
              </Link>
            </li>
          ))}
        </ol>
      </nav>
      <p className="mt-3 flex items-start gap-2 text-xs leading-relaxed text-muted-foreground"><ArrowRight aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" /><span><strong className="font-medium text-foreground">Di halaman ini: </strong>{step.description}</span></p>
    </section>
  );
}
