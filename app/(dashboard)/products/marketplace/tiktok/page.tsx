"use client";

import { CatalogNav } from "@/components/inventory/catalog-nav";

import { FormError, ErrorFeedback } from "@/components/ui/feedback";
import { StatusBadge } from "@/components/ui/status-badge";
import { notify } from "@/components/ui/notify";
import { useEffect, useRef, useState } from "react";
import { authFetch } from "@/lib/utils/api-client";
import Link from "next/link";
import { Search, ChevronDown, ChevronLeft, ChevronRight, RefreshCw, Loader2, ChevronUp, ExternalLink, Filter, PackageOpen, MoreVertical, Sparkles, Trash2, AlertTriangle } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";

/* ------------------------------ Types ------------------------------ */

type TabKey =
  | "all"
  | "active"
  | "out"
  | "archived"
  | "unmapped"
  | "attention"
  | "pending"
  | "draft"
  | "failed";

type VariantRow = {
  mappingId: string;
  variantId: string | null;
  sku: string;
  sellerSku: string | null;
  attributes: string | null;
  channelSku: string;
  status: string | null;
  tab: TabKey | null;
  price: number | null;
  stock: number;
  platformStock: number | null;
  accountId: string;
  accountLabel: string;
  lastSyncedAt: string | null;
  imageUrl: string | null;
};

type ListingRow = {
  key: string;
  accountId: string;
  accountLabel: string;
  platformProductId: string | null;
  platformTitle: string | null;
  titleUnsynced?: boolean;
  master: {
    id: string | null;
    name: string | null;
    imageUrl: string | null;
    category: string | null;
  } | null;
  status: string | null;
  tab: TabKey | null;
  variantCount: number;
  channelSku: string | null;
  priceMin: number | null;
  priceMax: number | null;
  stockTotal: number;
  sharedStock?: boolean;
  lastSyncedAt: string | null;
  variants: VariantRow[];
};

type ListResponse = {
  rows: ListingRow[];
  total: number;
  page: number;
  pageSize: number;
  counts: Record<TabKey, number>;
  tabs: Array<{ key: TabKey; label: string }>;
  accounts: Array<{ id: string; label: string }>;
  lastSyncedAt: string | null;
};

type UnmappedSku = {
  skuId: string;
  sellerSku: string | null;
  skuName?: string | null;
  stock: number;
  price: number | null;
  imageUrl: string | null;
};

type UnmappedProduct = {
  platformProductId: string;
  title: string | null;
  status: string | null;
  imageUrl: string | null;
  skus: UnmappedSku[];
};

type UnmappedAccount = {
  accountId: string;
  label: string;
  unmapped: UnmappedProduct[];
};

type CentralStockPreview = {
  previewToken?: string;
  accountId: string;
  label: string;
  updated: Array<{
    mappingId: string;
    sku: string;
    channelSku: string;
    productName: string;
    imageUrl: string | null;
    before: number;
    after: number;
  }>;
  skipped: Array<{ mappingId: string; sku: string; reason: string }>;
};

/* ------------------------------ Constants / helpers ------------------------------ */

const PAGE_SIZE = 20;

const STATUS_LABEL: Record<string, string> = {
  ACTIVE: "Aktif di platform",
  ACTIVATE: "Aktif di platform",
  SELLER_DEACTIVATED: "Nonaktif (seller)",
  PLATFORM_DEACTIVATED: "Nonaktif (platform)",
  FREEZE: "Dibekukan",
  DRAFT: "Draf",
  PENDING: "Menunggu review",
  SCHEDULED: "Terjadwal",
  FAILED: "Gagal publish",
  DELETED: "Dihapus",
  UNMATCHED: "Tidak ditemukan di TikTok",
};

function fmtNumber(n: number | null | undefined): string {
  if (n === null || n === undefined) return "-";
  return n.toLocaleString("id-ID");
}

