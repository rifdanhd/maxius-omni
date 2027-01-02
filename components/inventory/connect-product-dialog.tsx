"use client";

import { useCallback, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ImageIcon,
  Info,
  Link2,
  Loader2,
  Package,
  Search,
  Store as StoreIcon,
} from "lucide-react";
import { authFetch } from "@/lib/utils/api-client";
import { notify } from "@/components/ui/notify";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { VariantThumbnail } from "@/components/ui/variant-thumbnail";
import { ErrorFeedback } from "@/components/ui/feedback";

type Account = { id: string; label: string; platform: string };
type CentralVariant = {
  id: string;
  sku: string;
  name?: string | null;
  stock: number;
  safetyStock: number;
  masterProduct: { id: string; name: string; imageUrl?: string | null };
};
type Listing = {
  id: string;
  channelSku: string;
  sellerSku?: string | null;
  platformTitle?: string | null;
  imageUrl?: string | null;
  attributes?: string | null;
  updatedAt?: string;
  isOrphan?: boolean;
  account: Account | null;
  variant: CentralVariant | null;
};
type Attributes = { color: string | null; size: string | null; pack: string | null; tokens: string[] };
type Conflict = { field: "warna" | "ukuran" | "isi paket"; listingValue: string; candidateValue: string };

const COLORS: Array<[string, string[]]> = [
  ["Merah", ["merah", "red"]],
  ["Putih", ["putih", "white"]],
  ["Oren", ["oren", "oranye", "orange"]],
  ["Biru Muda", ["biru muda", "biru-muda", "light blue", "baby blue"]],
  ["Hitam", ["hitam", "black"]],
  ["Stabilo", ["stabilo", "neon", "fluorescent", "hijau stabilo"]],
  ["Turkis", ["turkis", "turquoise", "teal"]],
  ["Navy", ["navy", "biru tua", "dark blue"]],
  ["Biru", ["biru", "blue"]],
  ["Kuning", ["kuning", "yellow"]],
  ["Hijau", ["hijau", "green"]],
  ["Abu-abu", ["abu-abu", "abu abu", "grey", "gray"]],
  ["Pink", ["pink", "merah muda"]],
  ["Coklat", ["coklat", "brown"]],
  ["Ungu", ["ungu", "purple"]],
];
const COLOR_ALIASES = COLORS.flatMap(([, aliases]) => aliases).sort((a, b) => b.length - a.length);
const SIZE_WORDS = /\b(x{1,4}[sl]|[sml]|[2-5]xl|\d+(?:[.,]\d+)?\s*(?:cm|mm)|(?:size|ukuran)\s*:?\s*\d+)\b/i;
const PACK_WORDS = /(\d+\s*(?:pcs|buah|pack|pasang|set|potong|lembar|box|pasang|biji)|isi\s*\d+|\d+\s*in\s*1)/i;

const normalize = (value: string) => value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[\s/_]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");

