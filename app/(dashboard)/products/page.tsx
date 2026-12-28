"use client";

import { CatalogNav } from "@/components/inventory/catalog-nav";

import { ErrorFeedback, FormError } from "@/components/ui/feedback";
import { StatusBadge } from "@/components/ui/status-badge";
import { VariantThumbnail } from "@/components/ui/variant-thumbnail";
import { notify } from "@/components/ui/notify";
import { useEffect, useMemo, useRef, useState, Fragment, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { authFetch } from "@/lib/utils/api-client";
import { stockLevel, effectiveStock } from "@/lib/services/stock-level.policy";
import { productStockSummary } from "@/lib/services/product-stock.policy";
import {
  ChevronDown,
  ChevronRight,
  Search,
  Info,
  Eye,
  Pencil,
  Image as ImageIcon,
  Plus,
  Store,
  PackagePlus,
  FileUp,
  X,
  Loader2,
  Trash2,
  Download,
  FileSpreadsheet,
} from "lucide-react";

type Mapping = {
  id: string;
  channelSku: string;
  sellerSku?: string | null;
  account: { id: string; platform: string; label: string } | null;
};

type Variant = {
  id: string;
  sku: string;
  stock: number;
  safetyStock: number;
  minStock: number | null;
  name?: string | null;
  price?: number | null;
  /** Foto varian dari listing marketplace (opsional). */
  imageUrl?: string | null;
  /** Atribut varian di marketplace (mis. "Biru, 10 Buah"). */
  attributes?: string[];
  /** Cover MasterProduct untuk fallback thumbnail (opsional). */
  masterImageUrl?: string | null;
  mappings: Mapping[];
};

type Product = {
  id: string;
  name: string;
  description?: string | null;
  threshold: number;
  imageUrl: string | null;
  status?: string;
  isActive: boolean;
  importedFrom?: string | null;
  category?: string | null;
  variants: Variant[];
  type?: "single" | "bundle";
  bundleItems?: Array<{
    id: string;
    qty: number;
    variant: { id: string; sku: string; stock: number; safetyStock: number; masterProduct: { id: string; name: string } };
  }>;
};

type StockLevel = "ok" | "low" | "out";

// Level stok memakai definisi tunggal stockLevel() (stock-level.policy) —
// sama dengan halaman Stok Varian, /api/stock-alerts, & ringkasan dashboard.
function level(v: Variant, threshold: number): StockLevel {
  return stockLevel(v.stock, v.safetyStock, v.minStock, threshold);
}

function isBundle(p: Product): boolean {
  return p.type === "bundle";
}

const SORT_OPTIONS = [
  { id: "name_asc", label: "Nama: A-Z" },
  { id: "name_desc", label: "Nama: Z-A" },
  { id: "stock_desc", label: "Stok: Terbanyak" },
  { id: "stock_asc", label: "Stok: Tersedikit" },
  { id: "links_desc", label: "Produk Terkait Terbanyak" },
];

const stockMeta: Record<StockLevel, { label: string; cls: string; dot: string }> = {
  ok: { label: "Stok Aman", cls: "bg-muted text-foreground", dot: "bg-muted-foreground" },
  low: { label: "Stok Menipis", cls: "bg-muted text-foreground", dot: "bg-muted-foreground" },
  out: { label: "Stok Habis", cls: "bg-muted text-foreground", dot: "bg-muted-foreground" },
};

type TabId = "semua_produk" | "produk_satuan" | "produk_bundle";

export default function MasterProductsPage() {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<TabId>("semua_produk");
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<{ all: number; single: number; bundle: number } | null>(null);
  const [categories, setCategories] = useState<string[]>([]);
  const [stores, setStores] = useState<{ id: string; label: string; platform: string }[]>([]);
  const [reloadToken, setReloadToken] = useState(0);


  const [q, setQ] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [sort, setSort] = useState(SORT_OPTIONS[0]);
  const [sortOpen, setSortOpen] = useState(false);
  const [filterLevel, setFilterLevel] = useState<"all" | "low" | "out">("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [platformFilter, setPlatformFilter] = useState("all");
  const [storeFilter, setStoreFilter] = useState("all");
  const [urlReady, setUrlReady] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);

  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Set<string>>(new Set());

  // Atur menu per baris (satu dibuka dalam satu waktu)
  const [aturFor, setAturFor] = useState<string | null>(null);
  const aturRefs = useRef<Map<string, HTMLDivElement | null>>(new Map());
  const sortRef = useRef<HTMLDivElement>(null);
  const filterRef = useRef<HTMLDivElement>(null);
  const addRef = useRef<HTMLDivElement>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [bundleOpen, setBundleOpen] = useState(false);
  const [showInactive, setShowInactive] = useState(false);
  const [confirmProduct, setConfirmProduct] = useState<Product | null>(null);
  const [togglingActive, setTogglingActive] = useState(false);
  const [skuProduct, setSkuProduct] = useState<Product | null>(null);
  const [productModal, setProductModal] = useState<Product | null | undefined>(undefined);
  const [importOpen, setImportOpen] = useState(false);
  const [priceProduct, setPriceProduct] = useState<Product | null>(null);



  const PAGE_SIZE = 25;

  // URL fetch halaman ini: kedua mode server-side (pagination + filter).
  const productsUrl = () => {
    const params = new URLSearchParams();
    params.set("page", String(page));
    params.set("pageSize", String(PAGE_SIZE));
    if (q.trim()) params.set("q", q.trim());
    if (activeTab === "produk_satuan") params.set("tab", "single");
    if (activeTab === "produk_bundle") params.set("tab", "bundle");
    if (filterLevel !== "all") params.set("level", filterLevel);
    if (categoryFilter !== "all") params.set("category", categoryFilter);
    if (platformFilter !== "all") params.set("platform", platformFilter);
    if (storeFilter !== "all") params.set("store", storeFilter);
    params.set("sort", sort.id);
    if (showInactive) params.set("includeInactive", "true");
    return `/api/products?${params.toString()}`;
  };

  async function load(): Promise<boolean> {
    const res = await authFetch(productsUrl(), {
      headers: { },
    });
    if (!res.ok) throw new Error(`Gagal memuat produk (${res.status})`);
    const data = await res.json();
    // Jika halaman melewati batas (mis. item habis setelah nonaktif),
    // kembali ke halaman 1 supaya tabel tidak kosong.
    if (page > 1 && (data.products ?? []).length === 0) {
      applyPage(1);
      return true;
    }
    setProducts(data.products ?? []);
    setTotal(data.total ?? 0);
    setCounts(data.counts ?? null);
    setCategories(data.facets?.categories ?? []);
    setStores(data.facets?.stores ?? []);
    setError(null);
    return true;
  }

  useEffect(() => {
    if (!urlReady) return;
    let cancelled = false;
    (async () => {
      try {
        const ok = await load();
        if (ok && !cancelled) setLoading(false);
      } catch (e) {
        console.error(e);
        if (!cancelled) {
          setError("Terjadi kesalahan saat memuat produk.");
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlReady, reloadToken, page, q, activeTab, filterLevel, categoryFilter, platformFilter, storeFilter, sort, showInactive]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const params = new URLSearchParams(window.location.search);
      const tab = params.get("tab") as TabId | null;
      const stock = params.get("stock") as "all" | "low" | "out" | null;
      const selectedSort = SORT_OPTIONS.find((option) => option.id === params.get("sort"));
      if (tab && ["semua_produk", "produk_satuan", "produk_bundle"].includes(tab)) setActiveTab(tab);
      if (stock && ["all", "low", "out"].includes(stock)) setFilterLevel(stock);
      if (selectedSort) setSort(selectedSort);
      const initialQ = params.get("q") ?? "";
      setQ(initialQ);
      setSearchInput(initialQ);
      setCategoryFilter(params.get("category") ?? "all");
      setPlatformFilter(params.get("platform") ?? "all");
      setStoreFilter(params.get("store") ?? "all");
      setShowInactive(params.get("inactive") === "1");
      setUrlReady(true);
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (!urlReady) return;
    const params = new URLSearchParams();
    if (q.trim()) params.set("q", q.trim());
    if (activeTab !== "semua_produk") params.set("tab", activeTab);
    if (filterLevel !== "all") params.set("stock", filterLevel);
    if (categoryFilter !== "all") params.set("category", categoryFilter);
    if (platformFilter !== "all") params.set("platform", platformFilter);
    if (storeFilter !== "all") params.set("store", storeFilter);
    if (sort.id !== SORT_OPTIONS[0].id) params.set("sort", sort.id);
    if (showInactive) params.set("inactive", "1");
    const query = params.toString();
    window.history.replaceState(null, "", query ? `${window.location.pathname}?${query}` : window.location.pathname);
  }, [activeTab, categoryFilter, filterLevel, platformFilter, q, showInactive, sort.id, storeFilter, urlReady]);

  async function refreshProducts() {
    // Refetch halaman aktif via token (fetch effect di atas yang eksekusi).
    setReloadToken((t) => t + 1);
  }

  async function downloadCatalog() {
    try {
      const res = await authFetch("/api/products/export");
      if (!res.ok) throw new Error("Katalog belum dapat diunduh.");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a"); link.href = url; link.download = "katalog-pusat.xlsx"; link.click(); URL.revokeObjectURL(url);
      notify("success", "Katalog pusat berhasil diunduh.");
    } catch (e) { notify("error", e instanceof Error ? e.message : "Gagal mengunduh katalog."); }
  }

  async function setProductActive(product: Product, active: boolean) {
    setTogglingActive(true);
    try {
      const res = await authFetch(`/api/products/${product.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: active }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error ?? "Gagal mengubah status produk.");
      setConfirmProduct(null);
      notify("success", active ? `Produk "${product.name}" diaktifkan kembali.` : `Produk "${product.name}" dinonaktifkan. Data & riwayat tetap tersimpan.`);
      await refreshProducts();
    } catch (e) {
      notify("error", e instanceof Error ? e.message : "Gagal mengubah status produk.");
    } finally {
      setTogglingActive(false);
    }
  }

  async function updateImage(product: Product) {
    const current = product.imageUrl ?? "";
    const url = window.prompt("URL gambar produk (kosongkan untuk menghapus):", current);
    if (url === null) return;
    const imageUrl = url.trim();

    try {
      const res = await authFetch(`/api/products/${product.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imageUrl: imageUrl || null }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        notify("error", data?.error ?? "Gagal menyimpan gambar.");
        return;
      }
      setAturFor(null);
      await refreshProducts();
    } catch (e) {
      console.error(e);
      notify("error", "Terjadi kesalahan saat menyimpan gambar.");
    }
  }

  // Tutup "Atur" dan "Urutkan" saat klik di luar
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      const target = e.target as Node;
      const insideAtur = Array.from(aturRefs.current.values()).some(
        (el) => el && el.contains(target)
      );
      if (!insideAtur) setAturFor(null);
      if (!(sortRef.current && sortRef.current.contains(target))) setSortOpen(false);
      if (!(filterRef.current && filterRef.current.contains(target))) setFilterOpen(false);
      if (!(addRef.current && addRef.current.contains(target))) setAddOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      setQ(searchInput);
      // Filter berubah → kembali ke halaman 1 & reset seleksi (sama dgn switchTab).
      setSelected(new Set());
      setExpanded(new Set());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  // Reset seleksi saat pindah tab, supaya "N Dipilih" tidak menghitung
  // produk dari tab lain yang sedang tidak terlihat. Dilakukan di event
  // handler (bukan effect) agar lolos aturan react-hooks/set-state-in-effect.
  function applyPage(next: number) {
    setPage(next);
    setSelected(new Set());
    setExpanded(new Set());
  }

  function switchTab(id: TabId) {
    setActiveTab(id);
    setSelected(new Set());
    setExpanded(new Set());
    setPage(1);
  }

  const filtered = useMemo(() => {
    const query = q.trim().toLowerCase();
    let list = products;

    // Filter tab: Semua Produk tidak memfilter apa pun; Produk Satuan
    // menyembunyikan bundle; Produk Bundle hanya menampilkan bundle.
    if (activeTab === "produk_satuan") {
      list = list.filter((p) => !isBundle(p));
    } else if (activeTab === "produk_bundle") {
      list = list.filter((p) => isBundle(p));
    }

    if (query) {
      list = list.filter((p) => {
        const skus = p.variants.map((v) => v.sku.toLowerCase());
        const channelSkus = p.variants
          .flatMap((v) => v.mappings.map((m) => m.channelSku.toLowerCase()));
        return (
          p.name.toLowerCase().includes(query) ||
          skus.some((s) => s.includes(query)) ||
          channelSkus.some((s) => s.includes(query))
        );
      });
    }
    if (filterLevel === "low") {
      list = list.filter((p) => productStockSummary(p).level !== "ok");
    } else if (filterLevel === "out") {
      list = list.filter((p) => productStockSummary(p).level === "out");
    }
    if (categoryFilter !== "all") list = list.filter((p) => (p.category ?? "") === categoryFilter);
    if (platformFilter !== "all") {
      list = list.filter((p) => p.variants.some((v) => v.mappings.some((m) => m.account?.platform === platformFilter)));
    }
    if (storeFilter !== "all") {
      list = list.filter((p) => p.variants.some((v) => v.mappings.some((m) => m.account?.id === storeFilter)));
    }
    list = [...list].sort((a, b) => {
      const stockA = productStockSummary(a).stock;
      const stockB = productStockSummary(b).stock;
      const linksA = a.variants.reduce((s, v) => s + v.mappings.length, 0);
      const linksB = b.variants.reduce((s, v) => s + v.mappings.length, 0);
      switch (sort.id) {
        case "name_desc":
          return b.name.localeCompare(a.name);
        case "stock_desc":
          return stockB - stockA;
        case "stock_asc":
          return stockA - stockB;
        case "links_desc":
          return linksB - linksA;
        default:
          return a.name.localeCompare(b.name);
      }
    });
    return list;
  }, [products, q, sort, filterLevel, activeTab, categoryFilter, platformFilter, storeFilter]);

  const resetFilters = () => {
    setSearchInput("");
    setQ("");
    setFilterLevel("all");
    setCategoryFilter("all");
    setPlatformFilter("all");
    setStoreFilter("all");
    setSort(SORT_OPTIONS[0]);
    setShowInactive(false);
    switchTab("semua_produk");
    setPage(1);
  };

  const maxPage = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const tabs: { id: TabId; label: string; count: number }[] = [
    { id: "semua_produk", label: "Semua Produk", count: counts ? counts.all : products.length },
    {
      id: "produk_satuan",
      label: "Produk Satuan",
      count: counts ? counts.single : 0,
    },
    {
      id: "produk_bundle",
      label: "Produk Bundle",
      count: counts ? counts.bundle : 0,
    },
  ];

  const toggleExpand = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const visibleVariants = filtered.flatMap(p => p.variants);
  const openAll = filtered.length > 0 && filtered.every(p => expanded.has(p.id));
  const allVisibleSelected =
    filtered.length > 0 && filtered.every((p) => selected.has(p.id));

  const toggleAll = () =>
    setSelected((prev) => {
      if (allVisibleSelected) {
        const next = new Set(prev);
        filtered.forEach((p) => next.delete(p.id));
        return next;
      }
      const next = new Set(prev);
      filtered.forEach((p) => next.add(p.id));
      return next;
    });

  const storeCount = (p: Product) =>
    new Set(p.variants.flatMap((v) => v.mappings.map((m) => m.account?.id))).size;

  const totalLinks = (p: Product) =>
    p.variants.reduce((s, v) => s + v.mappings.length, 0);

  const priceRange = (p: Product) => {
    const prices = p.variants.map((v) => v.price).filter((v): v is number => typeof v === "number");
    if (!prices.length) return "-";
    const min = Math.min(...prices).toLocaleString("id-ID");
    const max = Math.max(...prices).toLocaleString("id-ID");
    return min === max ? `Rp ${min}` : `Rp ${min} – ${max}`;
  };

  return (
    <div className="p-4 md:p-8">
      <CatalogNav current="/products" />
      <div className="bg-card border border-border rounded-2xl shadow-sm">
        {/* Header Title */}
        <div className="px-4 sm:px-6 py-5 rounded-t-2xl bg-gradient-to-r from-primary/10 via-card to-card border-b border-border flex items-center justify-between flex-wrap gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-bold tracking-tight text-foreground">Produk Master</h1>
              <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-[11px] font-semibold text-foreground">Data produk utama</span>
            </div>
            <p className="mt-1 text-sm text-muted-foreground max-w-2xl">
              Kelola produk, SKU dan hubungan toko. Untuk mengatur jumlah stok, buka <a className="font-semibold underline" href="/inventory">Stok Varian</a>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button onClick={() => void downloadCatalog()} className="flex items-center gap-2 rounded-md border border-border bg-card px-4 py-2 text-sm font-medium text-foreground hover:bg-muted">
              <Download size={16} /> Unduh katalog <ChevronDown size={16} />
            </button>
            <div className="relative" ref={addRef}>
              <button
                onClick={() => setAddOpen((v) => !v)}
                className="flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary transition-colors"
              >
                <Plus size={16} /> Tambah Produk Baru <ChevronDown size={16} />
              </button>
              {addOpen && (
                <div className="absolute max-w-[calc(100vw-2rem)] right-0 top-full mt-1 w-72 bg-card border border-border rounded-xl shadow-xl z-30 py-1.5">
                  <button
                    onClick={() => { setAddOpen(false); setProductModal(null); }}
                    className="w-full flex items-start gap-3 px-4 py-2.5 text-left hover:bg-muted"
                  >
                    <Plus size={16} className="mt-0.5 shrink-0 text-muted-foreground" />
                    <span>
                      <span className="block text-sm font-semibold text-foreground">
                        Tambah Produk Baru{" "}
                        <span className="ml-1 px-1.5 py-0.5 rounded-full bg-muted text-muted-foreground text-[10px] font-bold">
                        </span>
                      </span>
                      <span className="block text-[11px] text-muted-foreground">Buat SKU otomatis dari warna dan ukuran</span>
                    </span>
                  </button>
                  <button
                    onClick={() => {
                      setAddOpen(false);
                      router.push("/products/marketplace/tiktok");
                    }}
                    className="w-full flex items-start gap-3 px-4 py-2.5 text-left hover:bg-muted"
                  >
                    <Store size={16} className="mt-0.5 shrink-0 text-muted-foreground" />
                    <span>
                      <span className="block text-sm font-semibold text-foreground">Tambah dari TikTok Shop</span>
                      <span className="block text-[11px] text-muted-foreground">Hubungkan produk TikTok Shop yang belum masuk katalog pusat</span>
                    </span>
                  </button>
                  <button
                    onClick={() => {
                      setAddOpen(false);
                      setBundleOpen(true);
                    }}
                    className="w-full flex items-start gap-3 px-4 py-2.5 text-left hover:bg-muted"
                  >
                    <PackagePlus size={16} className="mt-0.5 shrink-0 text-muted-foreground" />
                    <span>
                      <span className="block text-sm font-semibold text-foreground">Tambah Produk Bundle</span>
                      <span className="block text-[11px] text-muted-foreground">Gabungan beberapa varian dalam satu SKU</span>
                    </span>
                  </button>
                  <button
                    onClick={() => { setAddOpen(false); setImportOpen(true); }}
                    className="w-full flex items-start gap-3 px-4 py-2.5 text-left hover:bg-muted"
                  >
                    <FileUp size={16} className="mt-0.5 shrink-0 text-muted-foreground" />
                    <span>
                      <span className="block text-sm font-semibold text-foreground">
                        Unggah dari Excel{" "}
                        <span className="ml-1 px-1.5 py-0.5 rounded-full bg-muted text-muted-foreground text-[10px] font-bold">
                        </span>
                      </span>
                      <span className="block text-[11px] text-muted-foreground">Import banyak produk sekaligus</span>
                    </span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        <section aria-label="Ringkasan katalog" className="grid grid-cols-2 gap-2 border-b border-border p-3 sm:gap-3 sm:p-5 lg:grid-cols-4">
          {[
            ["Produk dalam hasil", total],
            ["Varian di halaman ini", visibleVariants.length],
            ["Varian tanpa toko di halaman ini", visibleVariants.filter(v => !v.mappings.length).length],
            ["Tanpa foto di halaman ini", filtered.filter(p => !p.imageUrl).length],
          ].map(([title,value],i) => <div key={title} className={`rounded-xl border border-border p-3 sm:p-4 ${i===0 ? "bg-primary/10" : "bg-muted/40"}`}>
            <p className="text-xs font-medium text-muted-foreground">{title}</p>
            <p className="mt-2 text-2xl font-bold tracking-tight tabular-nums">{loading ? "…" : error ? "—" : value.toLocaleString("id-ID")}</p>
          </div>)}
        </section>
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3 text-sm">
          <span className="font-semibold">Daftar produk</span>
          <button type="button" disabled={loading || !filtered.length} className="min-h-10 rounded-lg border border-border px-3 font-semibold hover:bg-muted disabled:opacity-50"
            onClick={() => setExpanded(new Set(openAll ? [] : filtered.map(p => p.id)))}>
            {openAll ? "Tutup semua varian" : "Buka semua varian di halaman ini"}
          </button>
        </div>
        {/* Tabs */}
        <div className="flex items-center overflow-x-auto border-b border-border px-2">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => switchTab(tab.id)}
              className={`flex items-center gap-2 px-4 py-3 text-sm font-semibold whitespace-nowrap border-b-2 transition-colors ${
                activeTab === tab.id
                  ? "border-primary text-foreground"
                  : "border-transparent text-foreground hover:text-foreground"
              }`}
            >
              {tab.label}
              <span
                className={`px-2 py-0.5 rounded-full text-xs font-bold ${
                  activeTab === tab.id
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted text-foreground"
                }`}
              >
                {tab.count}
              </span>
            </button>
          ))}
        </div>

        {/* Filter Bar */}
        <div className="p-4 border-b border-border flex items-center gap-3 flex-wrap">
          {/* Search */}
          <div className="relative min-w-0 w-full sm:w-80">
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Cari nama produk, SKU, atau SKU marketplace"
              className="border border-border rounded-md pl-3 pr-10 py-2 text-sm outline-none w-full h-[38px] font-medium"
            />
            <Search size={16} className="text-muted-foreground absolute right-3 top-2.5" />
          </div>

          {/* Sort */}
          <div className="relative" ref={sortRef}>
            <button
              onClick={() => setSortOpen((v) => !v)}
              className={`flex items-center gap-2 border rounded-md px-3 text-sm font-medium h-[38px] min-w-[140px] justify-between ${
                sortOpen
                  ? "border-ring bg-muted/70 text-foreground"
                  : "border-border text-muted-foreground bg-card hover:bg-muted"
              }`}
            >
              <span className="truncate">{sort.label}</span>
              <ChevronDown size={14} className="shrink-0" />
            </button>
            {sortOpen && (
              <div className="absolute max-w-[calc(100vw-2rem)] left-0 top-full mt-1 w-64 bg-card border border-border rounded-xl shadow-xl z-30 py-1.5">
                {SORT_OPTIONS.map((opt) => (
                  <button
                     key={opt.id}
                     onClick={() => {
                       setSort(opt);
                       setSortOpen(false);
                       setSelected(new Set());
                       setExpanded(new Set());
                       setPage(1);
                     }}
                     className={`w-full text-left px-4 py-2 text-sm ${
                       sort.id === opt.id
                         ? "font-semibold text-foreground bg-muted"
                         : "text-foreground hover:bg-muted"
                     }`}
                   >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Filter */}
          <div className="relative" ref={filterRef}>
            <button
              onClick={() => setFilterOpen((v) => !v)}
              className={`flex items-center gap-2 border rounded-md px-4 py-2 text-sm font-medium h-[38px] min-w-[120px] justify-between ${
                filterOpen || filterLevel !== "all"
                  ? "border-ring bg-muted/70 text-foreground"
                  : "border-border text-muted-foreground bg-card hover:bg-muted"
              }`}
            >
              <span>
                {filterLevel === "low"
                  ? "Stok Menipis"
                  : filterLevel === "out"
                    ? "Stok Habis"
                    : "Filter"}
              </span>
              <ChevronDown size={14} />
            </button>
            {filterOpen && (
              <div className="absolute left-0 top-full mt-1 w-52 bg-card border border-border rounded-xl shadow-xl z-30 py-1.5">
                {[
                  { id: "all" as const, label: "Semua Produk" },
                  { id: "low" as const, label: "Stok Menipis", dot: "bg-muted-foreground" },
                  { id: "out" as const, label: "Stok Habis", dot: "bg-muted-foreground" },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    onClick={() => {
                      setFilterLevel(opt.id);
                      setFilterOpen(false);
                      setSelected(new Set());
                      setExpanded(new Set());
                      setPage(1);
                    }}
                    className={`w-full text-left px-4 py-2 text-sm flex items-center gap-2 ${
                      filterLevel === opt.id
                        ? "font-semibold text-foreground bg-muted"
                        : "text-foreground hover:bg-muted"
                    }`}
                  >
                    {opt.dot && (
                      <span className={`w-2 h-2 rounded-full ${opt.dot}`} />
                    )}
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <select
            aria-label="Filter kategori"
            value={categoryFilter}
            onChange={(event) => {
              setCategoryFilter(event.target.value);
              setSelected(new Set());
              setExpanded(new Set());
              setPage(1);
            }}
            className="h-[38px] max-w-full rounded-md border border-border bg-card px-3 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="all">Semua kategori</option>
            {categories.map((category) => <option key={category} value={category}>{category}</option>)}
          </select>
          <select
            aria-label="Filter marketplace"
            value={platformFilter}
            onChange={(event) => {
              setPlatformFilter(event.target.value);
              setSelected(new Set());
              setExpanded(new Set());
              setPage(1);
            }}
            className="h-[38px] rounded-md border border-border bg-card px-3 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="all">Semua marketplace</option>
            <option value="SHOPEE">Shopee</option>
            <option value="TIKTOK_SHOP">TikTok Shop</option>
          </select>
          <select
            aria-label="Filter toko"
            value={storeFilter}
            onChange={(event) => {
              setStoreFilter(event.target.value);
              setSelected(new Set());
              setExpanded(new Set());
              setPage(1);
            }}
            className="h-[38px] max-w-full rounded-md border border-border bg-card px-3 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="all">Semua toko</option>
            {stores.map((store) => <option key={store.id} value={store.id}>{store.label}</option>)}
          </select>

          <label
            title="Tampilkan juga produk yang dinonaktifkan (soft delete)"
            className="flex items-center gap-2 text-sm text-foreground font-medium cursor-pointer select-none"
          >
            <input
              type="checkbox"
              className="w-4 h-4 rounded border-border"
              checked={showInactive}
              onChange={(e) => {
                setShowInactive(e.target.checked);
                setSelected(new Set());
                setExpanded(new Set());
                setPage(1);
              }}
            />
            Tampilkan nonaktif
          </label>
          {(q || filterLevel !== "all" || categoryFilter !== "all" || platformFilter !== "all" || storeFilter !== "all" || sort.id !== SORT_OPTIONS[0].id || showInactive) && (
            <button type="button" onClick={resetFilters} className="h-[38px] rounded-md border border-border px-3 text-sm font-semibold text-foreground hover:bg-muted">
              Reset
            </button>
          )}
          <div className="flex basis-full flex-wrap gap-2" aria-label="Filter aktif">
            {q && <button onClick={() => { setQ(""); setSearchInput(""); }} className="rounded-full border border-border bg-muted px-3 py-1 text-xs">Cari: {q} ×</button>}
            {categoryFilter !== "all" && <button onClick={() => setCategoryFilter("all")} className="rounded-full border border-border bg-muted px-3 py-1 text-xs">Kategori: {categoryFilter} ×</button>}
            {platformFilter !== "all" && <button onClick={() => setPlatformFilter("all")} className="rounded-full border border-border bg-muted px-3 py-1 text-xs">Marketplace: {platformFilter} ×</button>}
            {storeFilter !== "all" && <button onClick={() => setStoreFilter("all")} className="rounded-full border border-border bg-muted px-3 py-1 text-xs">Toko: {stores.find((store) => store.id === storeFilter)?.label ?? storeFilter} ×</button>}
            {filterLevel !== "all" && <button onClick={() => setFilterLevel("all")} className="rounded-full border border-border bg-muted px-3 py-1 text-xs">Stok: {filterLevel === "out" ? "Habis" : "Menipis"} ×</button>}
          </div>
        </div>

        {/* Table */}
        <div className="overflow-x-auto">
          <table className="max-md:block w-full text-sm text-left">
            <thead className="max-md:block max-md:[&_th:not(:first-child)]:hidden bg-muted border-b border-border text-foreground font-semibold">
              <tr>
                <th className="px-5 py-3 w-10">
                  <div className="flex">
                    <input
                      type="checkbox"
                      className="w-4 h-4 rounded border-border"
                        aria-label="Pilih semua produk di halaman ini"
                      checked={allVisibleSelected}
                      onChange={toggleAll}
                    />
                  </div>
                </th>
                <th className="px-5 py-3">Informasi Produk</th>
                <th className="px-5 py-3">SKU varian</th>
                <th className="px-5 py-3">Rentang Harga</th>
                <th className="px-5 py-3">Stok Pusat</th>
                <th className="px-5 py-3">Hubungan marketplace</th>
                <th className="px-5 py-3">Toko Terhubung</th>
                <th className="px-5 py-3">Waktu Dibuat / Diperbarui</th>
                <th className="px-5 py-3">Atur</th>
              </tr>
            </thead>
            <tbody className="max-md:block max-md:space-y-3 max-md:p-2">
              {loading ? (
                <tr>
                  <td colSpan={9} className="px-5 py-6">
                    <div className="space-y-3" aria-busy="true">
                      {Array.from({ length: 6 }).map((_, i) => (
                        <div key={i} className="h-8 animate-pulse rounded-md bg-muted/60" />
                      ))}
                    </div>
                  </td>
                </tr>
              ) : error ? (
                <tr>
                  <td colSpan={9} className="px-5 py-10 text-center text-foreground">
                    <ErrorFeedback title="Produk belum dapat dimuat" error={error} />
                    <button className="mt-2 underline" onClick={() => {
                      void refreshProducts().catch((e: unknown) => {
                        setError(e instanceof Error ? e.message : "Gagal memuat produk.");
                      });
                    }}>Coba Lagi</button>
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-5 py-10 text-center text-muted-foreground">
                    {products.length === 0 ? (
                      <div className="space-y-2">
                        <p>Belum ada produk di katalog pusat pada tampilan ini.</p>
                        <p>Mulai dengan Tambah dari TikTok Shop, atau buat draf dari tautan melalui Salin Produk.</p>
                        <a href="/products/copy" className="inline-block text-foreground underline">Tambah Produk dari Tautan (Salin Produk)</a>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <p>Tidak ada produk yang cocok dengan pencarian, tab, atau filter stok.</p>
                        <button
                          onClick={() => {
                            setSearchInput("");
                            setQ("");
                            setFilterLevel("all");
                            switchTab("semua_produk");
                          }}
                          className="text-foreground underline"
                        >
                          Hapus Pencarian dan Filter
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ) : (
                filtered.map((product) => {
                  const isExpanded = expanded.has(product.id);
                  const isSelected = selected.has(product.id);
                  const stockSummary = productStockSummary(product);
                  const meta = stockMeta[stockSummary.level];
                  const storeN = storeCount(product);
                  return (
                    <Fragment key={product.id}>
                      <tr
                        key={product.id}
                        className="max-md:grid max-md:grid-cols-4 max-md:rounded-xl max-md:border max-md:py-2 border-b max-md:grid max-md:grid-cols-4 max-md:rounded-xl max-md:border max-md:py-2 border-border hover:bg-muted/50"
                      >
                        <td className="max-md:col-span-4 max-md:px-3 max-md:py-1 px-5 py-4 align-top pt-5">
                          <input
                            type="checkbox"
                            className="w-4 h-4 rounded border-border"
                            checked={isSelected}
                            onChange={() =>
                              setSelected((prev) => {
                                const next = new Set(prev);
                                if (next.has(product.id)) next.delete(product.id);
                                else next.add(product.id);
                                return next;
                              })
                            }
                          />
                        </td>

                        <td className="max-md:col-span-4 max-md:px-3 max-md:py-2 px-5 py-4">
                          <div className="flex gap-3">
                            {product.imageUrl ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={product.imageUrl}
                                alt={product.name}
                                className="size-16 rounded-xl object-cover shrink-0 bg-muted"
                              />
                            ) : (
                              <div className="size-16 bg-muted rounded-xl object-cover shrink-0"></div>
                            )}
                            <div className="min-w-0 break-words md:max-w-[220px]">
                              <div className="text-foreground font-bold leading-tight flex items-center gap-2 flex-wrap">
                                {product.name}
                                {product.status === "draft" && (
                                  <span className="px-1.5 py-0.5 rounded-full bg-muted text-foreground text-[10px] font-bold uppercase tracking-wide">
                                    Draf (Draft)
                                  </span>
                                )}
                                {isBundle(product) && (
                                  <span className="px-1.5 py-0.5 rounded-full bg-muted text-foreground text-[10px] font-bold uppercase tracking-wide">
                                    Bundle
                                  </span>
                                )}
                                {product.isActive === false && (
                                  <span
                                    title="Produk dinonaktifkan (soft delete) — disembunyikan dari list default, data & riwayat tetap utuh"
                                    className="px-1.5 py-0.5 rounded-full bg-muted text-foreground text-[10px] font-bold uppercase tracking-wide"
                                  >
                                    Nonaktif
                                  </span>
                                )}
                              </div>
                              <button
                                onClick={() => toggleExpand(product.id)}
                                className="mt-1 flex items-center gap-1 text-xs font-medium text-foreground hover:underline"
                              >
                                {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                                {isBundle(product) ? `Lihat ${product.bundleItems?.length ?? 0} komponen bundle` : `Lihat ${product.variants.length} varian produk`}
                              </button>
                              {product.description && (
                                <p className="mt-1 text-xs text-muted-foreground line-clamp-2 whitespace-pre-line" title={product.description}>
                                  {product.description}
                                </p>
                              )}
                            </div>
                          </div>
                        </td>

                        <td className="max-md:col-span-2 max-md:min-w-0 max-md:px-3 max-md:py-1.5 px-5 py-4 align-top pt-5 text-foreground">
                          <span className="block text-xs text-muted-foreground md:hidden">SKU varian</span>
                          <span className="break-all">{product.variants[0]?.sku || "Belum ada varian"}{product.variants.length > 1 ? ` +${product.variants.length - 1}` : ""}</span>
                          <span className="block text-xs text-muted-foreground">{product.variants.length} varian</span>
                          {product.isActive !== false && !isBundle(product) && product.variants.length > 0 && (
                            <button type="button" className="mt-2 rounded-md border border-border px-2 py-1.5 text-xs font-semibold text-primary hover:bg-muted" onClick={()=>setSkuProduct(product)}>Atur SKU pusat</button>
                          )}
                        </td>

                        <td className="max-md:col-span-2 max-md:min-w-0 max-md:px-3 max-md:py-1.5 px-5 py-4 align-top pt-5 text-muted-foreground md:whitespace-nowrap max-md:break-all">
                          <span className="block text-xs text-muted-foreground md:hidden">Harga</span>
                          {priceRange(product)}
                        </td>

                        <td className="max-md:col-span-4 max-md:px-3 max-md:py-2 px-5 py-4 align-top pt-5">
                          {!isBundle(product) && product.variants.length === 1 ? (
                            <div className="grid min-w-[12rem] gap-2">
                              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                                <span>Fisik</span>
                                <span className="font-semibold text-foreground">{product.variants[0].stock.toLocaleString("id-ID")}</span>
                              </div>
                              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                                <span>Cadangan</span>
                                <span className="font-semibold text-foreground">{product.variants[0].safetyStock.toLocaleString("id-ID")}</span>
                              </div>
                              <p className="text-xs font-semibold text-foreground">
                                Tersedia {effectiveStock(product.variants[0].stock, product.variants[0].safetyStock)}
                              </p>
                            </div>
                          ) : (
                            <div className="text-foreground font-semibold">{stockSummary.stock}</div>
                          )}
                          {isBundle(product) && (
                            <p className="text-xs text-muted-foreground">Tersedia {stockSummary.availableStock} bundle</p>
                          )}
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${meta.cls}`}>
                            <span className={`w-1.5 h-1.5 rounded-full ${meta.dot}`} />
                            {meta.label}
                          </span>
                        </td>

                        <td className="max-md:col-span-2 max-md:min-w-0 max-md:px-3 max-md:py-1.5 px-5 py-4 align-top pt-5 text-foreground">
                          <span className="block text-xs text-muted-foreground md:hidden">Terhubung</span>
                          <span className="inline-flex items-center gap-1 text-foreground font-semibold">
                            <Info size={13} />
                            {totalLinks(product)}
                          </span>
                        </td>

                        <td className="max-md:col-span-2 max-md:min-w-0 max-md:px-3 max-md:py-1.5 px-5 py-4 align-top pt-5">
                          <span className="block text-xs text-muted-foreground md:hidden">Toko</span>
                          <a
                            href="/products/mapping"
                            className="text-foreground font-semibold hover:underline"
                          >
                            {storeN} Toko
                          </a>
                        </td>

                        <td className="max-md:hidden px-5 py-4 align-top pt-5 text-muted-foreground whitespace-nowrap">-</td>

                        <td className="max-md:col-span-4 max-md:flex max-md:justify-end max-md:px-3 max-md:py-2 px-5 py-4 align-top pt-5">
                          <div
                            className="relative"
                            ref={(el) => { aturRefs.current.set(product.id, el); }}
                          >
                            <button
                              onClick={() => setAturFor(aturFor === product.id ? null : product.id)}
                              className="border border-border rounded px-3 py-1 text-foreground bg-card hover:bg-muted flex items-center gap-1 text-xs"
                            >
                              Atur <ChevronDown size={13} />
                            </button>
                            {aturFor === product.id && (
                              <div className="absolute right-0 top-full mt-1 w-44 bg-card border border-border rounded-xl shadow-xl z-30 py-1.5">
                                <button
                                  onClick={() => {
                                    toggleExpand(product.id);
                                    setAturFor(null);
                                  }}
                                  className="w-full text-left px-4 py-2 text-sm flex items-center gap-2 text-foreground hover:bg-muted"
                                >
                                  <Eye size={14} /> {isBundle(product) ? "Lihat komponen" : "Lihat varian"}
                                </button>
                                <button
                                  onClick={() => updateImage(product)}
                                  className="w-full text-left px-4 py-2 text-sm flex items-center gap-2 text-foreground hover:bg-muted"
                                >
                                  <ImageIcon size={14} /> Ubah Gambar
                                </button>
                                <button
                                  onClick={() => { setAturFor(null); setProductModal(product); }}
                                  className="w-full text-left px-4 py-2 text-sm flex items-center gap-2 text-foreground hover:bg-muted"
                                >
                                  <Pencil size={14} /> Edit produk
                                </button>
                                {product.isActive !== false ? (
                                  <button
                                    onClick={() => {
                                      setConfirmProduct(product);
                                      setAturFor(null);
                                    }}
                                    className="w-full text-left px-4 py-2 text-sm flex items-center gap-2 text-foreground hover:bg-muted"
                                  >
                                    <Eye size={14} /> Nonaktifkan
                                  </button>
                                ) : (
                                  <button
                                    onClick={() => {
                                      setAturFor(null);
                                      void setProductActive(product, true);
                                    }}
                                    className="w-full text-left px-4 py-2 text-sm flex items-center gap-2 text-foreground hover:bg-muted"
                                  >
                                    <Eye size={14} /> Aktifkan kembali
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>

                      {/* Expandable sub-table per varian */}
                      {isExpanded && (
                        <tr key={`${product.id}-detail`} className="max-md:block bg-muted/70 border-b border-border">
                          <td colSpan={9} className="max-md:block max-md:overflow-x-auto max-md:px-1 px-5 py-3">
                            <div className="rounded-xl border border-border bg-card overflow-x-auto">
                              {/* Sub-header */}
                              <div className="px-4 py-2.5 bg-muted/80 border-b border-border flex items-center justify-between flex-wrap gap-3">
                                <span className="text-xs font-bold text-foreground">
                                  {isBundle(product) ? "Komponen" : "Varian"} {product.name}
                                </span>
                                <div className="flex flex-wrap items-center gap-3">
                                  <a className="text-xs underline" href={`/products/images?q=${encodeURIComponent(product.name)}`}>Kelola gambar</a>
                                  <button
                                    onClick={() => setPriceProduct(product)}
                                    className="flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 border border-border text-foreground bg-card rounded-md hover:bg-muted"
                                  >
                                    <Pencil size={12} /> Harga katalog
                                  </button>
                                </div>
                              </div>

                              {isBundle(product) ? (
                                <table className="w-full text-sm text-left">
                                  <thead className="bg-muted border-b border-border text-muted-foreground font-semibold text-xs">
                                    <tr>
                                      <th className="px-4 py-2">Komponen</th>
                                      <th className="px-4 py-2">SKU</th>
                                      <th className="px-4 py-2">Qty per bundle</th>
                                      <th className="px-4 py-2">Stok tersedia</th>
                                      <th className="px-4 py-2">Cukup untuk</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {product.bundleItems?.map(({ id, qty, variant }) => (
                                      <tr key={id} className="border-b border-border last:border-0">
                                        <td className="px-4 py-2.5">{variant.masterProduct.name}</td>
                                        <td className="px-4 py-2.5">{variant.sku}</td>
                                        <td className="px-4 py-2.5">{qty}</td>
                                        <td className="px-4 py-2.5">{effectiveStock(variant.stock, variant.safetyStock)}</td>
                                        <td className="px-4 py-2.5">{qty > 0 ? Math.floor(effectiveStock(variant.stock, variant.safetyStock) / qty) : 0} bundle</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              ) : (
                              <table className="max-md:block w-full text-sm text-left">
                                <thead className="max-md:sr-only bg-muted border-b border-border text-muted-foreground font-semibold text-xs">
                                  <tr>
                                    <th className="px-4 py-2">Varian</th>
                                    <th className="px-4 py-2">Kode Variasi (SKU)</th>
                                    <th className="px-4 py-2">Harga</th>
                                    <th className="px-4 py-2 text-right">Fisik</th>
                                    <th className="px-4 py-2 text-right">Cadangan</th>
                                    <th className="px-4 py-2 text-right">Tersedia</th>
                                    <th className="px-4 py-2">Stok</th>
                                    <th className="px-4 py-2">Hubungan toko</th>
                                  </tr>
                                </thead>
                                <tbody className="max-md:block max-md:p-2">
                                  {product.variants.map((v) => {
                                    const l = level(v, product.threshold);
                                    const m = stockMeta[l];
                                    // Atribut yang menambah info di luar nama/SKU varian.
                                    const attributes = (v.attributes ?? []).filter((value) => {
                                      const label = value.toLowerCase();
                                      return label !== (v.name ?? "").trim().toLowerCase() && label !== v.sku.trim().toLowerCase();
                                    });
                                    return (
                                      <tr key={v.id} data-testid={`catalog-variant-${v.id}`} className="max-md:grid max-md:gap-2 max-md:rounded-xl max-md:border max-md:bg-card max-md:p-3 max-md:mb-3 border-b border-border last:border-0">
                                        <td className="max-md:block max-md:max-w-full max-md:min-w-0 max-md:whitespace-normal max-md:break-words max-md:p-0 max-md:text-left px-4 py-2.5 text-foreground font-medium"><span className="mb-1 block text-xs font-medium text-muted-foreground md:hidden">Varian</span>
                                          <div className="flex min-w-0 items-center gap-2">
                                            <VariantThumbnail src={v.imageUrl} fallbackSrc={v.masterImageUrl ?? product.imageUrl} alt={v.name ?? v.sku} />
                                            <span className="min-w-0">
                                              <span className="block truncate">{v.name?.trim() || v.sku}</span>
                                              {attributes.length > 0 && (
                                                <span className="mt-0.5 block truncate text-xs font-normal text-muted-foreground" title={attributes.join(" · ")}>
                                                  Atribut: {attributes.slice(0, 3).join(" · ")}{attributes.length > 3 ? ` +${attributes.length - 3}` : ""}
                                                </span>
                                              )}
                                            </span>
                                          </div>
                                        </td>
                                        <td className="max-md:block max-md:max-w-full max-md:min-w-0 max-md:whitespace-normal max-md:break-words max-md:p-0 max-md:text-left px-4 py-2.5 text-foreground"><span className="mb-1 block text-xs font-medium text-muted-foreground md:hidden">SKU pusat</span>{v.sku}</td>
                                        <td className="max-md:block max-md:max-w-full max-md:min-w-0 max-md:whitespace-normal max-md:break-words max-md:p-0 max-md:text-left px-4 py-2.5 text-muted-foreground"><span className="mb-1 block text-xs font-medium text-muted-foreground md:hidden">Harga</span>
                                          <a className="underline" href={`/products/prices?q=${encodeURIComponent(v.sku)}`}>{v.price == null ? "Isi harga" : "Rp" + v.price.toLocaleString("id-ID")}</a>
                                        </td>
                                        <td className="max-md:block max-md:max-w-full max-md:min-w-0 max-md:whitespace-normal max-md:break-words max-md:p-0 max-md:text-left px-4 py-2.5 text-right"><span className="mb-1 block text-xs font-medium text-muted-foreground md:hidden">Fisik</span>
                                          <span>{v.stock.toLocaleString("id-ID")}</span>
                                        </td>
                                        <td className="max-md:block max-md:max-w-full max-md:min-w-0 max-md:whitespace-normal max-md:break-words max-md:p-0 max-md:text-left px-4 py-2.5 text-right"><span className="mb-1 block text-xs font-medium text-muted-foreground md:hidden">Cadangan</span>
                                          <span>{v.safetyStock.toLocaleString("id-ID")}</span>
                                        </td>
                                        <td className="max-md:block max-md:max-w-full max-md:min-w-0 max-md:whitespace-normal max-md:break-words max-md:p-0 max-md:text-left px-4 py-2.5 text-right"><span className="mb-1 block text-xs font-medium text-muted-foreground md:hidden">Tersedia</span>
                                          <div className="text-foreground font-semibold">{effectiveStock(v.stock, v.safetyStock)}</div>
                                          {l !== "ok" && (
                                            <StatusBadge status={l === "out" ? "out" : "low"} label={m.label} />
                                          )}
                                        </td>
                                        <td className="max-md:block max-md:max-w-full max-md:min-w-0 max-md:whitespace-normal max-md:break-words max-md:p-0 max-md:text-left px-4 py-2.5"><span className="mb-1 block text-xs font-medium text-muted-foreground md:hidden">Stok</span>
                                          <a href={`/inventory?q=${encodeURIComponent(v.sku)}`} className="text-xs font-semibold underline">Stok Varian</a>
                                        </td>
                                        <td className="max-md:block max-md:max-w-full max-md:min-w-0 max-md:whitespace-normal max-md:break-words max-md:p-0 max-md:text-left px-4 py-2.5"><span className="mb-1 block text-xs font-medium text-muted-foreground md:hidden">Hubungan toko</span>
                                          <a className="text-xs font-semibold underline" href={`/products/mapping?q=${encodeURIComponent(v.sku)}`}>
                                            {v.mappings.length ? `${v.mappings.length} terhubung` : "Periksa SKU"}
                                          </a>
                                          {v.mappings.map((m) => <p className="mt-1 break-all text-xs" key={m.id}>
                                            {m.account?.label} · {m.account?.platform} · SKU penjual {m.sellerSku || "belum tersedia"} · ID/kode {m.channelSku}
                                          </p>)}
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>

          {total > 0 && (
            <div className="flex items-center justify-between gap-3 border-t border-border px-5 py-3 text-sm">
              <span className="text-muted-foreground">
                Total <span className="font-semibold text-foreground">{total.toLocaleString("id-ID")}</span> produk
              </span>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => applyPage(page - 1)}
                  disabled={page <= 1 || loading}
                  className="rounded-md border border-border px-3 py-1.5 font-medium text-foreground hover:bg-muted disabled:opacity-50"
                >
                  Sebelumnya
                </button>
                <span className="text-muted-foreground whitespace-nowrap">
                  Halaman <span className="font-semibold text-foreground">{page}</span> / {maxPage}
                </span>
                <button
                  onClick={() => applyPage(page + 1)}
                  disabled={page >= maxPage || loading}
                  className="rounded-md border border-border px-3 py-1.5 font-medium text-foreground hover:bg-muted disabled:opacity-50"
                >
                  Berikutnya
                </button>
              </div>
            </div>
          )}
        </div>
      </div>


      {bundleOpen && (
        <BundleModal
          onClose={() => setBundleOpen(false)}
          onCreated={(name) => {
            setBundleOpen(false);
            notify("success", `Produk bundle "${name}" berhasil dibuat.`);
            setActiveTab("produk_bundle");
            void refreshProducts().catch((e: unknown) => {
              setError(e instanceof Error ? e.message : "Gagal memperbarui daftar produk.");
            });
          }}
        />
      )}
      {skuProduct && <ExistingSkuModal product={skuProduct} close={()=>setSkuProduct(null)} saved={()=>{
        setSkuProduct(null);
        notify("success", "SKU pusat diperbarui.");
        void refreshProducts();
      }} />}
      {productModal !== undefined && (
        <ProductFormModal product={productModal} onClose={() => setProductModal(undefined)} onSaved={(message) => { setProductModal(undefined); notify("success", message); void refreshProducts(); }} />
      )}
      {importOpen && (
        <ImportModal onClose={() => setImportOpen(false)} onImported={(message) => { setImportOpen(false); notify("success", message); void refreshProducts(); }} />
      )}
      {priceProduct && (
        <PriceModal product={priceProduct} onClose={() => setPriceProduct(null)} onSaved={() => { setPriceProduct(null); notify("success", "Harga varian berhasil diperbarui."); void refreshProducts(); }} />
      )}
      {confirmProduct && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-overlay/40 p-4"
          onClick={() => !togglingActive && setConfirmProduct(null)}
        >
          <div
            className="max-h-[calc(100dvh-2rem)] overflow-y-auto bg-card rounded-xl shadow-xl w-full max-w-md p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-base font-bold text-foreground">Nonaktifkan produk?</h2>
            <p className="text-sm text-foreground mt-2">
              <span className="font-semibold">“{confirmProduct.name}”</span> akan disembunyikan
              dari daftar produk dan tidak bisa dipakai untuk mapping/transaksi baru.
            </p>
            <p className="text-xs text-muted-foreground mt-1.5">
              Data tidak dihapus: varian, mapping marketplace, stok, dan riwayat transaksi tetap
              tersimpan dan bisa dikembalikan lewat “Aktifkan kembali”.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                onClick={() => setConfirmProduct(null)}
                disabled={togglingActive}
                className="px-4 py-2 text-sm font-medium text-foreground border border-border rounded-md hover:bg-muted disabled:opacity-50"
              >
                Batal
              </button>
              <button
                onClick={() => void setProductActive(confirmProduct, false)}
                disabled={togglingActive}
                className="px-4 py-2 text-sm font-semibold bg-primary text-primary-foreground rounded-md hover:bg-primary disabled:opacity-60"
              >
                {togglingActive ? "Memproses..." : "Ya, nonaktifkan"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ModalShell({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-overlay/40 p-4" onClick={onClose}><div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-xl bg-card p-5 shadow-xl" onClick={(e) => e.stopPropagation()}><div className="mb-4 flex items-center justify-between"><h2 className="text-base font-bold text-foreground">{title}</h2><button onClick={onClose} title="Tutup" className="text-muted-foreground hover:text-foreground"><X size={17} /></button></div>{children}</div></div>;
}

function ExistingSkuModal({ product, close, saved }: { product: Product; close: () => void; saved: () => void }) {
  const [base, setBase] = useState("");
  const [skip, setSkip] = useState<Record<string,boolean>>({});
  const [labels, setLabels] = useState<Record<string,string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [checked, setChecked] = useState(false);
  const rows = product.variants.map(v => {
    const attrs = Array.from(new Set((v.attributes ?? []).map(a => a.trim()).filter(Boolean)));
    const name = v.name?.trim();
    const suggested = attrs.length > 1 || (attrs[0] && /^\d+$/.test(attrs[0])) ? "" : attrs[0] || (name && name !== v.sku && !/^\d+$/.test(name) ? name : "");
    const label = labels[v.id] ?? suggested;
    const sku = [base.trim().toUpperCase(), label.trim()].join("-").replace(/[\s/,]+/g,"-").replace(/-+/g,"-");
    return { v, label, sku, attrs };
  });
  const codes = rows.map(r => (skip[r.v.id] ? r.v.sku : r.sku).toUpperCase());
  const changes = rows.filter(r => !skip[r.v.id] && r.v.sku !== r.sku).map(r => ({ id:r.v.id, old:r.v.sku, sku:r.sku }));
  const problem = !base.trim() ? "Masukkan kode dasar."
    : rows.filter(r=>!skip[r.v.id]).some(r => !r.label.trim() || r.sku.length > 200 || !/^[A-Za-z0-9]+(?:[._-][A-Za-z0-9]+)*$/.test(r.sku)) ? "Lengkapi atribut setiap varian dan periksa format kode."
    : new Set(codes).size !== codes.length ? "Kode ganda. Bedakan warna, ukuran atau isi paket."
    : changes.length > 200 ? "Maksimum 200 perubahan per produk." : "";
  async function save() {
    if (busy || problem || !checked || !changes.length) return;
    setBusy(true);
    setError("");
    try {
      const response = await authFetch("/api/products/variant-skus", {
        method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({productId:product.id, changes})
      });
      const result = await response.json();
      if (!response.ok || result.updated !== changes.length) throw new Error(result.error || "Periksa katalog kembali.");
      saved();
    } catch (e) { setError(e instanceof Error ? e.message : "Periksa koneksi."); }
    finally { setBusy(false); }
  }
  return <ModalShell title="Atur SKU pusat" onClose={() => { if (!busy) close(); }}>
    <fieldset disabled={busy} className="grid min-w-0 gap-3 text-sm">
      <strong>{product.name}</strong>
      <p>Periksa setiap varian. Perubahan hanya untuk kode pusat. Stok dan SKU penjual tetap.</p>
      <label>Kode dasar SKU<input className="mt-1 w-full rounded-md border bg-background p-2" placeholder="MAX-DS" maxLength={100} value={base} onChange={e=>{setBase(e.target.value);setChecked(false);setError("");}}/></label>
      <div className="max-h-[40vh] space-y-2 overflow-y-auto">{rows.map(({v,label,sku,attrs})=>
        <div key={v.id} className="space-y-2 rounded-lg border p-3">
          <strong>{v.name || v.sku}</strong>
          {attrs.length>1 && <p className="text-amber-700">Atribut berbeda di toko. Periksa sebelum mengisi.</p>}
          {v.mappings.map(m=><p key={m.id} className="break-all text-xs">{m.account?.platform} · {m.account?.label} · SKU penjual {m.sellerSku || "kosong"} · ID {m.channelSku}</p>)}
          <label className="block"><input type="checkbox" checked={!!skip[v.id]} onChange={e=>{setSkip({...skip,[v.id]:e.target.checked});setChecked(false);setError("");}}/> Pertahankan {v.sku}</label>
          <label>Warna, ukuran atau isi paket<input disabled={skip[v.id]} className="mt-1 w-full rounded-md border bg-background p-2" value={label} placeholder="Yellow / M" onChange={e=>{setLabels({...labels,[v.id]:e.target.value});setChecked(false);setError("");}}/></label>
          <p className="break-all font-mono">{v.sku} → <b>{skip[v.id] ? v.sku : base.trim() && label.trim() ? sku : "…"}</b></p>
        </div>)}</div>
      {problem ? <p role="status">{problem}</p> : <label><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)}/> Saya sudah memeriksa {changes.length} perubahan SKU pusat.</label>}
      {error && <FormError>{error}</FormError>}
      <button type="button" disabled={!!problem || !checked || !changes.length || busy} className="rounded-lg bg-primary p-3 font-semibold text-primary-foreground disabled:opacity-50" onClick={()=>void save()}>Simpan SKU pusat</button>
    </fieldset>
  </ModalShell>;
}

function combinations(base: string, colors: string, sizes: string) {
  const parts = (input: string) => input.split(",").map((v) => v.trim()).filter(Boolean);
  const a = parts(colors), b = parts(sizes);
  if (!base.trim() || (!a.length && !b.length)) return [];
  if ((a.length || 1) * (b.length || 1) > 200) return null;
  return (a.length ? a : [""]).flatMap(color => (b.length ? b : [""]).map(size => {
    const tags = [color, size].filter(Boolean);
    return { name: tags.join(" / "), sku: [base.trim().toUpperCase(), ...tags].join("-").replace(/\s+/g, "-") };
  }));
}

function ProductFormModal({ product, onClose, onSaved }: { product: Product | null; onClose: () => void; onSaved: (message: string) => void }) {
  const [master, setMaster] = useState("");
  const [bulk, setBulk] = useState(false);
  const [colors, setColors] = useState("");
  const [sizes, setSizes] = useState("");
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const batch = combinations(master, colors, sizes);
  const prefixSku = master.trim().toUpperCase() || null;
  const [name, setName] = useState(product?.name ?? ""); const [description, setDescription] = useState(product?.description ?? ""); const [category, setCategory] = useState(product?.category ?? ""); const [threshold, setThreshold] = useState(String(product?.threshold ?? 20)); const [status, setStatus] = useState(product?.status === "draft" ? "draft" : "active"); const [sku, setSku] = useState(""); const [variantName, setVariantName] = useState(""); const [stock, setStock] = useState("0"); const [price, setPrice] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  async function submit() {
    setBusy(true); setError(null);
    try {
      if (!name.trim()) throw new Error("Isi nama produk.");
      const fields = { name, description, category, threshold: Number(threshold) };
      const rows = bulk ? batch : [{ sku: sku.trim(), name: variantName }];
      if (!product && !rows?.length) throw new Error(batch === null ? "Maksimal 200 kombinasi." : "Isi kode dasar dan warna atau ukuran.");
      const variants = (rows ?? []).map((row) => ({
        ...row, price: price === "" ? null : Number(price),
        stock: Number(bulk ? amounts[row.sku] ?? 0 : stock),
      }));
      if (!product && new Set(variants.map((v) => v.sku.toLowerCase())).size !== variants.length)
        throw new Error("Ada kombinasi SKU ganda. Periksa warna dan ukuran.");
      const body = product ? { ...fields, status }
        : { ...fields, variants };
      const res = await authFetch(product ? `/api/products/${product.id}` : "/api/products", { method: product ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); const data = await res.json().catch(() => null); if (!res.ok) throw new Error(data?.error ?? "Gagal menyimpan produk."); onSaved(product ? "Produk master berhasil diperbarui." : "Produk master berhasil dibuat.");
    } catch (e) { setError(e instanceof Error ? e.message : "Gagal menyimpan produk."); } finally { setBusy(false); }
  }
  return <ModalShell title={product ? "Edit Produk Master" : "Tambah Produk Baru"} onClose={onClose}><div className="grid gap-3"><label className="text-xs font-semibold">Nama produk *<input value={name} onChange={(e) => setName(e.target.value)} className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm font-normal" /></label><div className="grid gap-3 sm:grid-cols-2"><label className="text-xs font-semibold">Kategori<input value={category} onChange={(e) => setCategory(e.target.value)} className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm font-normal" /></label><label className="text-xs font-semibold">Ambang stok<input type="number" min="0" value={threshold} onChange={(e) => setThreshold(e.target.value)} className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm font-normal" /></label></div>{product && <label className="text-xs font-semibold">Status katalog<select value={status} onChange={(e) => setStatus(e.target.value)} className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm font-normal"><option value="active">Aktif — tampil di katalog</option><option value="draft">Draf — belum siap dipakai</option></select></label>}<label className="text-xs font-semibold">Deskripsi<textarea value={description} onChange={(e) => setDescription(e.target.value)} className="mt-1 min-h-20 w-full rounded-md border border-input bg-background px-3 py-2 text-sm font-normal" /></label>{!product && <label className="grid gap-1 text-sm">Kode dasar SKU
    <input className="rounded-md border bg-background p-2" maxLength={100} placeholder="MAX-DS" value={master} onChange={e => setMaster(e.target.value)} />
    <small className="text-muted-foreground">Kode dasar dipakai untuk membentuk SKU varian, misalnya MAX-DS-Yellow. Hanya SKU varian yang disimpan.</small>
  </label>}
  {!product && <section className="grid gap-3 rounded-xl border p-3 text-sm [&_input]:min-w-0 [&_input]:w-full [&_input]:rounded-md [&_input]:border [&_input]:bg-background [&_input]:p-2">
    <div className="flex gap-2">{["Satu varian", "Banyak varian"].map((label,i) => <button type="button" key={label} aria-pressed={bulk === Boolean(i)} onClick={() => setBulk(Boolean(i))} className="rounded-md border px-3 py-2 aria-pressed:bg-primary aria-pressed:text-primary-foreground">{label}</button>)}</div>
    {bulk ? <>
      <label>Warna atau model, pisahkan dengan koma<input value={colors} placeholder="Yellow, Black" onChange={e => setColors(e.target.value)} /></label>
      <label>Ukuran atau isi paket<input value={sizes} placeholder="M, L" onChange={e => setSizes(e.target.value)} /></label>
      <p aria-live="polite">{batch === null ? "Maksimal 200 kombinasi." : batch.length ? batch.length + " varian · Isi stok fisik per SKU" : "Isi kode dasar dan minimal satu atribut."}</p>
      <div className="grid max-h-56 gap-2 overflow-y-auto">{batch?.map((row,i) => <label key={i} className="grid grid-cols-[1fr_6rem] items-center gap-2">
        <span className="break-all">{row.sku}</span><input type="number" min="0" value={amounts[row.sku] ?? "0"} onChange={e => setAmounts({...amounts, [row.sku]: e.target.value})} />
      </label>)}</div>
    </> : <>
      <label>Nama varian<input value={variantName} onChange={e => setVariantName(e.target.value)} placeholder="Yellow" /></label>
      <label>SKU varian *<input maxLength={200} value={sku} onChange={e => setSku(e.target.value)} /></label>
      {prefixSku && <button type="button" className="break-all text-left underline" onClick={() => setSku([prefixSku, variantName.trim()].filter(Boolean).join("-").replace(/\s+/g,"-"))}>Gunakan kode dari kode dasar dan nama varian</button>}
      <label>Stok fisik awal<input type="number" min="0" value={stock} onChange={e => setStock(e.target.value)} /></label>
    </>}
    <label>Harga katalog {bulk && "untuk semua varian"} (Rp)<input type="number" min="0" value={price} onChange={e => setPrice(e.target.value)} /></label>
  </section>}
  {error && <FormError>{error}</FormError>}<div className="flex justify-end gap-2"><button onClick={onClose} className="rounded-md border border-border px-4 py-2 text-sm">Batal</button><button onClick={() => void submit()} disabled={busy} className="flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60">{busy && <Loader2 size={14} className="animate-spin" />}{busy ? "Menyimpan..." : "Simpan produk"}</button></div></div></ModalShell>;
}

function PriceModal({ product, onClose, onSaved }: { product: Product; onClose: () => void; onSaved: () => void }) {
  const [prices, setPrices] = useState<Record<string, string>>(() => Object.fromEntries(product.variants.map((v) => [v.id, v.price == null ? "" : String(v.price)]))); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  async function save() { setBusy(true); setError(null); try { const res = await authFetch(`/api/products/${product.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ variants: product.variants.map((v) => ({ id: v.id, price: prices[v.id] === "" ? null : Number(prices[v.id]) })) }) }); const data = await res.json().catch(() => null); if (!res.ok) throw new Error(data?.error ?? "Gagal menyimpan harga."); onSaved(); } catch (e) { setError(e instanceof Error ? e.message : "Gagal menyimpan harga."); } finally { setBusy(false); } }
  return <ModalShell title={`Ubah Harga — ${product.name}`} onClose={onClose}><div className="space-y-2">{product.variants.map((v) => <label key={v.id} className="grid grid-cols-[1fr_9rem] items-center gap-3 rounded-md border border-border p-3 text-xs"><span><b className="block">{v.name || v.sku}</b><span className="font-mono text-muted-foreground">{v.sku}</span></span><input type="number" min="0" value={prices[v.id] ?? ""} onChange={(e) => setPrices((prev) => ({ ...prev, [v.id]: e.target.value }))} className="h-9 rounded-md border border-input bg-background px-2 text-sm" placeholder="Kosong" /></label>)}</div>{error && <FormError>{error}</FormError>}<div className="mt-4 flex justify-end gap-2"><button onClick={onClose} className="rounded-md border border-border px-4 py-2 text-sm">Batal</button><button onClick={() => void save()} disabled={busy} className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60">{busy ? "Menyimpan..." : "Simpan harga"}</button></div></ModalShell>;
}

function ImportModal({ onClose, onImported }: { onClose: () => void; onImported: (message: string) => void }) {
  const [file, setFile] = useState<File | null>(null); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  async function upload() { if (!file) { setError("Pilih file .xlsx terlebih dahulu."); return; } setBusy(true); setError(null); try { const form = new FormData(); form.set("file", file); const res = await authFetch("/api/products/import", { method: "POST", body: form }); const data = await res.json().catch(() => null); if (!res.ok) throw new Error(data?.error ?? "Gagal mengunggah katalog."); onImported(data.message ?? "Katalog berhasil diunggah."); } catch (e) { setError(e instanceof Error ? e.message : "Gagal mengunggah katalog."); } finally { setBusy(false); } }
  return <ModalShell title="Unggah Katalog dari Excel" onClose={onClose}><p className="mb-3 text-sm text-muted-foreground">Kolom wajib: <b>Nama Produk</b> dan <b>SKU</b>. Kolom opsional: Nama Varian, Kategori, Harga, Stok Pusat, Cadangan, Ambang Stok, URL Gambar.</p><label className="flex cursor-pointer items-center gap-3 rounded-lg border border-dashed border-border p-5 text-sm"><FileSpreadsheet size={22} /><span>{file ? file.name : "Pilih file .xlsx"}</span><input type="file" accept=".xlsx" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>{error && <FormError>{error}</FormError>}<div className="mt-4 flex justify-end gap-2"><button onClick={onClose} className="rounded-md border border-border px-4 py-2 text-sm">Batal</button><button onClick={() => void upload()} disabled={busy} className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60">{busy ? "Mengunggah..." : "Unggah dan simpan"}</button></div></ModalShell>;
}

/* ------------------------------ Modal Tambah Produk Bundle ------------------------------ */

type BundleComponent = {
  variantId: string;
  sku: string;
  productName: string;
  stock: number;
  qty: number;
};

function BundleModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (name: string) => void;
}) {
  const [masters, setMasters] = useState<Product[]>([]);
  const [loadingMasters, setLoadingMasters] = useState(true);
  const [name, setName] = useState("");
  const [category, setCategory] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [search, setSearch] = useState("");
  const [components, setComponents] = useState<BundleComponent[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function run() {
      try {
        const res = await authFetch("/api/products", {
          headers: { },
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error(data?.error ?? "Gagal memuat varian.");
        if (!cancelled) setMasters((data.products as Product[]) ?? []);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Gagal memuat varian.");
      } finally {
        if (!cancelled) setLoadingMasters(false);
      }
    }
    run();
    return () => {
      cancelled = true;
    };
  }, []);

  const options = useMemo(() => {
    const q = search.trim().toLowerCase();
    const out: BundleComponent[] = [];
    for (const m of masters) {
      if (m.type === "bundle") continue;
      for (const v of m.variants) {
        if (components.some((c) => c.variantId === v.id)) continue;
        if (
          q &&
          !m.name.toLowerCase().includes(q) &&
          !v.sku.toLowerCase().includes(q)
        )
          continue;
        out.push({ variantId: v.id, sku: v.sku, productName: m.name, stock: v.stock, qty: 1 });
        if (out.length >= 50) return out;
      }
    }
    return out;
  }, [masters, search, components]);

  function addComponent(opt: BundleComponent) {
    setError(null);
    setComponents((prev) =>
      prev.some((c) => c.variantId === opt.variantId) ? prev : [...prev, opt]
    );
  }

  function setQty(variantId: string, qty: number) {
    setComponents((prev) =>
      prev.map((c) => (c.variantId === variantId ? { ...c, qty } : c))
    );
  }

  function removeComponent(variantId: string) {
    setComponents((prev) => prev.filter((c) => c.variantId !== variantId));
  }

  async function submit() {
    // Validasi frontend (cermin validasi backend) agar feedback instan.
    if (!name.trim()) {
      setError("Nama bundle wajib diisi.");
      return;
    }
    if (components.length === 0) {
      setError("Tambahkan minimal 1 varian komponen.");
      return;
    }
    for (const c of components) {
      if (!Number.isInteger(c.qty) || c.qty < 1) {
        setError(`Qty "${c.sku}" harus bilangan bulat >= 1.`);
        return;
      }
    }
    if (imageUrl.trim() !== "" && !/^https?:\/\/.+/.test(imageUrl.trim())) {
      setError("URL gambar harus berupa URL yang valid (http/https), atau kosongkan.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await authFetch("/api/products/bundle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          ...(category.trim() ? { category: category.trim() } : {}),
          ...(imageUrl.trim() ? { imageUrl: imageUrl.trim() } : {}),
          items: components.map((c) => ({ variantId: c.variantId, qty: c.qty })),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error ?? "Gagal membuat bundle.");
      onCreated(name.trim());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal membuat bundle.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-overlay/40 p-4" onClick={onClose}>
      <div
        className="bg-card rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-base font-bold text-foreground">Tambah Produk Bundle</h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Gabungan beberapa varian yang dijual sebagai satu SKU.
            </p>
          </div>
          <button onClick={onClose} className="text-muted-foreground hover:text-foreground" title="Tutup">
            <X size={16} />
          </button>
        </div>

        <div className="mt-3 flex flex-col gap-2.5">
          <label className="text-xs font-semibold text-foreground flex flex-col gap-1">
            Nama bundle <span className="text-muted-foreground">*</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="mis. Paket Hemat Kaos Kaki (3in1)"
              className="border border-border rounded-md px-2 py-2 text-sm font-normal outline-none"
            />
          </label>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            <label className="text-xs font-semibold text-foreground flex flex-col gap-1">
              Kategori (opsional)
              <input
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="border border-border rounded-md px-2 py-2 text-sm font-normal outline-none"
              />
            </label>
            <label className="text-xs font-semibold text-foreground flex flex-col gap-1">
              URL gambar (opsional)
              <input
                value={imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
                placeholder="https://..."
                className="border border-border rounded-md px-2 py-2 text-sm font-normal outline-none"
              />
            </label>
          </div>
          {imageUrl.trim() !== "" && (
            <div className="flex items-center gap-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={imageUrl.trim()}
                alt="Pratinjau gambar bundle"
                className="size-16 rounded-xl object-cover bg-muted"
                onError={(e) => {
                  (e.target as HTMLImageElement).style.display = "none";
                }}
              />
              <span className="text-[11px] text-muted-foreground">Pratinjau gambar</span>
            </div>
          )}

          <div className="border-t border-border pt-2.5">
            <p className="text-xs font-bold text-foreground uppercase tracking-wide">
              Komponen ({components.length})
            </p>
            <div className="relative mt-1.5">
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari varian (nama produk / SKU)…"
                disabled={loadingMasters}
                className="border border-border rounded-md pl-3 pr-9 py-2 text-sm outline-none w-full"
              />
              <Search size={14} className="text-muted-foreground absolute right-3 top-2.5" />
            </div>
            {search.trim() !== "" && !loadingMasters && (
              <div className="mt-1 border border-border rounded-md max-h-40 overflow-y-auto divide-y divide-border">
                {options.length === 0 ? (
                  <p className="px-3 py-2 text-xs text-muted-foreground">Tidak ada varian yang cocok.</p>
                ) : (
                  options.map((o) => (
                    <button
                      key={o.variantId}
                      onClick={() => addComponent(o)}
                      className="w-full text-left px-3 py-1.5 hover:bg-muted flex items-center justify-between gap-2"
                    >
                      <span className="min-w-0">
                        <span className="block text-xs font-semibold text-foreground truncate">
                          {o.productName}
                        </span>
                        <span className="block text-[11px] text-muted-foreground font-mono truncate">
                          {o.sku} · fisik {o.stock}
                        </span>
                      </span>
                      <Plus size={14} className="shrink-0 text-foreground" />
                    </button>
                  ))
                )}
              </div>
            )}
            {components.length > 0 && (
              <div className="mt-2 flex flex-col gap-1.5">
                {components.map((c) => (
                  <div
                    key={c.variantId}
                    className="flex items-center gap-2 bg-muted rounded-md px-2 py-1.5"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs font-semibold text-foreground truncate">
                        {c.productName}
                      </span>
                      <span className="block text-[11px] text-muted-foreground font-mono truncate">
                        {c.sku}
                      </span>
                    </span>
                    <label className="text-[11px] text-muted-foreground flex items-center gap-1 shrink-0">
                      ×
                      <input
                        type="number"
                        min={1}
                        value={c.qty}
                        onChange={(e) => setQty(c.variantId, Number(e.target.value))}
                        className="w-14 border border-border rounded-md px-1.5 py-1 text-xs text-right outline-none"
                      />
                    </label>
                    <button
                      onClick={() => removeComponent(c.variantId)}
                      title="Hapus komponen"
                      className="shrink-0 text-muted-foreground hover:text-foreground"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {error && <FormError>{error}</FormError>}

        <div className="mt-4 flex justify-end gap-2">
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-foreground border border-border rounded-md hover:bg-muted"
          >
            Batal
          </button>
          <button
            onClick={submit}
            disabled={saving || loadingMasters}
            className="px-4 py-2 text-sm font-semibold bg-primary text-primary-foreground rounded-md hover:bg-primary disabled:opacity-60 flex items-center gap-2"
          >
            {saving && <Loader2 size={14} className="animate-spin" />}
            {saving ? "Menyimpan..." : "Simpan bundle"}
          </button>
        </div>
      </div>
    </div>
  );
}
