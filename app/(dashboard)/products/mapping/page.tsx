"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CatalogNav } from "@/components/inventory/catalog-nav";
import { AutoMatchPanel } from "@/components/inventory/auto-match-panel";
import { SkuReviewPanel } from "@/components/inventory/sku-review-panel";
import { ConnectProductDialog, type ConnectProductTypes } from "@/components/inventory/connect-product-dialog";
import { StoreMappingPanel, type StoreMappingRow } from "@/components/inventory/store-mapping-panel";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ErrorFeedback } from "@/components/ui/feedback";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { VariantThumbnail } from "@/components/ui/variant-thumbnail";
import { authFetch } from "@/lib/utils/api-client";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  History,
  ImageIcon,
  Info,
  Link2,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Wrench,
} from "lucide-react";

type Store = { id: string; name: string; platform: string; status: string };
type Variant = ConnectProductTypes["CentralVariant"];
type Mapping = StoreMappingRow & {
  origin: string | null;
  reviewed: boolean;
  attributes?: string | null;
  account: { id: string; platform: string; label: string } | null;
  variant: Variant | null;
};
type OrphanSku = {
  channelSku: string;
  accountId: string;
  accountLabel: string | null;
  platform: string | null;
  qty: number;
  sampleProductName: string | null;
  imageUrl: string | null;
};
type LedgerEntry = {
  id: string;
  changeQty: number;
  reason: string | null;
  note: string | null;
  stockAfter: number;
  createdAt: string;
  variant: { sku: string; masterProduct: { name: string } } | null;
  user: { username: string } | null;
};
type ProductRow = ConnectProductTypes["Listing"] & { isOrphan: boolean; qty?: number };

const PAGE_SIZE = 20;
const th = "px-4 py-3";
const td = "px-4 py-3 align-middle";
const field = "h-10 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-sm";
const formatPlatform = (platform: string | null | undefined) =>
  platform === "TIKTOK_SHOP" ? "TikTok Shop" : platform === "SHOPEE" ? "Shopee" : platform || "-";
const orphanKey = (orphan: OrphanSku) => JSON.stringify([orphan.accountId, orphan.channelSku]);