function fmtPrice(n: number | null | undefined): string {
  if (n === null || n === undefined) return "-";
  return "Rp" + n.toLocaleString("id-ID");
}

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "belum sync";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "belum sync";
  return d.toLocaleString("id-ID", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const isActiveStatus = (s: string | null | undefined) =>
  s === "ACTIVE" || s === "ACTIVATE";

function isDeletedStatus(s: string | null | undefined) {
  return (s ?? "").toUpperCase() === "DELETED";
}

/* ------------------------------ Toast ------------------------------ */



/* ------------------------------ Main Page ------------------------------ */

export default function TikTokMarketplacePage() {
  const [rows, setRows] = useState<ListingRow[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<Record<TabKey, number>>({
    all: 0, active: 0, out: 0, archived: 0, unmapped: 0, attention: 0, pending: 0, draft: 0, failed: 0,
  });
  const [accounts, setAccounts] = useState<ListResponse["accounts"]>([]);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [tab, setTab] = useState<TabKey>("active");
  const [sort, setSort] = useState<string>("name_asc");
  const [refreshKey, setRefreshKey] = useState(0);

  const [filterOpen, setFilterOpen] = useState(false);
  const [accountFilter, setAccountFilter] = useState<string[]>([]);

  const [unmapped, setUnmapped] = useState<UnmappedAccount[]>([]);
  const [unmappedChecked, setUnmappedChecked] = useState(false);
  const [unmappedLoading, setUnmappedLoading] = useState(false);
  const [unmappedOpen, setUnmappedOpen] = useState<Set<string>>(new Set());
  const [mapTarget, setMapTarget] = useState<{
    accountId: string;
    accountLabel: string;
    product: UnmappedProduct;
    sku: UnmappedSku;
  } | null>(null);
  const unmappedTotal = unmapped.reduce((n, a) => n + a.unmapped.length, 0);

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [openMenu, setOpenMenu] = useState<string | null>(null);

  const [syncingAll, setSyncingAll] = useState(false);
  const [syncingCentral, setSyncingCentral] = useState(false);
  const [centralPreview, setCentralPreview] = useState<CentralStockPreview | null>(null);
  const [toggling, setToggling] = useState<Set<string>>(new Set());
  const [syncingRows, setSyncingRows] = useState<Set<string>>(new Set());
  const [toggleOverrides, setToggleOverrides] = useState<Map<string, boolean>>(new Map());
  const [toggleConfirm, setToggleConfirm] = useState<{ key: string; nextOn: boolean; label: string } | null>(null);
  const [syncSelectedOpen, setSyncSelectedOpen] = useState(false);
  const [syncingSelected, setSyncingSelected] = useState(false);


  const filterRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const filterActive = accountFilter.length > 0;



  useEffect(() => {
    const sp = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
    if (q) sp.set("search", q);
    sp.set("sort", sort);
    sp.set("tab", tab);
    if (accountFilter.length > 0) sp.set("accountIds", accountFilter.join(","));

    let cancelled = false;
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), 45000);
    async function run() {
      setLoading(true);
      try {
        const res = await authFetch(`/api/marketplace/tiktok/products?${sp.toString()}`, {
          signal: controller.signal,
        });
        if (cancelled) return;
        if (!res.ok) {
          const data = await res.json().catch(() => null);
          if (!cancelled) setError(data?.error ?? `Gagal memuat data (${res.status}).`);
          return;
        }
        const data: ListResponse = await res.json();
        if (cancelled) return;
        setRows(data.rows ?? []);
        setTotal(data.total ?? 0);
        setCounts(data.counts);
        setAccounts(data.accounts ?? []);
        setLastSyncedAt(data.lastSyncedAt ?? null);
        setError(null);
      } catch (e) {
        if (!cancelled) {
          console.error(e);
          setError(controller.signal.aborted ? "Server belum merespons dalam 45 detik. Coba lagi." : "Terjadi kesalahan saat memuat data.");
        }
      } finally {
        clearTimeout(deadline);
        if (!cancelled) setLoading(false);
      }
    }
    run();
    return () => {
      cancelled = true;
      clearTimeout(deadline);
      controller.abort();
    };
  }, [page, q, sort, tab, accountFilter, refreshKey]);

  useEffect(() => {
    const t = setTimeout(() => {
      setQ(searchInput);
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!(filterRef.current?.contains(t))) setFilterOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  function switchTab(key: TabKey) {
    setTab(key);
    setPage(1);
    setExpanded(new Set());
    setSelected(new Set());
  }

  const allPageSelected = rows.length > 0 && rows.every((r) => selected.has(r.key));
  function toggleAll() {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allPageSelected) rows.forEach((r) => next.delete(r.key));
      else rows.forEach((r) => next.add(r.key));
      return next;
    });
  }

  function toggleRow(key: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function toggleExpand(key: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  /* ------------------ Actions ------------------ */

  async function syncAll() {
    setSyncingAll(true);
    setError(null);
    try {
      const res = await authFetch("/api/marketplace/tiktok/products/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(accountFilter.length ? { accountIds: accountFilter } : {}),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error ?? "Sync gagal.");
      const accountsMsg = (data.accounts as Array<{ label: string; synced: number; notFound: number; unmapped?: UnmappedProduct[]; error?: string }>)
        .map((a) => a.error ? `${a.label}: ${a.error}` : `${a.label}: ${a.synced} diperbarui, ${a.notFound} tidak ditemukan${(a.unmapped?.length ?? 0) > 0 ? `, ${a.unmapped!.length} belum terhubung` : ""}`)
        .join(" · ");
      notify(data.accounts.some((a: { error?: string }) => a.error) || !data.accounts.length ? "error" : "success", data.accounts.length ? `Hasil pembaruan: ${accountsMsg}` : "Belum ada toko TikTok Shop. Hubungkan toko melalui Pengaturan Toko.");
      setUnmapped(
        (data.accounts as Array<{ accountId?: string; id?: string; label: string; unmapped?: UnmappedProduct[] }>)
          .map((a) => ({
            accountId: a.accountId ?? a.id ?? "",
            label: a.label,
            unmapped: a.unmapped ?? [],
          }))
          .filter((a) => a.accountId)
      );
      setUnmappedChecked(true);
      setTab("all");
      setPage(1);
      // refetch via effect
      setRefreshKey((k) => k + 1);
      if (data.accounts.length && !data.accounts.some((a: { error?: string }) => a.error)) setLastSyncedAt(new Date().toISOString());
    } catch (e) {
      notify("error", e instanceof Error ? e.message : "Sync gagal.");
    } finally {
      setSyncingAll(false);
    }
  }

  async function syncTikTokToCentral() {
    if (accountFilter.length !== 1) {
      notify("error", "Pilih tepat satu toko TikTok pada filter Toko/Akun terlebih dahulu.");
      return;
    }
    setSyncingCentral(true);
    try {
      const res = await authFetch("/api/inventory/sync/tiktok-to-central", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId: accountFilter[0] }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error ?? "Sinkronisasi stok pusat gagal.");
      setCentralPreview(data as CentralStockPreview);
      notify("success", `${data.label}: preview stok TikTok siap diperiksa.`);
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Sinkronisasi stok pusat gagal.");
    } finally {
      setSyncingCentral(false);
    }
  }

  async function confirmTikTokToCentral() {
    if (!centralPreview) return;
    setSyncingCentral(true);
    try {
      const res = await authFetch("/api/inventory/sync/tiktok-to-central", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId: centralPreview.accountId, confirm: true, previewToken: centralPreview.previewToken }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error ?? "Penggantian stok pusat gagal.");
      const skipped = (data.skipped as Array<{ sku: string; reason: string }>) ?? [];
      notify("success", `${data.label}: ${data.updated?.length ?? 0} stok pusat berhasil diganti${skipped.length ? `, ${skipped.length} dilewati` : ""}.`);
      setCentralPreview(null);
      setRefreshKey((key) => key + 1);
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Penggantian stok pusat gagal.");
    } finally {
      setSyncingCentral(false);
    }
  }

  async function loadUnmapped() {
    setUnmappedLoading(true);
    try {
      const res = await authFetch("/api/marketplace/tiktok/products/unmapped", {
        headers: { },
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error ?? "Gagal memuat produk belum ter-mapping.");
      setUnmapped((data.accounts as UnmappedAccount[]) ?? []);
      setUnmappedChecked(true);
      const ids = ((data.accounts as UnmappedAccount[]) ?? [])
        .filter((a) => a.unmapped.length > 0)
        .map((a) => a.accountId);
      setUnmappedOpen(new Set(ids));
    } catch (e) {
      notify("error", e instanceof Error ? e.message : "Gagal memuat produk belum ter-mapping.");
    } finally {
      setUnmappedLoading(false);
    }
  }

  function toggleUnmappedAccount(accountId: string) {
    setUnmappedOpen((prev) => {
      const next = new Set(prev);
      if (next.has(accountId)) next.delete(accountId);
      else next.add(accountId);
      return next;
    });
  }

  const [autoLinking, setAutoLinking] = useState(false);
  const [bulkImportingId, setBulkImportingId] = useState<string | null>(null);

  async function handleAutoLink(accountId?: string) {
    setAutoLinking(true);
    try {
      const targetAccount = accountId ? unmapped.find((a) => a.accountId === accountId) : unmapped[0];
      const res = await authFetch("/api/marketplace/tiktok/products/unmapped/auto-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accountId: targetAccount?.accountId,
          products: targetAccount?.unmapped ?? [],
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error ?? "Gagal menjalankan auto-link.");
      notify(data?.linkedCount > 0 ? "success" : "info", data?.message ?? "Auto-link selesai.");
      await loadUnmapped();
      setRefreshKey((k) => k + 1);
    } catch (e) {
      notify("error", e instanceof Error ? e.message : "Gagal auto-link.");
    } finally {
      setAutoLinking(false);
    }
  }

  async function handleBulkImportProduct(accountId: string, product: UnmappedProduct) {
    setBulkImportingId(product.platformProductId);
    try {
      const sanitizedProduct = {
        platformProductId: String(product.platformProductId || ""),
        title: String(product.title || "").trim(),
        imageUrl: product.imageUrl || null,
        skus: (product.skus || []).map((s) => ({
          skuId: String(s.skuId || ""),
          sellerSku: s.sellerSku ? String(s.sellerSku).trim() : null,
          skuName: s.skuName ? String(s.skuName).trim() : null,
          stock: Math.max(0, Math.floor(Number(s.stock) || 0)),
          price: Number(s.price) > 0 ? Number(s.price) : null,
          imageUrl: s.imageUrl || product.imageUrl || null,
        })),
      };

      const res = await authFetch("/api/inventory/mappings/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accountId,
          mode: "create-master",
          products: [sanitizedProduct],
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error ?? "Gagal mengimpor produk.");
      notify("success", data?.message ?? `Berhasil membuat produk master dan menghubungkan semua varian.`);
      await loadUnmapped();
      setRefreshKey((k) => k + 1);
    } catch (e) {
      notify("error", e instanceof Error ? e.message : "Gagal impor massal varian produk.");
    } finally {
      setBulkImportingId(null);
    }
  }

  function removeMappedSku(accountId: string, platformProductId: string, channelSku: string) {
    setUnmapped((prev) =>
      prev
        .map((a) =>
          a.accountId !== accountId
            ? a
            : {
                ...a,
                unmapped: a.unmapped
                  .map((p) =>
                    p.platformProductId !== platformProductId
                      ? p
                      : { ...p, skus: p.skus.filter((s) => (s.skuId || s.sellerSku) !== channelSku) }
                  )
                  .filter((p) => p.skus.length > 0),
              }
        )
        .filter((a) => a.unmapped.length > 0)
    );
  }

  async function syncRow(row: ListingRow) {
    const mappingId = row.variants[0].mappingId;
    setSyncingRows((prev) => new Set(prev).add(String(mappingId)));
    try {
      const res = await authFetch(`/api/marketplace/tiktok/products/${mappingId}`, {
        method: "POST",
        headers: { },
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error ?? "Refresh gagal.");
      notify("success", `Status "${row.platformTitle ?? row.master?.name ?? row.channelSku}" diperbarui.`);
      setRefreshKey((k) => k + 1);
    } catch (e) {
      notify("error", e instanceof Error ? e.message : "Refresh gagal.");
    } finally {
      setSyncingRows((prev) => {
        const next = new Set(prev);
        next.delete(String(mappingId));
        return next;
      });
    }
  }

  async function toggleActive(row: ListingRow, nextOn: boolean) {
    const mappingId = row.variants[0].mappingId;
    if (!row.platformProductId) {
      notify("error", "Listing belum pernah di-sync. Klik ikon refresh baris ini dulu.");
      return;
    }
    setToggleConfirm({ key: String(mappingId), nextOn, label: row.platformTitle ?? row.master?.name ?? row.channelSku ?? "" });
  }

  async function confirmToggle() {
    if (!toggleConfirm) return;
    const { key, nextOn, label } = toggleConfirm;
    const row = rows.find((r) => String(r.variants[0].mappingId) === key);
    if (!row) return;
    setToggleConfirm(null);
    setToggling((prev) => new Set(prev).add(key));
    setToggleOverrides((prev) => new Map(prev).set(key, nextOn));
    try {
      const res = await authFetch(`/api/marketplace/tiktok/products/${key}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ active: nextOn }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error ?? (nextOn ? "Gagal mengaktifkan." : "Gagal menonaktifkan."));
      notify("success", nextOn ? `Listing "${label}" diaktifkan di TikTok Shop.` : `Listing "${label}" dinonaktifkan di TikTok Shop.`);
      setRefreshKey((k) => k + 1);
    } catch (e) {
      setToggleOverrides((prev) => {
        const next = new Map(prev);
        next.set(key, !nextOn);
        return next;
      });
      notify("error", e instanceof Error ? e.message : "Gagal mengubah status.");
    } finally {
      setToggling((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  }

  async function syncSelected() {
    const selectedRows = rows.filter((r) => selected.has(r.key));
    if (selectedRows.length === 0) return;
    setSyncSelectedOpen(false);
    setSyncingSelected(true);
    try {
      for (const row of selectedRows) {
        const mappingId = row.variants[0].mappingId;
        setSyncingRows((prev) => new Set(prev).add(String(mappingId)));
        try {
          const res = await authFetch(`/api/marketplace/tiktok/products/${mappingId}`, {
            method: "POST", headers: { },
          });
          if (!res.ok) throw new Error("Refresh gagal.");
        } finally {
          setSyncingRows((prev) => { const next = new Set(prev); next.delete(String(mappingId)); return next; });
        }
      }
      notify("success", `${selectedRows.length} listing diperbarui.`);
      setSelected(new Set());
      setRefreshKey((k) => k + 1);
    } catch (e) {
      notify("error", e instanceof Error ? e.message : "Gagal memperbarui listing terpilih.");
    } finally {
      setSyncingSelected(false);
    }
  }

  /* ------------------ Render ------------------ */

  const pageNumbers: number[] = [];
  {
    const start = Math.max(1, Math.min(page - 2, totalPages - 4));
    const end = Math.min(totalPages, start + 4);
    for (let i = start; i <= end; i++) pageNumbers.push(i);
  }

  return (
    <div className="p-4 md:p-8">

      {mapTarget && (
        <MapUnmappedModal
          target={mapTarget}
          onClose={() => setMapTarget(null)}
          onMapped={(accountId, platformProductId, channelSku, detail) => {
            removeMappedSku(accountId, platformProductId, channelSku);
            notify("success", `Mapping tersimpan: ${detail}.`);
            setRefreshKey((k) => k + 1);
          }}
        />
      )}

      {centralPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-4xl rounded-xl border border-border bg-card shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-border p-5">
              <div>
                <p className="text-xs font-bold uppercase tracking-wide text-amber-600">Preview perubahan stok pusat</p>
                <h2 className="mt-1 text-lg font-bold text-foreground">{centralPreview.label}</h2>
                <p className="mt-1 text-sm text-muted-foreground">Periksa foto dan SKU sebelum angka TikTok menggantikan stok pusat.</p>
              </div>
              <button onClick={() => setCentralPreview(null)} className="rounded-md px-2 py-1 text-sm text-muted-foreground hover:bg-muted">Tutup</button>
            </div>
            <div className="max-h-[60vh] overflow-auto p-5">
              <div className="overflow-hidden rounded-lg border border-border">
                <table className="w-full text-sm">
                  <thead className="bg-muted/60 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th className="p-3">Produk</th>
                      <th className="p-3">SKU pusat</th>
                      <th className="p-3">SKU TikTok</th>
                      <th className="p-3 text-right">Sekarang</th>
                      <th className="p-3 text-right">TikTok</th>
                    </tr>
                  </thead>
                  <tbody>
                    {centralPreview.updated.map((item) => (
                      <tr key={item.mappingId} className="border-t border-border">
                        <td className="p-3">
                          <div className="flex min-w-[220px] items-center gap-3">
                            {item.imageUrl ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={item.imageUrl} alt={item.productName} className="h-12 w-12 rounded-md border border-border object-cover" />
                            ) : <div className="flex h-12 w-12 items-center justify-center rounded-md bg-muted text-[10px] text-muted-foreground">No foto</div>}
                            <span className="font-semibold text-foreground">{item.productName}</span>
                          </div>
                        </td>
                        <td className="p-3 font-mono text-foreground">{item.sku}</td>
                        <td className="p-3 font-mono text-muted-foreground">{item.channelSku}</td>
                        <td className="p-3 text-right font-semibold text-foreground">{fmtNumber(item.before)}</td>
                        <td className={`p-3 text-right font-bold ${item.before === item.after ? "text-muted-foreground" : "text-amber-600"}`}>{fmtNumber(item.after)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {centralPreview.skipped.length > 0 && (
                <div className="mt-4 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-200">
                  <b>{centralPreview.skipped.length} SKU dilewati:</b> {centralPreview.skipped.map((item) => `${item.sku} — ${item.reason}`).join("; ")}
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 border-t border-border p-5">
              <button onClick={() => setCentralPreview(null)} className="rounded-md border border-border px-4 py-2 text-sm font-medium text-foreground hover:bg-muted">Batal</button>
              <button onClick={confirmTikTokToCentral} disabled={syncingCentral || centralPreview.updated.length === 0} className="flex items-center gap-2 rounded-md bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50">
                {syncingCentral && <Loader2 size={14} className="animate-spin" />}
                {syncingCentral ? "Mengganti stok..." : `Konfirmasi ${centralPreview.updated.length} SKU`}
              </button>
            </div>
          </div>
        </div>
      )}

      <CatalogNav current="/products/marketplace/tiktok" />
      <div className="mb-5 flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Produk TikTok Shop</h1>
          <p className="mt-1 text-sm text-muted-foreground max-w-2xl">Perbarui data, pilih Belum Terhubung, lalu cocokkan tiap varian dengan SKU pusat.</p>
          <p className="mt-1 text-xs text-muted-foreground">Menampilkan listing aktif di TikTok Shop. Produk belum terhubung dapat dipetakan ke katalog pusat; draf dan arsip tidak ditambahkan otomatis.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs text-muted-foreground">
            {lastSyncedAt ? (
              <>Sinkronisasi terakhir <b className="text-foreground">{fmtDate(lastSyncedAt)}</b></>
            ) : (
              "Belum pernah disinkronkan"
            )}
          </span>
          <button
            onClick={syncAll}
            disabled={syncingAll}
            className="flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary disabled:opacity-60"
          >
            {syncingAll ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}
            {syncingAll ? "Menyinkronkan..." : "Perbarui Data"}
          </button>
          <button
            onClick={syncTikTokToCentral}
            disabled={syncingCentral || accountFilter.length !== 1}
            title="Ganti stok pusat dengan available quantity dari satu toko TikTok yang dipilih"
            className="flex items-center gap-2 rounded-md border border-amber-500/60 bg-amber-500/10 px-4 py-2 text-sm font-medium text-amber-700 hover:bg-amber-500/20 disabled:opacity-50 dark:text-amber-300"
          >
            {syncingCentral ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}
            {syncingCentral ? "Mengganti stok..." : "Koreksi Stok Pusat"}
          </button>
          {selected.size > 0 && (
            <button
              onClick={() => setSyncSelectedOpen(true)}
              disabled={syncingSelected}
              className="flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary disabled:opacity-60"
            >
              {syncingSelected ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}
              Sinkron terpilih ({selected.size})
            </button>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
        {(Object.keys(counts) as TabKey[]).map((key) => {
          const label = {
            all: "Semua Produk",
            active: "Aktif",
            out: "Habis",
            archived: "Diarsipkan",
            unmapped: "Belum Terhubung",
            attention: "Perlu Tindakan",
            pending: "Pending",
            draft: "Draf",
            failed: "Gagal Diterbitkan (Publish)",
          }[key];
          const active = tab === key;
          return (
            <button
              key={key}
              onClick={() => switchTab(key)}
              aria-pressed={active}
                className={`flex min-w-0 flex-col justify-between gap-1 rounded-xl border p-3 text-left text-xs font-medium transition-colors ${active ? "border-primary bg-primary/10 text-foreground ring-1 ring-primary" : "border-border bg-card text-muted-foreground hover:bg-muted"}`}
              >
                {label}
                <span className="text-xl font-bold tracking-tight text-foreground tabular-nums">{loading ? "…" : error ? "—" : (counts[key] ?? 0).toLocaleString("id-ID")}</span>
              </button>
          );
        })}
      </div>

      {/* Produk belum ter-mapping (discovery, bukan auto-import) */}
      {unmappedChecked && unmappedTotal > 0 && (
        <div className="mb-4 bg-muted border border-border rounded-xl shadow-sm overflow-hidden">
          <div className="px-5 py-3 flex items-center justify-between flex-wrap gap-2.5">
            <div>
              <p className="text-sm font-bold text-foreground">
                {unmappedTotal} produk di TikTok Shop belum ter-mapping ke stok pusat
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">
                Hubungkan otomatis SKU yang cocok atau petakan sekaligus seluruh varian per produk.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => handleAutoLink()}
                disabled={autoLinking || unmappedLoading}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-primary text-primary-foreground text-xs font-bold rounded-lg hover:bg-primary/90 disabled:opacity-50 shadow-xs transition-colors"
                title="Cari kecocokan otomatis dari Seller SKU dan riwayat pesanan untuk semua produk unmapped"
              >
                {autoLinking ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
                {autoLinking ? "Mencocokkan..." : "Hubungkan Otomatis Semua Yang Cocok"}
              </button>
              <button
                onClick={loadUnmapped}
                disabled={unmappedLoading}
                className="text-xs font-semibold text-muted-foreground hover:text-foreground underline disabled:opacity-50"
              >
                {unmappedLoading ? "Memeriksa..." : "Periksa ulang"}
              </button>
            </div>
          </div>
          <div className="divide-y divide-border">
            {unmapped.filter((a) => a.unmapped.length > 0).map((a) => (
              <div key={a.accountId}>
                <button
                  onClick={() => toggleUnmappedAccount(a.accountId)}
                  className="w-full px-5 py-2.5 flex items-center justify-between text-sm hover:bg-muted/50"
                >
                  <span className="font-semibold text-foreground">
                    {a.label}
                    <span className="ml-2 px-1.5 py-0.5 rounded-full bg-muted-foreground text-primary-foreground text-[10px] font-bold">
                      {a.unmapped.length} produk
                    </span>
                  </span>
                  {unmappedOpen.has(a.accountId) ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </button>
                {unmappedOpen.has(a.accountId) && (
                  <div className="px-5 pb-3 flex flex-col gap-2">
                    {a.unmapped.map((p) => (
                      <div key={p.platformProductId} className="bg-card border border-border rounded-lg p-3">
                        <div className="flex items-start justify-between gap-3 flex-wrap">
                          <div className="flex gap-3 min-w-0 flex-1">
                            {p.imageUrl ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={p.imageUrl} alt={p.title ?? p.platformProductId} className="w-12 h-12 rounded object-cover bg-muted shrink-0" />
                            ) : (
                              <div className="w-12 h-12 bg-muted rounded flex items-center justify-center text-muted-foreground shrink-0">
                                <PackageOpen size={18} />
                              </div>
                            )}
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-bold text-foreground leading-tight" title={p.title ?? undefined}>
                                {p.title ?? p.platformProductId}
                              </p>
                              <p className="text-[11px] text-muted-foreground mt-0.5">
                                ID {p.platformProductId}
                                {p.status ? ` · ${STATUS_LABEL[p.status] ?? p.status}` : ""}
                                <span className="font-semibold text-foreground ml-1.5">({p.skus.length} varian)</span>
                              </p>
                            </div>
                          </div>
                          <button
                            onClick={() => handleBulkImportProduct(a.accountId, p)}
                            disabled={bulkImportingId === p.platformProductId}
                            title="Buat Produk Master baru di stok pusat dan langsung hubungkan seluruh varian produk ini"
                            className="shrink-0 flex items-center gap-1.5 text-xs font-bold bg-emerald-600 text-white px-3 py-1.5 rounded-lg hover:bg-emerald-700 disabled:opacity-50 shadow-xs transition-colors"
                          >
                            {bulkImportingId === p.platformProductId ? (
                              <>
                                <Loader2 size={13} className="animate-spin" /> Memetakan...
                              </>
                            ) : (
                              <>
                                <Sparkles size={13} /> Petakan Semua Varian ({p.skus.length})
                              </>
                            )}
                          </button>
                        </div>
                        <div className="mt-2 flex flex-col gap-1">
                          {p.skus.map((s) => {
                            const channelSku = s.skuId || s.sellerSku || "";
                            return (
                              <div key={s.skuId || channelSku} className="flex items-center justify-between gap-2 text-xs bg-muted rounded-md px-2 py-1.5 flex-wrap">
                                <span className="flex items-center gap-2.5 text-foreground min-w-0">
                                  {s.imageUrl || p.imageUrl ? (
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img
                                      src={s.imageUrl || p.imageUrl || ""}
                                      alt={s.skuName ?? s.sellerSku ?? s.skuId}
                                      className="w-9 h-9 rounded-md object-cover border border-border bg-muted shrink-0"
                                    />
                                  ) : (
                                    <div className="w-9 h-9 bg-muted-foreground/10 rounded-md flex items-center justify-center text-muted-foreground shrink-0 border border-border">
                                      <PackageOpen size={16} />
                                    </div>
                                  )}
                                  <div className="flex flex-col min-w-0">
                                    <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                                      <span className="font-semibold text-foreground truncate">
                                        {s.skuName || s.sellerSku || `${p.title ? p.title.slice(0, 35) : "Varian"} #${channelSku.slice(-6)}`}
                                      </span>
                                      <span className="font-mono text-[11px] text-muted-foreground shrink-0">
                                        ({channelSku})
                                      </span>
                                    </div>
                                    <span className="text-[11px] text-muted-foreground">
                                      stok {fmtNumber(s.stock)} · {fmtPrice(s.price)}
                                    </span>
                                  </div>
                                </span>
                                <button
                                  onClick={() => setMapTarget({ accountId: a.accountId, accountLabel: a.label, product: p, sku: s })}
                                  className="shrink-0 text-xs font-semibold bg-primary text-primary-foreground px-3 py-1 rounded-md hover:bg-primary"
                                >
                                  Mapping
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="bg-card border border-border rounded-2xl shadow-sm">
        {/* Toolbar */}
        <div className="p-4 border-b border-border flex items-center gap-3 flex-wrap">
          <div className="relative w-80">
            <input
              ref={searchRef}
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Cari nama produk, SKU lokal, SKU penjual, atau SKU channel"
              className="border border-border rounded-md pl-3 pr-10 py-2 text-sm outline-none w-full h-[38px] font-medium"
            />
            <Search size={16} className="text-muted-foreground absolute right-3 top-2.5" />
          </div>

          <div className="relative">
            <ChevronDown
              size={14}
              className="text-muted-foreground absolute left-3 top-2.5 pointer-events-none"
            />
            <select
              value={sort}
              onChange={(e) => {
                setSort(e.target.value);
                setPage(1);
              }}
              className="border border-border rounded-md pl-8 pr-3 py-2 text-sm outline-none h-[38px] bg-card cursor-pointer font-medium"
            >
              <option value="name_asc">Urutkan: Nama A–Z</option>
              <option value="name_desc">Urutkan: Nama Z–A</option>
              <option value="price_asc">Harga terendah</option>
              <option value="price_desc">Harga tertinggi</option>
              <option value="stock_asc">Stok terendah</option>
              <option value="stock_desc">Stok tertinggi</option>
              <option value="updated_desc">Terakhir di-sync</option>
            </select>
          </div>

          <div className="relative" ref={filterRef}>
            <button
              onClick={() => setFilterOpen((v) => !v)}
              className={`flex items-center gap-2 border rounded-md px-4 py-2 text-sm font-medium h-[38px] ${
                filterOpen || filterActive
                  ? "border-ring bg-muted/70 text-foreground"
                  : "border-border text-muted-foreground bg-card hover:bg-muted"
              }`}
            >
              <Filter size={14} />
              <span>Toko/Akun</span>
              {filterActive && (
                <span className="px-1.5 rounded-full bg-primary text-primary-foreground text-[10px] font-bold">
                  {accountFilter.length}
                </span>
              )}
              <ChevronDown size={14} />
            </button>
            {filterOpen && (
              <div className="absolute max-w-[calc(100vw-2rem)] left-0 top-full mt-1 w-72 bg-card border border-border rounded-xl shadow-xl z-30 p-4">
                <p className="text-xs font-bold text-foreground mb-2 uppercase tracking-wide">
                  Akun TikTok Shop
                </p>
                <div className="flex flex-col gap-1 max-h-56 overflow-y-auto">
                  {accounts.length === 0 && (
                    <p className="text-xs text-muted-foreground">Tidak ada akun TIKTOK_SHOP terdaftar.</p>
                  )}
                  {accounts.map((a) => (
                    <label
                      key={a.id}
                      className="flex items-center gap-2 text-sm text-foreground cursor-pointer hover:bg-muted rounded px-1 py-1"
                    >
                      <input
                        type="checkbox"
                        className="w-4 h-4"
                        checked={accountFilter.includes(a.id)}
                        onChange={() =>
                          setAccountFilter((prev) =>
                            prev.includes(a.id) ? prev.filter((x) => x !== a.id) : [...prev, a.id]
                          )
                        }
                      />
                      <span className="truncate">{a.label}</span>
                    </label>
                  ))}
                </div>
                <div className="mt-2 flex items-center justify-between">
                  <button
                    onClick={() => setAccountFilter([])}
                    className="text-xs font-medium text-muted-foreground hover:text-foreground underline"
                  >
                    Reset
                  </button>
                  <button
                    onClick={() => setFilterOpen(false)}
                    className="text-xs font-semibold bg-primary text-primary-foreground px-3 py-1.5 rounded-md"
                  >
                    Terapkan
                  </button>
                </div>
              </div>
            )}
          </div>

          <button
            onClick={loadUnmapped}
            disabled={unmappedLoading}
            title="Periksa produk TikTok yang belum ter-mapping ke stok pusat (tanpa mengubah data)"
            className="flex items-center gap-2 border rounded-md px-4 py-2 text-sm font-medium h-[38px] border-border text-muted-foreground bg-card hover:bg-muted disabled:opacity-60"
          >
            {unmappedLoading ? <Loader2 size={14} className="animate-spin" /> : <PackageOpen size={14} />}
            <span>Periksa Belum Terhubung</span>
            {unmappedChecked && unmappedTotal > 0 && (
              <span className="px-1.5 rounded-full bg-muted-foreground text-primary-foreground text-[10px] font-bold">
                {unmappedTotal}
              </span>
            )}
          </button>

          {selected.size > 0 && (
            <div className="flex items-center gap-2 ml-auto bg-muted text-foreground text-xs font-semibold px-3 py-2 rounded-md">
              {selected.size} listing dipilih
              <button onClick={() => setSelected(new Set())} className="underline">Batal</button>
            </div>
          )}
        </div>

        {/* Table (desktop) */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-muted border-b border-border text-foreground font-semibold">
              <tr>
                <th className="px-5 py-3 w-10">
                  <input type="checkbox" className="w-4 h-4 rounded border-border" checked={allPageSelected} onChange={toggleAll} />
                </th>
                <th className="px-5 py-3">Informasi Produk</th>
                <th className="px-5 py-3">Publish Platform</th>
                <th className="px-5 py-3">SKU</th>
                <th className="px-5 py-3">Harga</th>
                <th className="px-5 py-3">Stok</th>
                <th className="px-5 py-3">Master Terkait</th>
                <th className="px-5 py-3">Aktif</th>
                <th className="px-5 py-3 text-right">Atur</th>
              </tr>
            </thead>
            <tbody>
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
                  <td colSpan={9} className="px-5 py-12"><ErrorFeedback title="Produk belum dapat dimuat" error={error} action={<button className="underline" onClick={() => setRefreshKey((key) => key + 1)}>Coba lagi</button>} /></td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-5 py-12 text-center text-muted-foreground">
                    <PackageOpen size={28} className="mx-auto mb-2" />
                    {q.trim() || accountFilter.length || tab !== "all" ? <div className="space-y-2"><p>Tidak ada produk yang cocok dengan pencarian/filter.</p><button className="underline" onClick={() => { setSearchInput(""); setQ(""); setAccountFilter([]); setTab("all"); setPage(1); }}>Hapus Pencarian dan Filter</button></div> : <div className="space-y-2"><p>Belum ada produk TikTok Shop pada tampilan ini. Perbarui Data, lalu hubungkan produk yang belum masuk katalog pusat.</p><Link href="/settings/accounts" className="underline">Hubungkan atau Periksa Toko TikTok Shop</Link></div>}
                  </td>
                </tr>
              ) : (
                rows.map((row) => {
                  const rowActive = isActiveStatus(row.status);
                  const effectiveActive =
                    toggleOverrides.get(String(row.variants[0].mappingId)) ?? rowActive;
                  const busy = toggling.has(String(row.variants[0].mappingId));
                  const deleted = isDeletedStatus(row.status);
                  const name = row.platformTitle ?? row.master?.name ?? row.channelSku ?? "-";
                  const isExpanded = expanded.has(row.key);
                  const single = row.variantCount === 1;

                  return (
                    <FragmentRow
                      key={row.key}
                      row={row}
                      name={name}
                      deleted={deleted}
                      isExpanded={isExpanded}
                      busy={busy}
                      effectiveActive={effectiveActive}
                      onToggle={() => toggleActive(row, !effectiveActive)}
                      onExpand={() => toggleExpand(row.key)}
                      onSyncRow={() => syncRow(row)}
                      syncing={syncingRows.has(String(row.variants[0].mappingId))}
                      onSelect={() => toggleRow(row.key)}
                      selected={selected.has(row.key)}
                      single={single}
                      menuOpen={openMenu === row.key}
                      onMenuToggle={() => setOpenMenu((k) => (k === row.key ? null : row.key))}
                    />
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Cards (mobile) */}
        <div className="md:hidden space-y-3 p-3">
          <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" className="w-4 h-4 rounded border-border" checked={allPageSelected} onChange={toggleAll} /> Pilih semua di halaman ini</label>
          {loading ? (
            <div className="space-y-3" aria-busy="true">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="h-10 animate-pulse rounded-lg bg-muted/60" />
              ))}
            </div>
          ) : error ? (
            <div className="px-5 py-12 text-center"><ErrorFeedback title="Produk belum dapat dimuat" error={error} action={<button className="underline" onClick={() => setRefreshKey((key) => key + 1)}>Coba lagi</button>} /></div>
          ) : rows.length === 0 ? (
            <div className="px-5 py-12 text-center text-muted-foreground">
              <PackageOpen size={28} className="mx-auto mb-2" />
              {q.trim() || accountFilter.length || tab !== "all" ? <div className="space-y-2"><p>Tidak ada produk yang cocok dengan pencarian/filter.</p><button className="underline" onClick={() => { setSearchInput(""); setQ(""); setAccountFilter([]); setTab("all"); setPage(1); }}>Hapus Pencarian dan Filter</button></div> : <div className="space-y-2"><p>Belum ada produk TikTok Shop pada tampilan ini. Perbarui Data, lalu hubungkan produk yang belum masuk katalog pusat.</p><Link href="/settings/accounts" className="underline">Hubungkan atau Periksa Toko TikTok Shop</Link></div>}
            </div>
          ) : (
            rows.map((row) => {
              const rowActive = isActiveStatus(row.status);
              const effectiveActive =
                toggleOverrides.get(String(row.variants[0].mappingId)) ?? rowActive;
              const busy = toggling.has(String(row.variants[0].mappingId));
              const deleted = isDeletedStatus(row.status);
              const name = row.platformTitle ?? row.master?.name ?? row.channelSku ?? "-";
              const isExpanded = expanded.has(row.key);
              const single = row.variantCount === 1;

              // Status explanation: problem + next action
              let statusProblem = "";
              let statusNext = "";
              const st = (row.status ?? "").toUpperCase();
              if (!row.platformProductId) {
                statusProblem = "Belum di-sync";
                statusNext = "Klik ikon refresh untuk menarik status dari TikTok Shop";
              } else if (st === "DELETED") {
                statusProblem = "Dihapus di TikTok Shop";
                statusNext = "Produk tidak tersedia di toko; cek apakah perlu dipublish ulang";
              } else if (st === "SELLER_DEACTIVATED" || st === "PLATFORM_DEACTIVATED" || st === "FREEZE") {
                statusProblem = "Tidak aktif di toko";
                statusNext = "Aktifkan kembali lewat switch Aktif atau edit listing";
              } else if (st === "DRAFT" || st === "PENDING") {
                statusProblem = "Belum tayang di toko";
                statusNext = "Selesaikan publish melalui Ubah atau tinjauan platform";
              } else if (st === "FAILED") {
                statusProblem = "Gagal publish";
                statusNext = "Klik Sync ulang untuk mencoba kembali atau edit listing";
              } else if (st === "UNMATCHED") {
                statusProblem = "Tidak ditemukan di TikTok";
                statusNext = "Periksa kembali koneksi toko atau mapping SKU";
              } else if (!effectiveActive) {
                statusProblem = "Nonaktif di toko";
                statusNext = "Nyalakan switch Aktif untuk menayangkan listing";
              }

              const stockSource = row.variants[0].platformStock !== null
                ? "Stok tayang (dari pusat)"
                : "Belum tersedia di platform";

              return (
                <article key={row.key} className="rounded-xl border border-border bg-card p-4" data-testid="tiktok-product-card">
                  <div className="flex items-start justify-between gap-3 mb-3">
                    <div className="flex items-center gap-2">
                      <input type="checkbox" className="w-4 h-4 rounded border-border" checked={selected.has(row.key)} onChange={() => toggleRow(row.key)} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start gap-2">
                        {row.master?.imageUrl ? (
                          <img src={row.master.imageUrl} alt={name} className="w-10 h-10 rounded object-cover bg-muted shrink-0" />
                        ) : (
                          <div className="w-10 h-10 rounded bg-muted flex items-center justify-center text-muted-foreground shrink-0"><PackageOpen size={16} /></div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="text-foreground font-semibold leading-tight flex items-start gap-1.5">
                            <span className="min-w-0 truncate" title={name}>{name}</span>
                            {row.titleUnsynced && (
                              <span className="shrink-0 inline-flex items-center gap-1 bg-muted text-muted-foreground text-[10px] font-bold px-1.5 py-0.5 rounded-full">Judul belum sync</span>
                            )}
                            {deleted && (
                              <span className="shrink-0 inline-flex items-center gap-1 bg-muted text-foreground text-[10px] font-bold px-1.5 py-0.5 rounded-full">Del</span>
                            )}
                          </div>
                          <button
                            onClick={() => toggleExpand(row.key)}
                            className="text-xs text-foreground hover:underline mt-1 inline-flex items-center gap-1"
                          >
                            {isExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                            Lihat {row.variantCount} varian
                          </button>
                          <p className="text-[10px] text-muted-foreground mt-1">{statusProblem ? `${statusProblem} · ${statusNext}` : "Aktif di toko"}</p>
                          {row.accountLabel && (
                            <span className="inline-flex items-center gap-1 mt-1.5 text-[10px] font-bold bg-primary text-primary-foreground px-2 py-0.5 rounded-full">TikTok Shop</span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs mb-3">
                    <div className="flex flex-col gap-1">
                      <span className="text-muted-foreground">Kode TikTok</span>
                      <span className="font-mono font-semibold text-foreground truncate" title={row.channelSku ?? undefined}>{row.channelSku ?? "-"}</span>
                    </div>
                    <div className="flex flex-col gap-1">
                      <span className="text-muted-foreground">Harga</span>
                      <span className="font-semibold text-foreground">{row.priceMin !== null && row.priceMin !== row.priceMax ? `${fmtPrice(row.priceMin)} – ${fmtPrice(row.priceMax)}` : fmtPrice(row.priceMin)}</span>
                    </div>
                    <div className="flex flex-col gap-1">
                      <span className="text-muted-foreground">Stok</span>
                      <div className="flex items-center gap-1">
                        <span className="font-semibold text-foreground">{fmtNumber(row.stockTotal)}</span>
                        <span className="text-[10px] text-muted-foreground" title={stockSource}>{stockSource}</span>
                        {row.stockTotal === 0 && <StatusBadge status="out" className="ml-1" />}
                      </div>
                    </div>
                    <div className="flex flex-col gap-1">
                      <span className="text-muted-foreground">Status di Toko</span>
                      <span className="font-semibold text-foreground">{STATUS_LABEL[row.status ?? ""] ?? "Belum di-sync"}</span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => toggleActive(row, !effectiveActive)}
                        disabled={busy || !row.platformProductId || deleted}
                        className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                          effectiveActive ? "bg-muted-foreground" : "bg-muted"
                        } disabled:opacity-50 disabled:cursor-not-allowed`}
                        role="switch"
                        aria-checked={effectiveActive}
                        title={
                          !row.platformProductId
                            ? "Belum di-sync — refresh status baris dulu."
                            : effectiveActive
                              ? "Aktif di TikTok Shop"
                              : "Nonaktif di TikTok Shop"
                        }
                      >
                        {busy ? (
                          <Loader2 size={11} className="text-primary-foreground mx-auto animate-spin" />
                        ) : (
                          <span
                            className={`inline-block h-4 w-4 transform rounded-full bg-card shadow transition-transform ${
                              effectiveActive ? "translate-x-[18px]" : "translate-x-0.5"
                            }`}
                          />
                        )}
                      </button>
                      <span className="text-[10px] text-muted-foreground leading-tight">
                        {busy ? "proses..." : STATUS_LABEL[row.status ?? ""] ?? "Belum di-sync"}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 ml-auto">
                      <button
                        onClick={() => syncRow(row)}
                        disabled={syncingRows.has(String(row.variants[0].mappingId))}
                        title="Sync ulang status dari TikTok Shop"
                        className="p-1.5 rounded-md border border-border text-foreground hover:bg-muted disabled:opacity-50"
                      >
                        {syncingRows.has(String(row.variants[0].mappingId)) ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                      </button>
                      <button
                        onClick={() => setOpenMenu((k) => (k === row.key ? null : row.key))}
                        className="p-1.5 rounded-md border text-foreground hover:bg-muted"
                        title="Atur"
                      >
                        <MoreVertical size={14} />
                      </button>
                      {openMenu === row.key && (
                        <div className="absolute right-0 top-full z-20 w-44 bg-card border border-border rounded-md shadow-lg py-1 mt-1" onClick={(e) => e.stopPropagation()}>
                          <Link
                            href={`/products/marketplace/tiktok/${encodeURIComponent(row.variants[0]?.mappingId ?? "")}/edit`}
                            className="block w-full text-left px-3 py-2 text-sm text-foreground hover:bg-muted"
                          >
                            Ubah
                            <span className="block text-[10px] text-muted-foreground">Edit & publish ke TikTok Shop</span>
                          </Link>
                          <button
                            onClick={() => syncRow(row)}
                            className="block w-full text-left px-3 py-2 text-sm text-foreground hover:bg-muted"
                          >
                            Sync ulang status
                          </button>
                          <button
                            onClick={() => toggleExpand(row.key)}
                            className="block w-full text-left px-3 py-2 text-sm text-foreground hover:bg-muted"
                          >
                            Detail varian
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                  <p className="text-[10px] text-muted-foreground mt-2">{row.lastSyncedAt ? fmtDate(row.lastSyncedAt) : "belum sync"}</p>

                  {isExpanded && (
                    <div className="mt-3 pt-3 border-t border-border">
                      <div className="mb-2 text-xs font-bold text-muted-foreground uppercase tracking-wide">Varian — {row.accountLabel}</div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm text-left">
                          <thead>
                            <tr className="text-left text-[10px] text-muted-foreground uppercase tracking-wide border-b border-border">
                              <th className="py-2 pr-4">SKU pusat</th>
                              <th className="py-2 pr-4">Atribut</th>
                              <th className="py-2 pr-4">SKU Penjual</th>
                              <th className="py-2 pr-4">Kode TikTok</th>
                              <th className="py-2 pr-4">Harga</th>
                              <th className="py-2 pr-4">Stok</th>
                              <th className="py-2">Status Platform</th>
                            </tr>
                          </thead>
                          <tbody>
                          {row.variants.map((v) => (
                            <tr key={v.mappingId} className="border-b border-border last:border-0">
                              <td className="py-2 pr-4 text-foreground font-semibold">
                                <div className="flex items-center gap-2">
                                  <div className="h-10 w-10 rounded-md border border-border bg-muted shrink-0 flex items-center justify-center">
                                    {v.imageUrl ?? row.master?.imageUrl ? (
                                      // eslint-disable-next-line @next/next/no-img-element
                                      <img src={v.imageUrl ?? row.master?.imageUrl ?? ""} alt="" className="h-10 w-10 rounded-md border border-border object-cover" />
                                    ) : (
                                      <span className="text-[10px] text-muted-foreground">–</span>
                                    )}
                                  </div>
                                  <span>{v.sku}</span>
                                </div>
                              </td>
                              <td className="py-2 pr-4 text-foreground">{v.attributes ?? "–"}</td>
                              <td className="py-2 pr-4 font-mono text-foreground">{v.sellerSku ?? "–"}</td>
                              <td className="py-2 pr-4 text-muted-foreground">{v.channelSku}</td>
                              <td className="py-2 pr-4 text-foreground font-semibold">{fmtPrice(v.price)}</td>
                              <td className="py-2 pr-4 text-foreground">{fmtNumber(v.stock)}</td>
                              <td className="py-2 pr-4"><span className="text-[10px] font-bold text-foreground">{STATUS_LABEL[v.status ?? ""] ?? "Belum di-sync"}</span></td>
                            </tr>
                          ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </article>
              );
            })
          )}
        </div>

        {/* Pagination */}
        <div className="px-6 py-4 border-t border-border flex items-center justify-between flex-wrap gap-3">
          <span className="text-sm text-muted-foreground">
            {total.toLocaleString("id-ID")} listing · halaman {page} dari {totalPages}
          </span>
          <div className="flex flex-wrap items-center gap-1">
            <button
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page <= 1}
              className="flex items-center gap-1 px-3 py-1.5 text-sm border border-border rounded-md text-foreground hover:bg-muted disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <ChevronLeft size={14} /> Sebelumnya
            </button>
            {pageNumbers.map((n) => (
              <button
                key={n}
                onClick={() => setPage(n)}
                className={`w-9 h-9 text-sm rounded-md ${
                  n === page
                    ? "bg-primary text-primary-foreground font-semibold"
                    : "border border-border text-foreground hover:bg-muted"
                }`}
              >
                {n}
              </button>
            ))}
            <button
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={page >= totalPages}
              className="flex items-center gap-1 px-3 py-1.5 text-sm border border-border rounded-md text-foreground hover:bg-muted disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Selanjutnya <ChevronRight size={14} />
            </button>
          </div>
        </div>
      </div>

      {/* Konfirmasi switch aktif/nonaktif */}
      {toggleConfirm && (
        <AlertDialog open={Boolean(toggleConfirm)} onOpenChange={(open) => { if (!open) setToggleConfirm(null); }}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{toggleConfirm.nextOn ? "Aktifkan listing?" : "Nonaktifkan listing?"}</AlertDialogTitle>
              <AlertDialogDescription>
                {`Listing "${toggleConfirm.label}" akan ${toggleConfirm.nextOn ? "diaktifkan" : "dinonaktifkan"} di TikTok Shop. Pembeli tidak akan melihat produk yang nonaktif. Tindakan ini langsung mengubah listing di toko.`}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Batal</AlertDialogCancel>
              <AlertDialogAction onClick={confirmToggle} disabled={toggling.has(toggleConfirm.key)}>
                {toggling.has(toggleConfirm.key) ? <Loader2 size={14} className="animate-spin" /> : (toggleConfirm.nextOn ? "Aktifkan" : "Nonaktifkan")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}

      {/* Konfirmasi sinkron terpilih */}
      {syncSelectedOpen && (
        <AlertDialog open={syncSelectedOpen} onOpenChange={setSyncSelectedOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Sinkron {selected.size} listing terpilih?</AlertDialogTitle>
              <AlertDialogDescription>
                Aksi ini akan menarik status terbaru dari TikTok Shop untuk setiap listing yang dipilih. Stok katalog pusat tidak diubah.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Batal</AlertDialogCancel>
              <AlertDialogAction onClick={syncSelected} disabled={syncingSelected}>
                {syncingSelected ? <Loader2 size={14} className="animate-spin" /> : "Sinkronkan"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}

      {/* Preview koreksi stok pusat (Dialog, ramah HP, aksesibel) */}
      {centralPreview && (
        <Dialog open={Boolean(centralPreview)} onOpenChange={(open) => { if (!open) setCentralPreview(null); }}>
          <DialogContent className="w-full max-w-[640px] p-0">
            <div className="flex items-start justify-between gap-4 border-b border-border p-5">
              <div>
                <p className="text-xs font-bold uppercase tracking-wide text-amber-600">Preview perubahan stok pusat</p>
                <h2 className="mt-1 text-lg font-bold text-foreground">{centralPreview.label}</h2>
                <p className="mt-1 text-sm text-muted-foreground">Periksa foto dan SKU sebelum angka TikTok menggantikan stok pusat.</p>
              </div>
              <button onClick={() => setCentralPreview(null)} className="rounded-md px-2 py-1 text-sm text-muted-foreground hover:bg-muted">Tutup</button>
            </div>
            <div className="max-h-[60vh] overflow-auto p-5">
              <div className="overflow-hidden rounded-lg border border-border">
                <div className="bg-muted/60 text-left text-[11px] uppercase tracking-wide text-muted-foreground px-4 py-2 border-b border-border">
                  <div className="grid grid-cols-1 md:grid-cols-5 gap-2">
                    <div>Produk</div>
                    <div>SKU Pusat</div>
                    <div className="text-right">SKU TikTok</div>
                    <div className="text-right">Sekarang</div>
                    <div className="text-right">TikTok</div>
                  </div>
                </div>
                <div className="divide-y divide-border">
                  {centralPreview.updated.map((item) => (
                    <div key={item.mappingId} className="p-4">
                      <div className="grid grid-cols-1 md:grid-cols-5 gap-2 items-center">
                        <div className="flex min-w-[180px] items-center gap-3 text-sm">
                          {item.imageUrl ? (
                            <img src={item.imageUrl} alt={item.productName} className="h-10 w-10 rounded-md border border-border object-cover" />
                          ) : (
                            <div className="flex h-10 w-10 items-center justify-center rounded-md bg-muted text-[10px] text-muted-foreground">No foto</div>
                          )}
                          <div className="min-w-0">
                            <span className="font-semibold text-foreground truncate block">{item.productName}</span>
                            <span className="text-[10px] text-muted-foreground block mt-0.5">{item.sku}</span>
                          </div>
                        </div>
                        <div className="font-mono text-foreground text-sm">{item.sku}</div>
                        <div className="font-mono text-muted-foreground text-sm text-right">{item.channelSku}</div>
                        <div className="text-right font-semibold text-foreground text-sm">{fmtNumber(item.before)}</div>
                        <div className={`text-right font-bold text-sm ${item.before === item.after ? "text-muted-foreground" : "text-amber-600"}`}>{fmtNumber(item.after)}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              {centralPreview.skipped.length > 0 && (
                <div className="mt-4 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-200">
                  <b>{centralPreview.skipped.length} SKU dilewati:</b> {centralPreview.skipped.map((item) => `${item.sku} — ${item.reason}`).join("; ")}
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 border-t border-border p-5">
              <button onClick={() => setCentralPreview(null)} className="rounded-md border border-border px-4 py-2 text-sm font-medium text-foreground hover:bg-muted">Batal</button>
              <button onClick={confirmTikTokToCentral} disabled={syncingCentral || centralPreview.updated.length === 0} className="flex items-center gap-2 rounded-md bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50">
                {syncingCentral && <Loader2 size={14} className="animate-spin" />}
                {syncingCentral ? "Mengganti stok..." : `Konfirmasi ${centralPreview.updated.length} SKU`}
              </button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

/* ------------------------------ Modal mapping manual ------------------------------ */

type MasterOption = {
  id: string;
  name: string;
  variants: Array<{ id: string; sku: string; stock: number }>;
};

function MapUnmappedModal({
  target,
  onClose,
  onMapped,
}: {
  target: { accountId: string; accountLabel: string; product: UnmappedProduct; sku: UnmappedSku };
  onClose: () => void;
  onMapped: (accountId: string, platformProductId: string, channelSku: string, detail: string) => void;
}) {
  const channelSku = target.sku.skuId || target.sku.sellerSku || "";
  const [masters, setMasters] = useState<MasterOption[]>([]);
  const [loadingMasters, setLoadingMasters] = useState(true);
  const [mode, setMode] = useState<"existing" | "new-master" | "new-variant">("existing");
  const [variantId, setVariantId] = useState("");
  const [masterId, setMasterId] = useState("");
  const [name, setName] = useState(
    target.sku.skuName || target.sku.sellerSku || target.product.title || ""
  );
  const [sku, setSku] = useState("");
  const [stock, setStock] = useState("0");
  const [price, setPrice] = useState(target.sku.price !== null ? String(target.sku.price) : "");
  const [imageUrl, setImageUrl] = useState(target.sku.imageUrl || target.product.imageUrl || "");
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
        if (!res.ok) throw new Error(data?.error ?? "Gagal memuat produk master.");
        if (!cancelled) setMasters((data.products as MasterOption[]) ?? []);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Gagal memuat produk master.");
      } finally {
        if (!cancelled) setLoadingMasters(false);
      }
    }
    run();
    return () => {
      cancelled = true;
    };
  }, []);

  async function submit() {
    setSaving(true);
    setError(null);
    try {
      // channelSku kosong (seller_sku & sku.id TikTok dua-duanya kosong) tidak
      // bisa di-mapping — gagalkan cepat dengan pesan jelas, bukan 400 generik.
      if (!channelSku.trim()) {
        throw new Error("SKU TikTok ini tidak memiliki ID/Seller SKU sehingga tidak bisa di-mapping.");
      }
      const body: Record<string, unknown> = {
        accountId: target.accountId,
        channelSku,
        sellerSku: target.sku.sellerSku?.trim() || undefined,
      };
      if (mode === "existing") {
        if (!variantId) throw new Error("Pilih varian tujuan dulu.");
        body.variantId = variantId;
      } else {
        if (!sku.trim()) throw new Error("SKU pusat wajib diisi.");
        body.internalSku = sku.trim();
        const stockNum = Number(stock);
        if (!Number.isInteger(stockNum) || stockNum < 0) throw new Error("Stok harus bilangan bulat >= 0.");
        body.stock = stockNum;
        if (price.trim() !== "") {
          const priceNum = Number(price);
          if (!Number.isFinite(priceNum) || priceNum < 0) throw new Error("Harga tidak valid.");
          body.price = priceNum;
        }
        if (mode === "new-master") {
          if (!name.trim()) throw new Error("Nama produk master wajib diisi.");
          body.newProductName = name.trim();
          if (imageUrl.trim()) body.imageUrl = imageUrl.trim();
        } else {
          if (!masterId) throw new Error("Pilih produk master dulu.");
          body.masterProductId = masterId;
        }
      }
      const res = await authFetch("/api/inventory/mappings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error ?? "Gagal menyimpan mapping.");
      if (data?.reviewRequired) {
        setError("Hubungan perlu ditinjau di Hubungkan Produk. Stok belum digabung.");
        return;
      }
      if (data?.stockWarnings?.length) notify("warning", `Mapping tersimpan. Stok pesanan berikut perlu ditinjau:\n${data.stockWarnings.slice(0, 10).join("\n")}`);
      onMapped(target.accountId, target.product.platformProductId, channelSku, `"${channelSku}" → ${mode === "existing" ? masters.flatMap((m) => m.variants).find((v) => v.id === variantId)?.sku ?? variantId : sku.trim()}`);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal menyimpan mapping.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={true} onOpenChange={onClose}>
      <DialogContent className="p-0" showCloseButton>
        <div className="flex items-center justify-between border-b border-border px-5 py-3">
          <div className="pr-6 text-left">
            <h2 className="text-base font-bold text-foreground">Hubungkan Produk TikTok (Mapping)</h2>
            <p className="mt-0.5 text-sm text-muted-foreground">Pilih varian tujuan di katalog pusat atau buat produk master baru untuk menghubungkan SKU ini.</p>
          </div>
        </div>
        <div className="flex items-center gap-3 mt-2.5 p-2 rounded-lg bg-muted border border-border">
          {target.sku.imageUrl || target.product.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={target.sku.imageUrl || target.product.imageUrl || ""}
              alt={target.product.title ?? ""}
              className="w-12 h-12 rounded-md object-cover border border-border shrink-0"
            />
          ) : (
            <div className="w-12 h-12 rounded-md bg-muted-foreground/10 flex items-center justify-center text-muted-foreground shrink-0 border border-border">
              <PackageOpen size={20} />
            </div>
          )}
          <div className="min-w-0">
            <h3 className="text-xs font-bold text-foreground truncate">
              {target.sku.skuName || target.sku.sellerSku || target.product.title || "Varian TikTok"}
            </h3>
            <p className="text-[11px] text-muted-foreground truncate">{target.product.title} · {target.accountLabel}</p>
            <p className="text-[11px] text-muted-foreground">
              SKU penjual · {target.sku.sellerSku || "Belum tersedia"}<br />Kode TikTok · <span className="break-all font-mono font-semibold text-foreground">{channelSku}</span> · stok {fmtNumber(target.sku.stock)} · {fmtPrice(target.sku.price)}
            </p>
          </div>
        </div>

        <div className="mt-3 flex gap-2 text-xs font-semibold">
          {(
            [
              ["existing", "Varian sudah ada"],
              ["new-variant", "Varian baru"],
              ["new-master", "Produk baru"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setMode(key)}
              className={`px-3 py-1.5 rounded-md border ${
                mode === key
                  ? "bg-primary text-primary-foreground border-transparent"
                  : "bg-card text-foreground border-border hover:bg-muted"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="mt-3 flex flex-col gap-2.5">
          {mode === "existing" ? (
            <label className="text-xs font-semibold text-foreground flex flex-col gap-1">
              Varian tujuan
              <select
                value={variantId}
                onChange={(e) => setVariantId(e.target.value)}
                disabled={loadingMasters}
                className="border border-border rounded-md px-2 py-2 text-sm font-normal outline-none bg-card"
              >
                <option value="">{loadingMasters ? "Memuat..." : "— Pilih varian —"}</option>
                {masters.map((m) => (
                  <optgroup key={m.id} label={m.name}>
                    {m.variants.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.sku} (fisik {v.stock})
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
          ) : (
            <>
              {mode === "new-variant" ? (
                <label className="text-xs font-semibold text-foreground flex flex-col gap-1">
                  Produk master yang sudah ada
                  <select
                    value={masterId}
                    onChange={(e) => setMasterId(e.target.value)}
                    disabled={loadingMasters}
                    className="border border-border rounded-md px-2 py-2 text-sm font-normal outline-none bg-card"
                  >
                    <option value="">{loadingMasters ? "Memuat..." : "— Pilih produk master —"}</option>
                    {masters.map((m) => (
                      <option key={m.id} value={m.id}>{m.name}</option>
                    ))}
                  </select>
                </label>
              ) : (
                <>
                  <label className="text-xs font-semibold text-foreground flex flex-col gap-1">
                    Nama produk master baru
                    <input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="border border-border rounded-md px-2 py-2 text-sm font-normal outline-none"
                    />
                  </label>
                  <label className="text-xs font-semibold text-foreground flex flex-col gap-1">
                    URL gambar (opsional, dari TikTok)
                    <input
                      value={imageUrl}
                      onChange={(e) => setImageUrl(e.target.value)}
                      placeholder="https://..."
                      className="border border-border rounded-md px-2 py-2 text-sm font-normal outline-none"
                    />
                  </label>
                </>
              )}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                <label className="text-xs font-semibold text-foreground flex flex-col gap-1">
                  SKU pusat baru
                  <input maxLength={200} placeholder="MAX-DS-Yellow"
                    value={sku}
                    onChange={(e) => setSku(e.target.value)}
                    className="border border-border rounded-md px-2 py-2 text-sm font-mono font-normal outline-none"
                  />
                </label>
                <label className="text-xs font-semibold text-foreground flex flex-col gap-1">
                  Stok fisik awal (sesuai hitungan gudang)
                  <input
                    type="number"
                    min={0}
                    value={stock}
                    onChange={(e) => setStock(e.target.value)}
                    className="border border-border rounded-md px-2 py-2 text-sm font-normal outline-none"
                  />
                </label>
              </div>
              <label className="text-xs font-semibold text-foreground flex flex-col gap-1">
                Harga default / tayang (Rp, opsional)
                <input
                  type="number"
                  min={0}
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  placeholder={target.sku.price !== null ? String(target.sku.price) : "Ikut harga TikTok tampilan saja"}
                  className="border border-border rounded-md px-2 py-2 text-sm font-normal outline-none"
                />
              </label>
            </>
          )}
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
              {saving ? "Menyimpan..." : "Simpan mapping"}
            </button>
          </div>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------ Row (with expand) ------------------------------ */

function FragmentRow({
  row,
  name,
  deleted,
  isExpanded,
  busy,
  effectiveActive,
  onToggle,
  onExpand,
  onSyncRow,
  syncing,
  onSelect,
  selected,
  single,
  menuOpen,
  onMenuToggle,
}: {
  row: ListingRow;
  name: string;
  deleted: boolean;
  isExpanded: boolean;
  busy: boolean;
  effectiveActive: boolean;
  onToggle: () => void;
  onExpand: () => void;
  onSyncRow: () => void;
  syncing: boolean;
  onSelect: () => void;
  selected: boolean;
  single: boolean;
  menuOpen: boolean;
  onMenuToggle: () => void;
}) {
  const statusText = STATUS_LABEL[row.status ?? ""] ?? "Belum di-sync";
  const lastSync = row.lastSyncedAt ? fmtDate(row.lastSyncedAt) : "belum sync";
  const stockTitle =
    row.sharedStock ? "Varian yang memakai stok pusat sama dihitung sekali. Buka rincian untuk melihat stok tayang masing-masing SKU."
    : row.variants[0].platformStock !== null
      ? "Stok tayang TikTok (hasil sinkronisasi dari Stok Gudang Pusat)."
      : "Belum ada stok tayang dari platform; atur stok di Stok Gudang (Pusat).";

  return (
    <>
      <tr className="border-b border-border hover:bg-muted/50 align-top">
        <td className="px-5 py-4 pt-5">
          <input type="checkbox" className="w-4 h-4 rounded border-border" checked={selected} onChange={onSelect} />
        </td>

        <td className="px-5 py-4">
          <div className="flex gap-3">
            {row.master?.imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={row.master.imageUrl} alt={name} className="w-12 h-12 rounded object-cover bg-muted shrink-0" />
            ) : (
              <div className="w-12 h-12 bg-muted rounded flex items-center justify-center text-muted-foreground shrink-0">
                <PackageOpen size={18} />
              </div>
            )}
            <div className="max-w-[240px]">
              <div className="text-foreground font-bold leading-tight flex items-start gap-1.5">
                <span className="min-w-0 truncate" title={name}>{name}</span>
                {row.titleUnsynced && (
                  <span
                    className="shrink-0 inline-flex items-center gap-1 bg-muted text-muted-foreground text-[10px] font-bold px-1.5 py-0.5 rounded-full"
                    title="Judul asli di TikTok belum pernah tersinkron — menampilkan nama produk master. Klik Sinkron untuk menarik judul asli."
                  >
                    Judul belum sync
                  </span>
                )}
                {deleted && (
                  <span className="shrink-0 inline-flex items-center gap-1 bg-muted text-foreground text-[10px] font-bold px-1.5 py-0.5 rounded-full">
                    Del
                  </span>
                )}
              </div>
              <button
                onClick={onExpand}
                className="text-xs text-foreground hover:underline mt-1 inline-flex items-center gap-1"
              >
                {isExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                Lihat {row.variantCount} varian produk
              </button>
              {row.accountLabel && (
                <span className="inline-flex items-center gap-1 mt-1.5 text-[10px] font-bold bg-primary text-primary-foreground px-2 py-0.5 rounded-full">
                  TikTok Shop
                </span>
              )}
            </div>
          </div>
        </td>

        <td className="px-5 py-4">
          <div className="flex flex-col gap-1">
            <span
              className="w-fit"
              title={row.platformProductId ?? row.channelSku ?? undefined}
            >
              <StatusBadge status={effectiveActive ? "active" : "inactive"} />
            </span>
            <span className="text-[10px] text-muted-foreground max-w-[120px] truncate">
              {row.platformProductId ?? row.channelSku}
            </span>
          </div>
        </td>

        <td className="px-5 py-4 text-foreground font-semibold">
          {single ? row.channelSku ?? "-" : "-"}
          {!single && <span className="block text-[10px] text-muted-foreground font-normal">{row.variantCount} varian</span>}
        </td>

        <td className="px-5 py-4 text-foreground font-semibold whitespace-nowrap">
          {row.priceMin !== null && row.priceMin !== row.priceMax
            ? `${fmtPrice(row.priceMin)} – ${fmtPrice(row.priceMax)}`
            : fmtPrice(row.priceMin)}
        </td>

        <td className="px-5 py-4 text-foreground font-semibold whitespace-nowrap">
          <span className="cursor-help" title={stockTitle}>
            {fmtNumber(row.stockTotal)}
          </span>
          {row.stockTotal === 0 && <StatusBadge status="out" className="ml-2" />}
          {row.sharedStock && <span className="block text-[10px] font-normal text-muted-foreground">Stok bersama, dihitung sekali</span>}
          <span className="block text-[10px] text-muted-foreground font-normal">{row.accountLabel}</span>
        </td>

        <td className="px-5 py-4">
          {row.master ? (
            <Link
              href={`/products?highlight=${encodeURIComponent(row.master.id ?? "")}`}
              className="text-xs font-semibold text-foreground hover:underline inline-flex items-center gap-1"
            >
              {row.master.name ?? "-"} <ExternalLink size={11} />
            </Link>
          ) : (
            <span className="text-xs text-muted-foreground">-</span>
          )}
        </td>

        <td className="px-5 py-4">
          <div className="flex items-center gap-2">
            <button
              onClick={onToggle}
              disabled={busy || !row.platformProductId || deleted}
              className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                effectiveActive ? "bg-muted-foreground" : "bg-muted"
              } disabled:opacity-50 disabled:cursor-not-allowed`}
              role="switch"
              aria-checked={effectiveActive}
              title={
                !row.platformProductId
                  ? "Belum di-sync — refresh status baris dulu."
                  : effectiveActive
                    ? "Aktif di TikTok Shop"
                    : "Nonaktif di TikTok Shop"
              }
            >
              {busy ? (
                <Loader2 size={11} className="text-primary-foreground mx-auto animate-spin" />
              ) : (
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-card shadow transition-transform ${
                    effectiveActive ? "translate-x-[18px]" : "translate-x-0.5"
                  }`}
                />
              )}
            </button>
            <span className="text-[10px] text-muted-foreground max-w-[90px] leading-tight">
              {busy ? "proses..." : statusText}
            </span>
          </div>
        </td>

        <td className="px-5 py-4 text-right">
          <div className="inline-flex items-center gap-1">
            <button
              onClick={onSyncRow}
              disabled={syncing}
              title="Sync ulang status dari TikTok Shop"
              className="p-1.5 rounded-md border border-border text-foreground hover:bg-muted disabled:opacity-50"
            >
              {syncing ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
            </button>
            <button
              onClick={onExpand}
              className="p-1.5 rounded-md border border-border text-foreground hover:bg-muted"
              title="Detail varian"
            >
              {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
            <div className="relative">
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onMenuToggle();
                }}
                className={`p-1.5 rounded-md border text-foreground hover:bg-muted ${menuOpen ? "border-border bg-muted" : "border-border"}`}
                title="Atur"
              >
                <MoreVertical size={14} />
              </button>
              {menuOpen && (
                <div
                  className="absolute right-0 top-9 z-20 w-44 bg-card border border-border rounded-md shadow-lg py-1"
                  onClick={(e) => e.stopPropagation()}
                >
                  <Link
                    href={`/products/marketplace/tiktok/${encodeURIComponent(row.variants[0]?.mappingId ?? "")}/edit`}
                    className="block w-full text-left px-3 py-2 text-sm text-foreground hover:bg-muted"
                  >
                    Ubah
                    <span className="block text-[10px] text-muted-foreground">Edit & publish ke TikTok Shop</span>
                  </Link>
                  <button
                    onClick={onSyncRow}
                    className="block w-full text-left px-3 py-2 text-sm text-foreground hover:bg-muted"
                  >
                    Sync ulang status
                  </button>
                  <button
                    onClick={onExpand}
                    className="block w-full text-left px-3 py-2 text-sm text-foreground hover:bg-muted"
                  >
                    Detail varian
                  </button>
                </div>
              )}
            </div>
          </div>
          <span className="block text-[10px] text-muted-foreground mt-1">{lastSync}</span>
        </td>
      </tr>

      {isExpanded && (
        <tr className="bg-muted/70 border-b border-border">
          <td colSpan={9} className="px-5 py-4">
            <div className="mb-2 text-xs font-bold text-muted-foreground uppercase tracking-wide">
              Varian — {row.accountLabel}
            </div>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[10px] text-muted-foreground uppercase tracking-wide border-b border-border">
                  <th className="py-2 pr-4">SKU pusat</th>
                  <th className="py-2 pr-4">Atribut</th>
                  <th className="py-2 pr-4">SKU Penjual</th>
                  <th className="py-2 pr-4">Kode TikTok</th>
                  <th className="py-2 pr-4">Harga</th>
                  <th className="py-2 pr-4">Stok</th>
                  <th className="py-2 pr-4">Status Platform</th>
                  <th className="py-2">Sync Terakhir</th>
                </tr>
              </thead>
              <tbody>
                {row.variants.map((v) => (
                  <tr key={v.mappingId} className="border-b border-border last:border-0">
                    <td className="py-2 pr-4 text-foreground font-semibold">
                      <div className="flex items-center gap-2">
                        <div className="h-10 w-10 rounded-md border border-border bg-muted shrink-0 flex items-center justify-center">
                          {v.imageUrl ?? row.master?.imageUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={v.imageUrl ?? row.master?.imageUrl ?? ""} alt="" className="h-10 w-10 rounded-md border border-border object-cover" />
                          ) : (
                            <span className="text-[10px] text-muted-foreground">–</span>
                          )}
                        </div>
                        <span>{v.sku}</span>
                      </div>
                    </td>
                    <td className="py-2 pr-4 text-foreground">{v.attributes ?? "–"}</td>
                    <td className="py-2 pr-4 font-mono text-foreground">{v.sellerSku ?? "–"}</td>
                    <td className="py-2 pr-4 text-muted-foreground">{v.channelSku}</td>
                    <td className="py-2 pr-4 text-foreground font-semibold">{fmtPrice(v.price)}</td>
                    <td className="py-2 pr-4 text-foreground">{fmtNumber(v.stock)}</td>
                    <td className="py-2 pr-4">
                      <span className="text-[10px] font-bold text-foreground">
                        {STATUS_LABEL[v.status ?? ""] ?? "Belum di-sync"}
                      </span>
                    </td>
                    <td className="py-2 text-xs text-muted-foreground">{fmtDate(v.lastSyncedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </td>
        </tr>
      )}
    </>
  );
}
