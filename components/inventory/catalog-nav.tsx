import Link from "next/link";
import { Boxes, Box, Link2, Images, Tags, Copy, Store, Warehouse, History, Settings2, ClipboardList, Truck, type LucideIcon } from "lucide-react";

const sections: { title: string; links: [string, string, LucideIcon][] }[] = [
  { title: "Katalog pusat", links: [
    ["/products", "Produk Master", Box], ["/products/mapping", "Hubungkan Produk", Link2],
    ["/products/prices", "Harga", Tags], ["/products/images", "Gambar", Images], ["/products/copy", "Salin produk", Copy],
  ] },
  { title: "Marketplace", links: [
    ["/products/marketplace/shopee", "Shopee", Store], ["/products/marketplace/tiktok", "TikTok Shop", Store],
  ] },
  { title: "Inventori", links: [
    ["/wms/warehouse", "Gudang Utama", Warehouse], ["/inventory", "Stok varian", Boxes], ["/inventory/mismatch", "Pengiriman stok", Truck],
    ["/inventory/opname", "Hitung stok", ClipboardList], ["/inventory/history", "Riwayat", History],
    ["/inventory/settings", "Pengaturan", Settings2],
  ] },
];

export function CatalogNav({ current }: { current: string }) {
  const section = sections.find(group => group.links.some(([href]) => href === current));
  if (!section) return null;
  return <nav aria-label={section.title} className="mb-4 flex min-w-0 flex-wrap items-center gap-x-5 gap-y-2 rounded-2xl bg-[#20252e] px-3 py-3 text-white shadow-sm sm:px-4">
    <div className="flex items-center gap-2 pl-1 text-xs font-bold uppercase tracking-widest">
      <Boxes size={19} className="text-orange-300" aria-hidden="true" />{section.title}
    </div>
    <div className="flex min-w-0 flex-wrap gap-1">
      {section.links.map(([href,label,Icon]) => <Link key={href} href={href} prefetch={false}
        aria-current={current === href ? "page" : undefined}
        className="inline-flex min-h-10 items-center gap-2 rounded-xl px-3 text-xs font-semibold text-slate-200 transition-colors hover:bg-white/10 focus-visible:outline-2 aria-[current=page]:bg-white aria-[current=page]:text-[#a53811] sm:text-sm">
        <Icon size={16} aria-hidden="true" />{label}
      </Link>)}
    </div>
  </nav>;
}