async function api<T>(path: string, opts: RequestInit = {}): Promise<T> {
  const res = await authFetch(path, {
    ...opts,
    headers: { "Content-Type": "application/json", ...(opts.headers ?? {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error ?? `Gagal (${res.status})`);
  return data as T;
}

function Chip({ children }: { children: ReactNode }) {
  return <span className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground">{children}</span>;
}

export default function ProductMappingPage() {
  const [stores, setStores] = useState<Store[]>([]);
  const [mappings, setMappings] = useState<Mapping[]>([]);
  const [variants, setVariants] = useState<Variant[]>([]);
  const [orphans, setOrphans] = useState<OrphanSku[]>([]);
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);
  const [tab, setTab] = useState<"produk" | "antartoko" | "riwayat">("produk");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [storeFilter, setStoreFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "linked" | "unlinked">("all");
  const [page, setPage] = useState(1);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogListing, setDialogListing] = useState<ConnectProductTypes["Listing"] | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const deepLinkHandled = useRef(false);

  const refresh = useCallback(async () => {
    const [m, v, s] = await Promise.all([
      api<{ mappings: Mapping[] }>("/api/inventory/mappings"),
      api<{ variants: Variant[] }>("/api/inventory/variants"),
      api<Store[]>("/api/stores"),
    ]);
    setMappings(m.mappings ?? []);
    setVariants(v.variants ?? []);
    setStores(Array.isArray(s) ? s : []);
    return m.mappings ?? [];
  }, []);

  const loadOrphans = useCallback(async () => {
    const r = await api<{ orphans: OrphanSku[] }>("/api/inventory/orphan-skus");
    setOrphans(r.orphans ?? []);
  }, []);

  const loadLedger = useCallback(async () => {
    const r = await api<{ entries: LedgerEntry[] }>("/api/inventory/ledger?limit=50");
    setLedger(r.entries ?? []);
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const loadedMappings = await refresh();
        await Promise.all([loadOrphans(), loadLedger()]);
        const params = new URLSearchParams(window.location.search);
        if (params.get("q")) setQuery(params.get("q") ?? "");
        const accountId = params.get("accountId");
        if (accountId && !deepLinkHandled.current) {
          deepLinkHandled.current = true;
          const found = loadedMappings.find((row) => row.account?.id === accountId && row.channelSku === params.get("channelSku"));
          if (found) {
            setDialogListing(found);
            setDialogOpen(true);
          }
        }
      } catch (e) {
        console.error(e);
        setError(e instanceof Error ? e.message : "Gagal memuat data.");
      } finally {
        setLoading(false);
      }
    })();
  }, [refresh, loadOrphans, loadLedger]);

  const storeOptions = useMemo(() => {
    const map = new Map<string, Store>();
    for (const store of stores) map.set(store.id, store);
    for (const orphan of orphans) {
      if (!map.has(orphan.accountId)) map.set(orphan.accountId, {
        id: orphan.accountId,
        name: orphan.accountLabel ?? "Toko tidak diketahui",
        platform: orphan.platform ?? "",
        status: "",
      });
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [stores, orphans]);

  const rows = useMemo<ProductRow[]>(() => {
    const orphanRows: ProductRow[] = orphans.map((orphan) => ({
      id: `orphan:${orphanKey(orphan)}`,
      channelSku: orphan.channelSku,
      sellerSku: null,
      platformTitle: orphan.sampleProductName,
      imageUrl: orphan.imageUrl,
      attributes: null,
      updatedAt: undefined,
      isOrphan: true,
      qty: orphan.qty,
      account: {
        id: orphan.accountId,
        label: orphan.accountLabel ?? storeOptions.find((s) => s.id === orphan.accountId)?.name ?? "-",
        platform: orphan.platform ?? "-",
      },
      variant: null,
    }));
    const mappingRows: ProductRow[] = mappings.map((mapping) => ({ ...mapping, isOrphan: false }));
    return [...orphanRows, ...mappingRows].filter((row) => {
      if (storeFilter !== "all" && row.account?.id !== storeFilter) return false;
      if (statusFilter === "linked" && !row.variant) return false;
      if (statusFilter === "unlinked" && row.variant) return false;
      const q = query.trim().toLowerCase();
      if (!q) return true;
      return [row.platformTitle, row.sellerSku, row.channelSku, row.attributes, row.variant?.sku, row.account?.label]
        .some((value) => value?.toLowerCase().includes(q));
    });
  }, [orphans, mappings, storeFilter, statusFilter, query, storeOptions]);

  const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const visibleRows = rows.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  function openConnect(row?: ProductRow | null) {
    setDialogListing(row ?? null);
    setDialogOpen(true);
  }

  async function saved() {
    setError(null);
    try {
      await Promise.all([refresh(), loadOrphans(), loadLedger()]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal memuat ulang data.");
    }
  }

  return (
    <div className="mx-auto max-w-[1600px] space-y-4 p-4 md:p-6">
      <CatalogNav current="/products/mapping" />

      <header className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight text-foreground md:text-2xl">Hubungkan Produk</h1>
            <Tooltip>
              <TooltipTrigger asChild>
                <button type="button" aria-label="Panduan menghubungkan produk" className="inline-flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
                  <Info className="size-4" />
                </button>
              </TooltipTrigger>
              <TooltipContent className="max-w-sm p-3 text-xs leading-relaxed">
                Klik produk untuk membuka panduan 3 langkah: pilih produk toko, pilih varian gudang yang cocok, lalu periksa sebelum simpan. Beberapa listing boleh memakai satu stok fisik tanpa duplikasi; warna, ukuran, isi paket, serta Anak/Dewasa yang berbeda tetap terpisah.
              </TooltipContent>
            </Tooltip>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">Cocokkan produk marketplace dengan satu stok fisik gudang yang sama.</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="Alat bantu pencocokan" onClick={() => setToolsOpen(true)}>
                <Wrench size={16} />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Alat bantu: cocokkan otomatis &amp; periksa acuan stok</TooltipContent>
          </Tooltip>
          <Button variant="outline" onClick={() => { saved().catch((e: unknown) => setError(e instanceof Error ? e.message : "Gagal memuat ulang.")); }}>
            <RefreshCw size={16} /> Muat Ulang
          </Button>
          <Button onClick={() => openConnect(null)}>
            <Plus size={16} /> Hubungkan produk
          </Button>
        </div>
      </header>

      {error && <ErrorFeedback error={error} />}

      <div role="tablist" aria-label="Tampilan hubungkan produk" className="flex items-center gap-1 overflow-x-auto border-b border-border">
        {([
          { id: "produk", label: "Daftar Produk", count: rows.length },
          { id: "antartoko", label: "Antar Toko", count: 0 },
          { id: "riwayat", label: "Riwayat Stok", count: 0 },
        ] as const).map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              role="tab"
              aria-selected={active}
              data-testid={`mapping-tab-${item.id}`}
              onClick={() => setTab(item.id)}
              className={`relative inline-flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap px-4 text-sm font-medium transition-colors ${active ? "text-foreground" : "text-muted-foreground hover:text-foreground"}`}
            >
              {item.label}
              {item.count > 0 && <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${active ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>{item.count}</span>}
              {active && <span className="absolute inset-x-3 bottom-0 h-0.5 rounded-t-full bg-primary" />}
            </button>
          );
        })}
      </div>

      {tab === "produk" && (
        <section className="space-y-4">
          <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-3 shadow-sm sm:flex-row sm:flex-wrap sm:items-center">
            <div className="relative min-w-0 flex-1 sm:min-w-56">
              <Search size={15} className="absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} aria-label="Cari produk toko" placeholder="Cari nama, SKU seller, warna, atau SKU pusat" className={`${field} ps-9`} />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <SlidersHorizontal size={14} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <select aria-label="Filter toko" value={storeFilter} onChange={(e) => { setStoreFilter(e.target.value); setPage(1); }} className="h-10 rounded-lg border border-input bg-background ps-8 pe-3 text-sm">
                  <option value="all">Semua toko</option>
                  {storeOptions.map((store) => <option key={store.id} value={store.id}>{store.name} · {formatPlatform(store.platform)}</option>)}
                </select>
              </div>
              <div className="inline-flex rounded-lg border border-border bg-muted p-0.5 text-xs font-medium">
                {([
                  { id: "all", label: "Semua" },
                  { id: "linked", label: "Terhubung" },
                  { id: "unlinked", label: "Belum terhubung" },
                ] as const).map((option) => (
                  <button key={option.id} type="button" onClick={() => { setStatusFilter(option.id); setPage(1); }} className={`rounded-md px-3 py-1.5 transition-colors ${statusFilter === option.id ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"}`}>
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
            {loading ? (
              <div className="space-y-3 p-4" aria-label="Memuat produk">
                {Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-16 w-full" />)}
              </div>
            ) : visibleRows.length === 0 ? (
              <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
                <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground"><Link2 size={20} /></span>
                <h2 className="text-sm font-semibold">{query || storeFilter !== "all" || statusFilter !== "all" ? "Tidak ada produk yang cocok" : "Belum ada produk toko"}</h2>
                <p className="max-w-sm text-xs text-muted-foreground">{query || storeFilter !== "all" || statusFilter !== "all" ? "Ubah kata kunci atau filter untuk melihat produk lain." : "Klik Hubungkan produk untuk memilih listing toko dan varian gudang."}</p>
                {(!query && storeFilter === "all" && statusFilter === "all") && <Button size="sm" onClick={() => openConnect(null)}><Plus size={14} /> Hubungkan produk</Button>}
              </div>
            ) : (
              <>
                <div className="divide-y divide-border">
                  {visibleRows.map((row) => {
                    const storeLabel = storeOptions.find((s) => s.id === row.account?.id)?.name ?? row.account?.label ?? "-";
                    const attrs = [row.attributes].filter(Boolean).join(", ");
                    return (
                      <div key={row.id} className="flex flex-col gap-3 p-3 transition-colors hover:bg-muted/30 sm:flex-row sm:items-center sm:gap-4 sm:px-4">
                        <div className="flex min-w-0 flex-1 items-start gap-3">
                          {row.imageUrl
                            ? <VariantThumbnail src={row.imageUrl} alt={row.platformTitle || row.channelSku} size={52} />
                            : <div className="flex size-[52px] shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground"><ImageIcon size={18} /></div>}
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-xs font-medium text-muted-foreground">{storeLabel}</span>
                              <span className="text-[11px] text-muted-foreground">· {formatPlatform(row.account?.platform)}</span>
                              {row.isOrphan && <span className="inline-flex items-center gap-1 rounded-full bg-destructive-subtle px-2 py-0.5 text-[10px] font-semibold text-destructive"><AlertTriangle size={10} /> Kode pesanan ({row.qty ?? 0} pcs)</span>}
                            </div>
                            <p className="truncate text-sm font-semibold text-foreground">{row.platformTitle || "Nama produk belum tersedia"}</p>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
                              <span>SKU seller: <strong className="font-mono text-foreground">{row.sellerSku || "-"}</strong></span>
                              <span>·</span>
                              <span className="font-mono">{row.channelSku}</span>
                              {attrs && <><span>·</span><Chip>{attrs}</Chip></>}
                            </div>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center justify-between gap-3 ps-[64px] sm:justify-end sm:ps-0">
                          <div className="text-end">
                            <p className="text-[11px] text-muted-foreground">SKU pusat</p>
                            <p className={`font-mono text-xs font-semibold ${row.variant ? "text-foreground" : "text-warning"}`}>{row.variant?.sku ?? "Belum terhubung"}</p>
                          </div>
                          <Button size="sm" variant={row.variant ? "outline" : "default"} onClick={() => openConnect(row)}>
                            <Link2 size={14} /> {row.variant ? "Ubah" : "Hubungkan"}
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3 text-xs text-muted-foreground">
                  <span>Menampilkan {((safePage - 1) * PAGE_SIZE) + 1}–{Math.min(safePage * PAGE_SIZE, rows.length)} dari {rows.length} produk</span>
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant="outline" disabled={safePage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}><ChevronLeft size={14} /> Sebelumnya</Button>
                    <span className="tabular-nums">Halaman {safePage} / {totalPages}</span>
                    <Button size="sm" variant="outline" disabled={safePage >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>Berikutnya <ChevronRight size={14} /></Button>
                  </div>
                </div>
              </>
            )}
          </div>
        </section>
      )}

      {tab === "antartoko" && (loading
        ? <div className="space-y-3"><Skeleton className="h-44 w-full" /><Skeleton className="h-20 w-full" /></div>
        : <StoreMappingPanel mappings={mappings} stores={stores} variants={variants} onSaved={async () => { await saved(); }} />)}

      {tab === "riwayat" && (
        <section className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3.5">
            <div className="flex items-center gap-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground"><History size={16} /></span>
              <div>
                <h2 className="text-sm font-semibold">Riwayat Perubahan Stok</h2>
                <p className="text-xs text-muted-foreground">50 mutasi terakhir</p>
              </div>
            </div>
            <Button size="sm" variant="outline" onClick={() => loadLedger().catch((e: unknown) => setError(e instanceof Error ? e.message : "Gagal memuat riwayat."))}>
              <RefreshCw size={14} /> Muat ulang
            </Button>
          </div>
          {ledger.length === 0 ? (
            <p className="p-10 text-center text-sm text-muted-foreground">Belum ada mutasi stok.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm">
                <thead>
                  <tr className="bg-muted text-start text-[11px] uppercase tracking-wider text-muted-foreground">
                    <th className={th}>Waktu</th>
                    <th className={th}>Produk / Varian</th>
                    <th className={`${th} text-end`}>Perubahan</th>
                    <th className={th}>Alasan</th>
                    <th className={`${th} text-end`}>Stok Setelah</th>
                    <th className={th}>Oleh</th>
                  </tr>
                </thead>
                <tbody>
                  {ledger.map((entry) => (
                    <tr key={entry.id} className="border-t border-border hover:bg-muted/40">
                      <td className={`${td} whitespace-nowrap text-xs text-muted-foreground`}>{new Date(entry.createdAt).toLocaleString("id-ID")}</td>
                      <td className={td}>{entry.variant ? `${entry.variant.masterProduct.name} / ${entry.variant.sku}` : "-"}</td>
                      <td className={`${td} text-end`}>
                        <span className={`inline-flex min-w-10 justify-center rounded-md px-2 py-1 text-xs font-bold tabular-nums ${entry.changeQty < 0 ? "bg-destructive-subtle text-destructive" : "bg-success-subtle text-success"}`}>
                          {entry.changeQty > 0 ? "+" : ""}{entry.changeQty}
                        </span>
                      </td>
                      <td className={td}><Chip>{entry.reason ?? "-"}</Chip></td>
                      <td className={`${td} text-end font-medium tabular-nums`}>{entry.stockAfter}</td>
                      <td className={`${td} text-xs text-muted-foreground`}>{entry.user?.username ?? "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      <Dialog open={toolsOpen} onOpenChange={setToolsOpen}>
        <DialogContent className="flex max-h-[88dvh] max-w-4xl flex-col gap-4 overflow-hidden">
          <DialogHeader className="text-start">
            <DialogTitle className="flex items-center gap-2 text-base"><Wrench size={16} className="text-primary" /> Alat bantu pencocokan</DialogTitle>
            <DialogDescription className="text-xs">Gunakan untuk meninjau pasangan otomatis atau acuan stok. Selalu periksa atribut sebelum menyimpan.</DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pe-1">
            <AutoMatchPanel onSaved={saved} />
            <SkuReviewPanel onShowUnlinked={() => { setToolsOpen(false); setTab("produk"); setStatusFilter("unlinked"); }} />
          </div>
        </DialogContent>
      </Dialog>

      <ConnectProductDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        initialListing={dialogListing}
        listings={mappings}
        variants={variants}
        stores={storeOptions}
        onSaved={async () => { await saved(); }}
      />
    </div>
  );
}