function parseAttributes(...values: Array<string | null | undefined>): Attributes {
  const text = values.filter(Boolean).join(", ");
  const normalized = normalize(text);
  const tokens = text
    .split(/[,;/|]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  let color: string | null = null;
  for (const alias of COLOR_ALIASES) {
    const clean = normalize(alias);
    if (new RegExp(`(?:^|[^a-z0-9])${clean.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:$|[^a-z0-9])`).test(normalized)) {
      color = COLORS.find(([, aliases]) => aliases.includes(alias))![0];
      break;
    }
  }
  const segment = /\b(anak|kids?|child|junior)\b/i.test(text) ? "Anak"
    : /\b(dewasa|adult)\b/i.test(text) ? "Dewasa" : /\bbalita\b/i.test(text) ? "Balita" : null;
  const measure = text.match(SIZE_WORDS)?.[0].toUpperCase().replace(/^(SIZE|UKURAN)\s*:?\s*/, "").replace(/\s+/g, "");
  const size = [segment, measure].filter(Boolean).join(" ") || null;
  const pack = text.match(PACK_WORDS)?.[0].toLowerCase().replace(/\s+/g, "") || null;
  return { color, size, pack, tokens };
}

function listingAttributes(row?: Listing) {
  return parseAttributes(row?.attributes?.trim() || row?.platformTitle);
}

function findConflicts(listingAttrs: Attributes, candidateAttrs: Attributes): Conflict[] {
  const conflicts: Conflict[] = [];
  if (listingAttrs.color && candidateAttrs.color && listingAttrs.color !== candidateAttrs.color) {
    conflicts.push({ field: "warna", listingValue: listingAttrs.color, candidateValue: candidateAttrs.color });
  }
  if (listingAttrs.size && candidateAttrs.size && listingAttrs.size !== candidateAttrs.size) {
    conflicts.push({ field: "ukuran", listingValue: listingAttrs.size, candidateValue: candidateAttrs.size });
  }
  if (listingAttrs.pack && candidateAttrs.pack && listingAttrs.pack !== candidateAttrs.pack) {
    conflicts.push({ field: "isi paket", listingValue: listingAttrs.pack, candidateValue: candidateAttrs.pack });
  }
  return conflicts;
}

function AttributeChips({ attributes }: { attributes: Attributes }) {
  const items = [
    attributes.color && `Warna: ${attributes.color}`,
    attributes.size && `Ukuran: ${attributes.size}`,
    attributes.pack && `Isi: ${attributes.pack}`,
  ].filter(Boolean) as string[];
  if (!items.length) return <span className="text-xs text-muted-foreground">Atribut belum tersedia</span>;
  return <div className="flex flex-wrap gap-1.5">{items.map((item) => <span key={item} className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground">{item}</span>)}</div>;
}

function Photo({ src, alt, size = 56 }: { src?: string | null; alt: string; size?: number }) {
  return src ? (
    <VariantThumbnail src={src} alt={alt} size={size} />
  ) : (
    <div style={{ width: size, height: size }} className="flex shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
      <ImageIcon size={Math.round(size / 3)} aria-hidden="true" />
    </div>
  );
}

function Stepper({ step }: { step: 1 | 2 | 3 }) {
  const steps = ["Pilih produk marketplace", "Pilih SKU dan varian gudang", "Periksa dan konfirmasi"];
  return (
    <ol className="grid gap-2 sm:grid-cols-3" aria-label="Tahapan hubungkan produk">
      {steps.map((label, index) => {
        const current = step === index + 1;
        const done = step > index + 1;
        return (
          <li key={label} aria-current={current ? "step" : undefined} className={`${current ? "flex" : "hidden sm:flex"} items-center gap-2 rounded-lg border px-3 py-2 text-xs ${current ? "border-primary bg-primary/5 font-semibold text-foreground" : done ? "border-border bg-muted/40 text-foreground" : "border-border text-muted-foreground"}`}>
            <span className={`hidden size-5 shrink-0 items-center sm:flex justify-center rounded-full text-[11px] font-bold ${current ? "bg-primary text-primary-foreground" : done ? "bg-success text-success-foreground" : "bg-muted text-muted-foreground"}`}>
              {done ? <Check size={12} /> : index + 1}
            </span>
            <span className="min-w-0"><span className="sm:hidden">Langkah {step}/3 · </span>{label}</span>
          </li>
        );
      })}
    </ol>
  );
}

async function request<T>(path: string, body?: unknown): Promise<T> {
  const res = await authFetch(path, body === undefined
    ? { cache: "no-store" }
    : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error ?? `Gagal (${res.status})`);
  return data as T;
}

export function ConnectProductDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialListing: Listing | null;
  listings: Listing[];
  variants: CentralVariant[];
  stores: Array<{ id: string; name: string; platform: string }>;
  onSaved: () => Promise<void>;
}) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      {props.open && <ConnectProductFlow key={props.initialListing?.id ?? "new"} {...props} />}
    </Dialog>
  );
}

function ConnectProductFlow({ onOpenChange, initialListing, listings, variants, stores, onSaved }: {
  onOpenChange: (open: boolean) => void;
  initialListing: Listing | null;
  listings: Listing[];
  variants: CentralVariant[];
  stores: Array<{ id: string; name: string; platform: string }>;
  onSaved: () => Promise<void>;
}) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [selectedIds, setSelectedIds] = useState<string[]>(initialListing ? [initialListing.id] : []);
  const [listingQuery, setListingQuery] = useState("");
  const [listingStore, setListingStore] = useState("all");
  const [variantQuery, setVariantQuery] = useState("");
  const [targetId, setTargetId] = useState("");
  const [createNew, setCreateNew] = useState(false);
  const [newSku, setNewSku] = useState("");
  const [newName, setNewName] = useState("");
  const [newStock, setNewStock] = useState("");
  const [acknowledge, setAcknowledge] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const storeName = useCallback((id?: string | null) =>
    stores.find((store) => store.id === id)?.name
    ?? listings.find((row) => row.account?.id === id)?.account?.label
    ?? "Toko tidak diketahui", [stores, listings]);

  const [limit, setLimit] = useState(30);
  const [variantLimit, setVariantLimit] = useState(24);
  const chosen = useMemo(() => {
    const byId = new Map(listings.map(row => [row.id, row]));
    if (initialListing?.isOrphan) byId.set(initialListing.id, initialListing);
    return selectedIds.flatMap(id => {
      const item = byId.get(id);
      return item ? [item] : [];
    });
  }, [initialListing, listings, selectedIds]);
  const primary = chosen[0];
  const primaryAttrs = useMemo(() => listingAttributes(primary), [primary]);
  const matches = useMemo(() => {
    const q = listingQuery.trim().toLowerCase();
    const key = primary?.sellerSku?.trim().toUpperCase();
    return listings.filter(row => {
      if (!row.account || row.id === primary?.id) return false;
      if (listingStore !== "all" && row.account.id !== listingStore) return false;
      if (q) return [row.channelSku, row.sellerSku, row.platformTitle, row.attributes, row.account.label, row.variant?.sku]
        .some(value => value?.toLowerCase().includes(q));
      if (listingStore !== "all") return true;
      return primary ? Boolean(key && row.sellerSku?.trim().toUpperCase() === key) : !row.variant;
    });
  }, [listings, primary, listingQuery, listingStore]);
  const visibleGroup = matches.slice(0, limit);
  function changeSelection(ids: string[]) {
    setSelectedIds(ids);
    setTargetId("");
    setAcknowledge(false);
    setError(null);
    if (ids[0] !== selectedIds[0]) {
      setListingQuery("");
      setListingStore("all");
      setLimit(30);
      setCreateNew(false);
      setNewStock("");
      setNewSku("");
      setNewName("");
      setVariantQuery("");
      setVariantLimit(24);
    }
  }

  const selectedAttrs = useMemo(() => chosen.map(listingAttributes), [chosen]);
  const mismatch = (["color", "size", "pack"] as const).flatMap(key => {
    const values = new Set(selectedAttrs.map(attrs => attrs[key]).filter(Boolean));
    return values.size > 1 ? [[...values].join(" / ")] : [];
  });
  const selectionError = chosen.length > 250 ? "Pilih maksimal 250 listing."
    : chosen.length > 1 && chosen.some(row => row.isOrphan || !row.sellerSku?.trim())
      ? "Hubungkan kode pesanan atau listing tanpa SKU penjual satu per satu."
    : mismatch.length ? "Pisahkan varian yang berbeda sebelum lanjut. Periksa " + mismatch.join(" · ") : "";
  const canCreate = chosen.length === 1 && !primary?.variant;
  const linkedLabels = useMemo(() => {
    const labels = new Map<string, Set<string>>();
    for (const row of listings) {
      const label = row.attributes?.trim();
      if (!row.variant || !label) continue;
      const group = labels.get(row.variant.id) ?? new Set<string>();
      group.add(label);
      labels.set(row.variant.id, group);
    }
    return labels;
  }, [listings]);

  const ranked = useMemo(() => {
    if (!primary) return [];
    return variants.map((variant) => {
      const attrs = parseAttributes(variant.name, variant.sku.replace(/[_.-]/g, " "));
      const labels = [...(linkedLabels.get(variant.id) ?? [])];
      const comparisons = [attrs, ...labels.map(label => parseAttributes(label))];
      const differences = comparisons.flatMap(other => selectedAttrs.flatMap(item => findConflicts(item, other)));
      const conflicts = [...new Map(differences.map(c => [JSON.stringify(c), c])).values()];
      const score = (primaryAttrs.color && attrs.color === primaryAttrs.color ? 3 : 0)
        + (primaryAttrs.size && attrs.size === primaryAttrs.size ? 2 : 0)
        + (primaryAttrs.pack && attrs.pack === primaryAttrs.pack ? 2 : 0)
        + (variant.masterProduct.name.toLowerCase().includes((primary.platformTitle ?? "").split(" ")[0]?.toLowerCase() ?? "") ? 1 : 0);
      return { variant, attrs, conflicts, score, labels };
    }).sort((a, b) => Number(b.conflicts.length === 0) - Number(a.conflicts.length === 0) || b.score - a.score);
  }, [variants, primary, selectedAttrs, primaryAttrs, linkedLabels]);

  const recommended = variantQuery.trim() ? [] : ranked.filter((item) => item.conflicts.length === 0 && item.score >= 2).slice(0, 4);
  const visibleRanked = ranked.filter((item) => {
    if (recommended.includes(item)) return false;
    const q = variantQuery.trim().toLowerCase();
    return !q || [item.variant.sku, item.variant.name, item.variant.masterProduct.name, item.attrs.color, item.attrs.size, ...item.labels].some((value) => value?.toLowerCase().includes(q));
  });
  const effectiveTargetId = createNew ? "" : targetId;
  const selectedCandidate = ranked.find((item) => item.variant.id === effectiveTargetId) ?? null;
  const conflicts = createNew
    ? findConflicts(primaryAttrs, parseAttributes(newSku.replace(/[_.-]/g, " "), newName))
    : selectedCandidate?.conflicts ?? [];
  const validTarget = createNew
    ? canCreate && !!newSku.trim() && newSku.trim().length <= 200 && /^\d+$/.test(newStock) && Number(newStock) <= 2147483647
    : !!selectedCandidate;

  async function save() {
    if (saving || !primary || selectionError || !validTarget || !acknowledge) return;
    setSaving(true);
    setError(null);
    try {
      if (createNew || primary.isOrphan) {
        const result = await request<{ mapping?: { variantId?: string }; reviewRequired?: boolean; stockWarnings?: string[] }>("/api/inventory/mappings", {
          accountId: primary.account?.id,
          channelSku: primary.channelSku,
          ...(createNew ? {
            internalSku: newSku.trim().toUpperCase(),
            newProductName: newName.trim() || primary.platformTitle || undefined,
            stock: Number(newStock),
          } : { variantId: effectiveTargetId }),
        });
        if (result.stockWarnings?.length) notify("warning", result.stockWarnings.join("\n"));
        if (result.reviewRequired) {
          if (!result.stockWarnings?.length) notify("warning", "Menunggu tinjauan. Hubungan belum aktif.");
        } else {
          if (!result.mapping?.variantId) throw new Error("Hubungan belum dapat dikonfirmasi. Muat ulang daftar.");
          notify("success", "Produk terhubung ke SKU pusat.");
        }
      } else {
        if (chosen.some(row => !row.updatedAt)) throw new Error("Muat ulang data listing sebelum menyimpan.");
        const result = await request<{ ok: boolean; updated: number }>("/api/inventory/mappings/connect", {
          sellerSku: null,
          variantId: effectiveTargetId,
          acknowledge,
          listings: chosen.map(row => ({
            id: row.id, sellerSku: row.sellerSku ?? null, variantId: row.variant?.id ?? null, updatedAt: row.updatedAt,
          })),
        });
        if (!result.ok || !Number.isInteger(result.updated)) throw new Error("Muat ulang untuk memeriksa hasil penyimpanan.");
        notify("success", result.updated ? result.updated + " hubungan diperbarui. Stok pusat tetap." : "Semua listing sudah terhubung ke SKU ini.");
      }
      onOpenChange(false);
      await onSaved().catch(() => notify("warning", "Muat ulang daftar untuk melihat hasil penyimpanan."));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Hubungan belum tersimpan.");
    } finally {
      setSaving(false);
    }
  }

  const footer = (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border pt-2 sm:pt-4">
      <div role="status" className="max-h-16 max-w-full overflow-auto text-xs [overflow-wrap:anywhere] text-muted-foreground">
        {selectionError ? <strong className="text-destructive">{selectionError}</strong> : step === 1 ? `${chosen.length} produk dipilih` : step === 2 ? createNew ? "Membuat varian gudang baru" : selectedCandidate ? `Target: ${selectedCandidate.variant.sku}` : "Pilih varian gudang" : `${chosen.length} listing → satu stok fisik`}
      </div>
      <div className="ms-auto flex max-w-full items-center justify-end gap-1 max-sm:[&_button]:min-h-10 max-sm:[&_button]:px-2 max-sm:[&_button]:text-xs sm:w-auto sm:gap-2">
        {step > 1 && <Button variant="outline" onClick={() => { setError(null); setAcknowledge(false); setStep((s) => (s - 1) as 1 | 2); }} disabled={saving}><ArrowLeft size={15} /> Kembali</Button>}
        {step < 3 ? (
          <Button onClick={() => { setError(null); if (step === 2) setTargetId(effectiveTargetId); setStep((s) => (s + 1) as 2 | 3); }} disabled={saving || !!selectionError || !chosen.length || (step === 2 && !validTarget)}>
            Lanjut <ArrowRight size={15} />
          </Button>
        ) : (
          <Button onClick={save} disabled={saving || !acknowledge || !validTarget || !!selectionError}>
            {saving ? <Loader2 size={15} className="animate-spin" /> : <Link2 size={15} />} Simpan hubungan
          </Button>
        )}
      </div>
    </div>
  );

  return (
    <DialogContent className="flex max-h-[96dvh] max-w-[calc(100%-1rem)] flex-col gap-2 overflow-hidden p-3 sm:max-w-5xl sm:gap-4 md:p-6">
        <DialogHeader className="text-start">
          <DialogTitle className="flex items-center gap-2 text-lg">
            <Link2 size={18} className="text-primary" /> Hubungkan Produk
          </DialogTitle>
          <DialogDescription className="sr-only sm:not-sr-only sm:text-xs text-muted-foreground">
            Satu stok fisik gudang dapat dipakai bersama oleh beberapa listing toko. Stok Anak dan Dewasa tetap terpisah bila barangnya berbeda.
          </DialogDescription>
        </DialogHeader>
        <Stepper step={step} />
        {error && <ErrorFeedback error={error} />}

        <div key={step} className="min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto [overflow-wrap:anywhere] pe-1">
          {step === 1 && (
            <>
              {primary ? (
                <section className="flex items-start gap-3 rounded-xl border border-primary/30 bg-primary/5 p-3 sm:p-4">
                  <Photo src={primary.imageUrl} alt={primary.platformTitle || primary.channelSku} size={56} />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 rounded-full bg-background px-2.5 py-1 text-xs font-semibold text-foreground"><StoreIcon size={12} /> {storeName(primary.account?.id)}</span>
                      {primary.account?.platform && <span className="rounded-full bg-muted px-2 py-1 text-[11px] text-muted-foreground">{primary.account.platform === "TIKTOK_SHOP" ? "TikTok Shop" : primary.account.platform === "SHOPEE" ? "Shopee" : primary.account.platform}</span>}
                    </div>
                    <h3 className="text-base font-semibold text-foreground">{primary.platformTitle || "Nama produk belum tersedia"}</h3>
                    <p className="text-xs text-muted-foreground">SKU penjual: <strong className="font-mono text-foreground">{primary.sellerSku || "Belum tersimpan"}</strong> · ID listing: <span className="font-mono">{primary.channelSku}</span></p>
                    <p className="text-sm font-medium">{primary.attributes}</p>
                    {!primary.attributes && <AttributeChips attributes={primaryAttrs} />}
                    <p className="text-xs text-muted-foreground">SKU pusat saat ini: {primary.variant ? <strong className="font-mono text-foreground">{primary.variant.sku}</strong> : <span className="text-warning">Belum terhubung</span>}</p>
                  </div>
                </section>
              ) : null}
              {chosen.length > 0 && <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => changeSelection([])}>Pilih ulang produk</Button>
                {chosen.slice(1).map(item => <button type="button" key={item.id} className="rounded-lg border px-2 py-1 text-xs" onClick={() => changeSelection(selectedIds.filter(id => id !== item.id))}>
                  Hapus pilihan · {item.account?.label} · {item.channelSku} ×
                </button>)}
              </div>}

              <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-semibold">{primary ? "Tambahkan listing lain bila perlu" : "Pilih satu produk toko"}</h4>
                    <p className="text-xs text-muted-foreground">{primary ? "Cari juga SKU yang berbeda. Centang hanya barang dengan warna, ukuran dan isi paket yang sama." : "Daftar awal memuat produk yang belum terhubung. Cari nama atau kode untuk melihat semua produk."}</p>
                  </div>
                  <div className="grid w-full min-w-0 gap-2 sm:grid-cols-2">
                    <div className="relative min-w-0">
                      <Search size={14} className="absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                      <input value={listingQuery} onChange={(e) => { setListingQuery(e.target.value); setLimit(30); }} placeholder="Cari produk, SKU, warna" aria-label={primary ? "Cari listing terkait" : "Cari produk marketplace"} className="h-10 w-full rounded-lg border border-input bg-background ps-8 pe-3 text-xs" />
                    </div>
                    <select value={listingStore} onChange={(e) => { setListingStore(e.target.value); setLimit(30); }} aria-label="Filter toko listing" className="h-10 w-full min-w-0 rounded-lg border border-input bg-background px-2 text-xs">
                      <option value="all">Semua toko</option>
                      {stores.map((store) => <option key={store.id} value={store.id}>{store.name} · {store.platform === "TIKTOK_SHOP" ? "TikTok Shop" : store.platform}</option>)}
                    </select>
                  </div>
                </div>
                {visibleGroup.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-border p-6 text-center text-xs text-muted-foreground">{primary ? "Tidak ada hasil lain. Cari dengan kode toko atau lanjutkan dengan pilihan sekarang." : "Tidak ada produk yang cocok. Ubah pencarian atau pilih toko lain."}</p>
                ) : (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {visibleGroup.map((row) => {
                      const checked = selectedIds.includes(row.id);
                      const attrs = listingAttributes(row);
                      return (
                        <label key={row.id} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors ${checked ? "border-primary bg-primary/5" : "border-border hover:bg-muted/30"}`}>
                          <input type="checkbox" checked={checked} onChange={(e) => changeSelection(e.target.checked ? [...selectedIds, row.id] : selectedIds.filter(id => id !== row.id))} className="mt-1 size-4 shrink-0 accent-primary" />
                          <Photo src={row.imageUrl} alt={row.platformTitle || row.channelSku} size={44} />
                          <div className="min-w-0 flex-1 space-y-1">
                            <p className="text-xs font-semibold text-muted-foreground">{storeName(row.account?.id)} · {row.account?.platform === "TIKTOK_SHOP" ? "TikTok Shop" : row.account?.platform}</p>
                            <p className="truncate text-sm font-medium text-foreground">{row.platformTitle || row.channelSku}</p>
                            <p className="font-mono text-xs text-muted-foreground">{row.attributes || "Atribut belum tersedia"} · SKU {row.sellerSku || "—"} · ID {row.channelSku} · {row.variant?.sku ?? "belum terhubung"}</p>
                            <AttributeChips attributes={attrs} />
                          </div>
                        </label>
                      );
                    })}
                  </div>
                )}
                {matches.length > limit && <Button type="button" variant="outline" onClick={() => setLimit(n => n + 30)}>Lihat lainnya ({limit} dari {matches.length})</Button>}
              </section>
            </>
          )}

          {step === 2 && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-semibold">Pilih SKU pusat</h4>
                  <p className="text-xs text-muted-foreground">Cocokkan warna, ukuran, dan isi paket dengan barang di gudang.</p>
                </div>
                {canCreate ? <Button variant={createNew ? "default" : "outline"} size="sm" onClick={() => { setCreateNew((v) => !v); setTargetId(""); setAcknowledge(false); }}>
                  <Package size={14} /> {createNew ? "Batal buat baru" : "Buat varian baru"}
                </Button> : <p className="text-xs text-muted-foreground">Untuk membuat SKU baru, pilih satu listing yang belum terhubung terlebih dahulu.</p>}
              </div>

              {createNew ? (
                <section className="grid grid-cols-1 gap-3 rounded-xl border border-border bg-muted/20 p-4 sm:grid-cols-2">
                  <label className="space-y-1 text-xs font-medium">SKU pusat baru <span className="text-destructive">*</span>
                    <input value={newSku} onChange={(e) => setNewSku(e.target.value)} placeholder="Mis. MAX-KS-MERAH" className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm font-mono" />
                  </label>
                  <label className="space-y-1 text-xs font-medium">Nama produk gudang
                    <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder={primary?.platformTitle || "Nama produk"} className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm" />
                  </label>
                  <label className="space-y-1 text-xs font-medium">Stok fisik awal (satu gudang)
                    <input type="number" required min={0} max={2147483647} step={1} placeholder="Hasil hitung fisik" value={newStock} onChange={(e) => setNewStock(e.target.value)} className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm" />
                  </label>
                  <p className="self-end text-xs leading-relaxed text-muted-foreground">Isi hasil hitung gudang. Masukkan 0 hanya jika sudah dipastikan kosong. Hubungkan toko lain setelah SKU dibuat.</p>
                </section>
              ) : (
                <>
                    <div className="relative">
                      <Search size={14} className="absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                      <input value={variantQuery} onChange={(e) => { setVariantQuery(e.target.value); setVariantLimit(24); setTargetId(""); }} placeholder="Cari SKU pusat, nama produk, atau warna" aria-label="Cari varian gudang" className="h-10 w-full rounded-lg border border-input bg-background ps-9 pe-3 text-sm" />
                    </div>
                  {recommended.length > 0 && (
                    <section className="space-y-2">
                      <p className="text-xs font-semibold text-success">Saran berdasarkan atribut</p>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {recommended.map(({ variant, attrs, score }) => (
                          <VariantOption key={variant.id} variant={variant} attrs={attrs} conflicts={[]} selected={effectiveTargetId === variant.id} onSelect={() => { setTargetId(variant.id); setAcknowledge(false); }} badge={score >= 5 ? "Beberapa atribut cocok" : "Cocok sebagian"} />
                        ))}
                      </div>
                    </section>
                  )}
                  <section className="space-y-2">
                    {visibleRanked.length === 0 && !recommended.length ? (
                      <p className="rounded-lg border border-dashed border-border p-6 text-center text-xs text-muted-foreground">Tidak ada varian gudang yang cocok dengan pencarian.</p>
                    ) : (
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {visibleRanked.slice(0, variantLimit).map(({ variant, attrs, conflicts: variantConflicts }) => (
                          <VariantOption key={variant.id} variant={variant} attrs={attrs} conflicts={variantConflicts} selected={effectiveTargetId === variant.id} onSelect={() => { setTargetId(variant.id); setAcknowledge(false); }} />
                        ))}
                      </div>
                    )}
                    {visibleRanked.length > variantLimit && (
                      <Button type="button" variant="outline" onClick={() => setVariantLimit(n => n + 24)}>
                        Lihat SKU lainnya ({variantLimit} dari {visibleRanked.length})
                      </Button>
                    )}
                  </section>
                </>
              )}
            </>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <section className="rounded-xl border border-border p-4">
                <h4 className="mb-3 text-sm font-semibold">Produk marketplace</h4>
                <div className="space-y-2">
                  {chosen.map((row) => (
                    <div key={row.id} className="flex flex-wrap items-center gap-3 rounded-lg bg-muted/30 p-2.5">
                      <Photo src={row.imageUrl} alt={row.platformTitle || row.channelSku} size={44} />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-medium text-muted-foreground">{storeName(row.account?.id)} · {row.account?.platform}</p>
                        <p className="text-sm font-medium">{row.platformTitle || row.channelSku}</p>
                        <p className="font-mono text-[11px] text-muted-foreground">SKU {row.sellerSku || "—"} · ID {row.channelSku}</p>
                        <p className="text-xs font-semibold">{row.attributes}</p>
                        <AttributeChips attributes={listingAttributes(row)} />
                      </div>
                      <span className="w-full text-xs text-muted-foreground sm:w-auto sm:max-w-48">{row.variant?.sku ? `Saat ini ${row.variant.sku}` : "Belum terhubung"}</span>
                    </div>
                  ))}
                </div>
              </section>

              <div className="flex items-center justify-center text-primary"><ArrowRight size={18} className="rotate-90 sm:rotate-0" /></div>

              <section className="rounded-xl border border-primary/30 bg-primary/5 p-4">
                <h4 className="mb-3 text-sm font-semibold">Varian gudang tujuan</h4>
                {createNew ? (
                  <div className="flex items-center gap-3">
                    <Photo src={primary?.imageUrl} alt={newSku} size={56} />
                    <div>
                      <p className="text-sm font-semibold">{newName.trim() || primary?.platformTitle || "Varian baru"}</p>
                      <p className="font-mono text-xs text-muted-foreground">{newSku.trim().toUpperCase()}</p>
                      <p className="mt-1 text-xs text-muted-foreground">Stok fisik awal: {Number(newStock) || 0} · satu gudang</p>
                    </div>
                  </div>
                ) : selectedCandidate ? (
                  <div className="flex items-center gap-3">
                    <Photo src={selectedCandidate.variant.masterProduct.imageUrl ?? primary?.imageUrl} alt={selectedCandidate.variant.masterProduct.name} size={56} />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold">{selectedCandidate.variant.masterProduct.name}{selectedCandidate.variant.name ? ` / ${selectedCandidate.variant.name}` : ""}</p>
                      <p className="font-mono text-xs text-muted-foreground">{selectedCandidate.variant.sku}</p>
                      <AttributeChips attributes={selectedCandidate.attrs} />
                      <p className="mt-1 text-xs text-muted-foreground">Stok tercatat {selectedCandidate.variant.stock.toLocaleString("id-ID")} · Cadangan {selectedCandidate.variant.safetyStock.toLocaleString("id-ID")}</p>
                      {selectedCandidate.labels.length > 0 && <p className="mt-1 break-words text-xs">Atribut toko yang sudah terhubung · {selectedCandidate.labels.join(" / ")}</p>}
                    </div>
                  </div>
                ) : null}
              </section>

              {conflicts.length > 0 && (
                <div className="space-y-2 rounded-xl border border-destructive/40 bg-destructive-subtle p-4 text-sm">
                  <p className="flex items-center gap-2 font-semibold text-destructive"><AlertTriangle size={16} /> Konflik atribut terdeteksi</p>
                  <ul className="list-disc space-y-1 ps-5 text-xs text-foreground">
                    {conflicts.map((conflict, index) => <li key={`${conflict.field}-${index}`}>{conflict.field}: listing <strong>{conflict.listingValue}</strong> berbeda dengan SKU tujuan atau listing terkait <strong>{conflict.candidateValue}</strong>.</li>)}
                  </ul>
                </div>
              )}
              <label className="flex items-start gap-2 pt-1 text-sm font-medium">
                <input type="checkbox" checked={acknowledge} onChange={(e) => setAcknowledge(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-primary" />
                Saya sudah memeriksa warna, ukuran, isi paket dan SKU tujuan. Semua pilihan merujuk ke barang fisik yang sama.
              </label>

              <div className="flex items-start gap-2 rounded-lg bg-muted p-3 text-xs leading-relaxed text-muted-foreground">
                <Info size={15} className="mt-0.5 shrink-0 text-primary" />
                <span>{chosen.length} listing dari {new Set(chosen.map(row => row.account?.id)).size} toko akan mengacu ke satu SKU pusat. {createNew || primary?.isOrphan ? "Pesanan terkait akan diperiksa kembali dan dapat memengaruhi stok." : "Jumlah stok pusat tetap dan stok tidak dikirim ke marketplace."}</span>
              </div>
            </div>
          )}
        </div>
        {footer}
      </DialogContent>
  );
}

function VariantOption({ variant, attrs, conflicts, selected, onSelect, badge }: {
  variant: CentralVariant;
  attrs: Attributes;
  conflicts: Conflict[];
  selected: boolean;
  onSelect: () => void;
  badge?: string;
}) {
  return (
    <button type="button" aria-pressed={selected} onClick={onSelect} className={`flex w-full items-start gap-3 rounded-xl border p-3 text-start transition-colors ${selected ? "border-primary bg-primary/5" : "border-border hover:bg-muted/30"}`}>
      <Photo src={variant.masterProduct.imageUrl} alt={variant.masterProduct.name} size={44} />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="truncate text-sm font-semibold">{variant.masterProduct.name}</span>
          {badge && <span className="inline-flex items-center gap-1 rounded-full bg-success-subtle px-2 py-0.5 text-[10px] font-semibold text-success"><CheckCircle2 size={10} /> {badge}</span>}
          {conflicts.length > 0 && <span className="inline-flex items-center gap-1 rounded-full bg-destructive-subtle px-2 py-0.5 text-[10px] font-semibold text-destructive"><AlertTriangle size={10} /> Konflik {conflicts.map((c) => c.field).join(", ")}</span>}
          {selected && <Check size={14} className="ms-auto text-primary" />}
        </div>
        <p className="font-mono text-[11px] text-muted-foreground">{variant.sku}{variant.name ? ` · ${variant.name}` : ""}</p>
        <AttributeChips attributes={attrs} />
        <p className="text-[11px] text-muted-foreground">Stok tercatat {variant.stock.toLocaleString("id-ID")} · Cadangan {variant.safetyStock.toLocaleString("id-ID")}</p>
      </div>
    </button>
  );
}

export type ConnectProductTypes = { Listing: Listing; CentralVariant: CentralVariant };
