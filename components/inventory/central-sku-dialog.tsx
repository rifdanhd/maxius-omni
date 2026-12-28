"use client";

import { SkuSplitDialog } from "./sku-split-dialog";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Info,
  Layers,
  Loader2,
  Plus,
  Split,
  Store as StoreIcon,
  Tag,
} from "lucide-react";
import { authFetch } from "@/lib/utils/api-client";
import {
  COLOR_OPTIONS,
  SKU_PART,
  colorMeta,
  composeCentralSku,
  inspectAttributeColors,
  normalizeSkuPart,
  suggestBaseSku,
  type VariantSegment,
} from "@/lib/services/central-sku-color.policy";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ErrorFeedback } from "@/components/ui/feedback";
import { VariantThumbnail } from "@/components/ui/variant-thumbnail";

export type CentralSkuProductInput = {
  id: string;
  name: string;
  imageUrl: string | null;
  variants: Array<{
    id: string;
    sku: string;
    stock: number;
    safetyStock: number;
    name?: string | null;
    imageUrl?: string | null;
    attributes?: string[];
    masterImageUrl?: string | null;
    mappings: Array<{
      id: string;
      channelSku: string;
      sellerSku?: string | null;
      account: { id: string; platform: string; label: string } | null;
    }>;
  }>;
};

type PreviewMapping = {
  id: string;
  channelSku: string;
  sellerSku: string | null;
  variantAttributes: string | null;
  platformTitle: string | null;
  imageUrl: string | null;
  platform: string;
  store: string;
};

type PreviewVariant = {
  id: string;
  sku: string;
  name: string | null;
  version: number;
  stock: number;
  safetyStock: number;
  imageUrl: string | null;
  masterImageUrl: string | null;
  attributes: string[];
  segment: VariantSegment;
  suggestedColor: string | null;
  colors: string[];
  attributeConflict: boolean;
  segmentConflict: boolean;
  listings: number;
  stores: string[];
  warehouseStock: number;
  mappings: PreviewMapping[];
};

type PreviewPayload = {
  snapshot?: string;
  productId: string;
  productName: string;
  productImageUrl: string | null;
  baseSku: string;
  affectedListings: number;
  stores: Array<{ id: string; label: string; platform: string; listings: number }>;
  warehouseStockTotal: number;
  variants: PreviewVariant[];
};

type SkuGroup = {
  id: string;
  color: string;
  manual: boolean;
  skip: boolean;
  variantIds: string[];
};

function platformLabel(platform: string) {
  if (platform === "TIKTOK_SHOP") return "TikTok Shop";
  if (platform === "SHOPEE") return "Shopee";
  if (platform === "TOKOPEDIA") return "Tokopedia";
  return platform || "Marketplace";
}

function segmentLabel(segment: VariantSegment) {
  if (segment === "anak") return "Anak";
  if (segment === "dewasa") return "Dewasa";
  return "";
}

function fallbackPreview(product: CentralSkuProductInput): PreviewPayload {
  const storeCounts = new Map<string, { id: string; label: string; platform: string; listings: number }>();
  let affectedListings = 0;
  let warehouseStockTotal = 0;

  const variants: PreviewVariant[] = product.variants.map((v) => {
    const attrs = Array.from(new Set((v.attributes ?? []).map((a) => a.trim()).filter(Boolean)));
    const info = inspectAttributeColors([v.name, v.sku, ...attrs, ...v.mappings.map((m) => m.sellerSku)]);
    affectedListings += v.mappings.length;
    warehouseStockTotal += v.stock;
    for (const m of v.mappings) {
      const storeId = m.account?.id ?? m.account?.label ?? "unknown";
      const cur = storeCounts.get(storeId) ?? {
        id: storeId,
        label: m.account?.label ?? "Toko",
        platform: m.account?.platform ?? "",
        listings: 0,
      };
      cur.listings += 1;
      storeCounts.set(storeId, cur);
    }
    return {
      id: v.id,
      sku: v.sku,
      name: v.name ?? null,
      version: 0,
      stock: v.stock,
      safetyStock: v.safetyStock,
      imageUrl: v.imageUrl ?? null,
      masterImageUrl: v.masterImageUrl ?? product.imageUrl ?? null,
      attributes: attrs,
      segment: info.segment,
      suggestedColor: info.colors.length === 1 ? info.colors[0] : null,
      colors: info.colors,
      attributeConflict: info.conflict || info.segmentConflict,
      segmentConflict: info.segmentConflict,
      listings: v.mappings.length,
      stores: Array.from(new Set(v.mappings.map((m) => m.account?.label ?? "Toko"))).sort(),
      warehouseStock: v.stock,
      mappings: v.mappings.map((m) => ({
        id: m.id,
        channelSku: m.channelSku,
        sellerSku: m.sellerSku ?? null,
        variantAttributes: null,
        platformTitle: null,
        imageUrl: null,
        platform: m.account?.platform ?? "",
        store: m.account?.label ?? "Toko",
      })),
    };
  });

  return {
    productId: product.id,
    productName: product.name,
    productImageUrl: product.imageUrl ?? variants.find((v) => v.masterImageUrl)?.masterImageUrl ?? null,
    baseSku: suggestBaseSku(product.variants.map((v) => v.sku)),
    affectedListings,
    stores: [...storeCounts.values()].sort((a, b) => a.label.localeCompare(b.label)),
    warehouseStockTotal,
    variants,
  };
}

function buildInitialGroups(items: PreviewVariant[]): SkuGroup[] {
  const groups = new Map<string, SkuGroup>();
  for (const item of items) {
    const color = item.suggestedColor ?? "";
    const segmentKey = item.segment === "unknown" ? "" : `-${item.segment}`;
    const key = color ? `${color}${segmentKey}` : `manual-${item.id}`;
    const group = groups.get(key) ?? {
      id: key,
      color,
      manual: false,
      skip: false,
      variantIds: [],
    };
    group.variantIds.push(item.id);
    groups.set(key, group);
  }
  return [...groups.values()];
}

function ColorSwatch({ color, size = 14 }: { color: string; size?: number }) {
  const meta = colorMeta(color);
  return (
    <span
      aria-hidden="true"
      className="inline-block shrink-0 rounded-full border border-border shadow-xs"
      style={{
        width: size,
        height: size,
        backgroundColor: meta?.swatch ?? "transparent",
        backgroundImage: meta ? undefined : "linear-gradient(135deg, var(--muted) 50%, var(--border) 50%)",
      }}
    />
  );
}

function Stepper({ step }: { step: 1 | 2 }) {
  const steps = ["Kelompokkan warna & SKU", "Periksa & konfirmasi"];
  return (
    <ol className="grid grid-cols-2 gap-2" aria-label="Tahapan atur SKU pusat">
      {steps.map((label, index) => {
        const current = step === index + 1;
        const done = step > index + 1;
        return (
          <li
            key={label}
            className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${
              current
                ? "border-primary bg-primary/5 font-semibold text-foreground"
                : done
                  ? "border-border bg-muted/40 text-foreground"
                  : "border-border text-muted-foreground"
            }`}
          >
            <span
              className={`flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                current
                  ? "bg-primary text-primary-foreground"
                  : done
                    ? "bg-success text-success-foreground"
                    : "bg-muted text-muted-foreground"
              }`}
            >
              {done ? <Check size={12} /> : index + 1}
            </span>
            <span className="truncate">{label}</span>
          </li>
        );
      })}
    </ol>
  );
}

function defaultSuffixForVariant(entry: PreviewVariant, groupColor: string, groupSize: number): string {
  const seg = entry.segment !== "unknown" ? entry.segment : "";
  if (groupSize <= 1) {
    // Only auto-append segment suffix when the user keeps anak/dewasa separate with same color
    return seg === "anak" ? "anak" : "";
  }
  const tokens = [entry.name, ...entry.attributes]
    .filter((v): v is string => Boolean(v))
    .join(" ")
    .split(/[\s/,;|_-]+/)
    .map(normalizeSkuPart)
    .filter((token) => token && token !== normalizeSkuPart(groupColor));
  const extra = Array.from(new Set(tokens)).slice(0, 2).join("-");
  return extra || seg || "";
}

export function CentralSkuDialog({
  open,
  product,
  onOpenChange,
  onSaved,
}: {
  open: boolean;
  product: CentralSkuProductInput | null;
  onOpenChange: (open: boolean) => void;
  onSaved: (summary: { updated: number; split?: boolean }) => void;
}) {
  return (
    <Dialog open={open && Boolean(product)} onOpenChange={onOpenChange}>
      {open && product && (
        <CentralSkuFlow
          key={product.id}
          product={product}
          onClose={() => onOpenChange(false)}
          onSaved={onSaved}
        />
      )}
    </Dialog>
  );
}

function CentralSkuFlow({
  product,
  onClose,
  onSaved,
}: {
  product: CentralSkuProductInput;
  onClose: () => void;
  onSaved: (summary: { updated: number; split?: boolean }) => void;
}) {
  const initialPreview = useMemo(() => fallbackPreview(product), [product]);
  const [preview, setPreview] = useState<PreviewPayload>(initialPreview);
  const [loading, setLoading] = useState(true);
  const [loadNote, setLoadNote] = useState<string | null>(null);
  const [step, setStep] = useState<1 | 2>(1);
  const [base, setBase] = useState(initialPreview.baseSku);
  const [groups, setGroups] = useState<SkuGroup[]>(() => buildInitialGroups(initialPreview.variants));
  const [suffixByVariant, setSuffixByVariant] = useState<Record<string, string>>({});
  const [skipVariant, setSkipVariant] = useState<Record<string, boolean>>({});
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const groupSeqRef = useRef(1);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await authFetch(`/api/products/variant-skus?productId=${encodeURIComponent(product.id)}`, {
          cache: "no-store",
        });
        const data = await res.json().catch(() => null);
        if (!active) return;
        if (res.ok && data?.variants) {
          const next = data as PreviewPayload;
          setPreview(next);
          setGroups(buildInitialGroups(next.variants));
          setBase(next.baseSku || suggestBaseSku(next.variants.map((v) => v.sku)));
          setLoadNote(null);
        } else if (!res.ok) {
          setLoadNote(data?.error || "Pratinjau server tidak tersedia; menampilkan data lokal.");
        }
      } catch {
        if (active) setLoadNote("Koneksi lambat; menampilkan pratinjau dari data katalog yang sudah dimuat.");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [product.id]);

  const byId = useMemo(() => new Map(preview.variants.map((item) => [item.id, item])), [preview.variants]);

  const computedGroups = useMemo(() => {
    return groups.map((group) => {
      const entries = group.variantIds
        .map((id) => byId.get(id))
        .filter((v): v is PreviewVariant => Boolean(v));
      const segments = Array.from(
        new Set(entries.map((e) => e.segment).filter((s) => s !== "unknown"))
      ) as Array<"anak" | "dewasa">;
      const stores = Array.from(new Set(entries.flatMap((e) => e.stores))).sort();
      const listings = entries.reduce((sum, e) => sum + e.listings, 0);
      const warehouseStock = entries.reduce((sum, e) => sum + e.warehouseStock, 0);
      const detectedColors = Array.from(new Set(entries.flatMap((e) => e.colors)));
      const hasMixedColors = new Set(entries.map((e) => e.suggestedColor).filter(Boolean)).size > 1;
      const hasSegmentConflictInVariant = entries.some((e) => e.segmentConflict);
      const hasSegmentMixAcrossVariants = segments.length > 1;
      const conflict = entries.some((e) => e.attributeConflict) || hasMixedColors || hasSegmentMixAcrossVariants;
      const hardSegmentConflict = hasSegmentConflictInVariant || hasSegmentMixAcrossVariants;
      const baseGroupSku = composeCentralSku(base, group.color, segments.length === 1 && segments[0] === "anak" ? "anak" : null);
      const groupImage =
        entries.find((e) => e.imageUrl)?.imageUrl ??
        preview.productImageUrl ??
        entries.find((e) => e.masterImageUrl)?.masterImageUrl ??
        null;

      const variantPlans = entries.map((entry) => {
        const skipped = group.skip || Boolean(skipVariant[entry.id]);
        const customSuffix = suffixByVariant[entry.id];
        const autoSuffix =
          entries.length > 1
            ? defaultSuffixForVariant(entry, group.color, entries.length)
            : entry.segment === "anak"
              ? "anak"
              : "";
        const suffix = customSuffix !== undefined ? customSuffix : autoSuffix;
        const proposedSku = skipped ? entry.sku : composeCentralSku(base, group.color, suffix);
        return {
          entry,
          skipped,
          suffix,
          proposedSku,
          changed: !skipped && Boolean(proposedSku) && entry.sku !== proposedSku,
        };
      });

      return {
        group,
        entries,
        segments,
        stores,
        listings,
        warehouseStock,
        detectedColors,
        conflict,
        hardSegmentConflict,
        baseGroupSku,
        groupImage,
        variantPlans,
      };
    });
  }, [groups, byId, base, skipVariant, suffixByVariant, preview.productImageUrl]);

  const allPlans = useMemo(() => computedGroups.flatMap((g) => g.variantPlans), [computedGroups]);
  const changes = useMemo(
    () =>
      allPlans
        .filter((plan) => plan.changed)
        .map((plan) => ({
          id: plan.entry.id,
          old: plan.entry.sku,
          sku: plan.proposedSku,
          entry: plan.entry,
        })),
    [allPlans]
  );

  // Check duplicate target SKUs across ALL variants (including skipped ones!)
  const duplicateCodes = useMemo(() => {
    const counts = new Map<string, number>();
    for (const plan of allPlans) {
      const code = (plan.skipped ? plan.entry.sku : plan.proposedSku).trim().toUpperCase();
      if (!code) continue;
      counts.set(code, (counts.get(code) ?? 0) + 1);
    }
    return new Set([...counts.entries()].filter(([, count]) => count > 1).map(([code]) => code));
  }, [allPlans]);

  const activeGroupsWithChanges = computedGroups.filter((g) => g.variantPlans.some((p) => !p.skipped));
  const missingColorGroup = activeGroupsWithChanges.find((g) => !g.group.color.trim());
  const invalidSkuPlan = allPlans.find((p) => !p.skipped && (!p.proposedSku || !SKU_PART.test(p.proposedSku)));
  const segmentBlockedGroup = computedGroups.find((g) => g.hardSegmentConflict && g.variantPlans.some((p) => !p.skipped));
  const unacknowledgedConflictGroups = computedGroups.filter(
    (g) => g.conflict && !g.hardSegmentConflict && g.variantPlans.some((p) => !p.skipped) && !g.group.manual
  );
  const manualOverrideGroups = computedGroups.filter(
    (g) => g.conflict && !g.hardSegmentConflict && g.variantPlans.some((p) => !p.skipped) && g.group.manual
  );

  const problem = loading
    ? "Memuat pratinjau katalog..."
    : !base.trim() && changes.length > 0
      ? "Masukkan kode dasar SKU terlebih dahulu."
      : missingColorGroup
        ? "Lengkapi nama warna pada setiap kelompok yang aktif."
        : !base.trim()
          ? "Masukkan kode dasar SKU (mis. MAX-KS)."
          : invalidSkuPlan
            ? `Format SKU untuk "${invalidSkuPlan.entry.name || invalidSkuPlan.entry.sku}" belum valid.`
            : segmentBlockedGroup
              ? "Varian Anak dan Dewasa tidak boleh digabung ke kelompok SKU yang sama."
              : duplicateCodes.size > 0
                ? "Ada kode SKU pusat yang ganda. Tambahkan label pembeda atau ubah nama warna."
                : unacknowledgedConflictGroups.length > 0
                  ? `${unacknowledgedConflictGroups.length} kelompok memiliki konflik atribut. Aktifkan pengelompokan manual atau lewati kelompok tersebut.`
                  : changes.length > 200
                    ? "Maksimum 200 perubahan SKU per produk."
                    : changes.length === 0
                      ? "Belum ada perubahan SKU pusat yang akan disimpan."
                      : "";

  const headerImage = preview.productImageUrl ?? preview.variants.find((v) => v.imageUrl)?.imageUrl ?? null;

  function resetConfirm() {
    setChecked(false);
    setError(null);
  }

  function updateGroup(id: string, patch: Partial<SkuGroup>) {
    setGroups((prev) => prev.map((g) => (g.id === id ? { ...g, ...patch } : g)));
    resetConfirm();
  }

  function addEmptyGroup() {
    const id = `manual-new-${groupSeqRef.current++}`;
    setGroups((prev) => [...prev, { id, color: "", manual: false, skip: false, variantIds: [] }]);
    resetConfirm();
  }

  function removeEmptyGroup(groupId: string) {
    setGroups((prev) => prev.filter((g) => g.id !== groupId || g.variantIds.length > 0));
    resetConfirm();
  }

  function moveVariantToGroup(variantId: string, fromGroupId: string, toGroupId: string) {
    if (fromGroupId === toGroupId) return;
    setGroups((prev) => {
      const next = prev.map((g) => {
        if (g.id === fromGroupId) {
          return { ...g, variantIds: g.variantIds.filter((id) => id !== variantId) };
        }
        if (g.id === toGroupId) {
          return { ...g, variantIds: [...g.variantIds, variantId], skip: false };
        }
        return g;
      });
      return next.filter((g) => g.variantIds.length > 0);
    });
    setSkipVariant((prev) => ({ ...prev, [variantId]: false }));
    resetConfirm();
  }

  function splitVariantToNewGroup(variantId: string, fromGroupId: string) {
    const entry = byId.get(variantId);
    const from = groups.find((g) => g.id === fromGroupId);
    const newId = `manual-${variantId}-${groupSeqRef.current++}`;
    setGroups((prev) => {
      const trimmed = prev
        .map((g) => (g.id === fromGroupId ? { ...g, variantIds: g.variantIds.filter((id) => id !== variantId) } : g))
        .filter((g) => g.variantIds.length > 0);
      return [
        ...trimmed,
        {
          id: newId,
          color: entry?.suggestedColor || from?.color || "",
          manual: false,
          skip: false,
          variantIds: [variantId],
        },
      ];
    });
    setSkipVariant((prev) => ({ ...prev, [variantId]: false }));
    resetConfirm();
  }

  async function save() {
    if (busy || problem || !checked || !changes.length) return;
    setBusy(true);
    setError(null);
    try {
      const payload = {
        productId: preview.productId,
        changes: changes.map(({ id, old, sku }) => ({ id, old, sku })),
        acknowledgeConflicts: manualOverrideGroups.length > 0,
      };
      const res = await authFetch("/api/products/variant-skus", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok || result.updated !== changes.length) {
        throw new Error(result.error || "Gagal menyimpan perubahan SKU pusat.");
      }
      onSaved({ updated: result.updated });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Periksa koneksi lalu coba lagi.");
    } finally {
      setBusy(false);
    }
  }

  const shared = preview.variants.length === 1 ? preview.variants[0] : null;
  if (shared && preview.snapshot && shared.mappings.length > 1 && shared.mappings[0].sellerSku &&
      shared.mappings.every(m => m.sellerSku === shared.mappings[0].sellerSku) &&
      (shared.segmentConflict || shared.colors.length > 1 || shared.attributes.length > 1 && !shared.suggestedColor)) {
    return <SkuSplitDialog source={shared} preview={preview} snapshot={preview.snapshot} onClose={onClose} onSaved={onSaved} />;
  }

  const unchangedCount = allPlans.length - changes.length;
  const exampleSku = base.trim() ? composeCentralSku(base, "merah") || `${base.trim().toUpperCase()}-merah` : "MAX-KS-merah";

  return (
    <DialogContent
      className="flex max-h-[92dvh] w-full max-w-[calc(100%-1.5rem)] flex-col gap-4 overflow-hidden p-4 sm:max-w-4xl sm:p-6"
      onInteractOutside={(e) => {
        if (busy) e.preventDefault();
      }}
    >
      <DialogHeader className="text-start">
        <DialogTitle className="flex items-center gap-2 text-lg">
          <Tag size={18} className="text-primary" /> Atur SKU Pusat
        </DialogTitle>
        <DialogDescription className="text-xs text-muted-foreground">
          Kelompokkan tampilan varian berdasarkan warna dan rapikan kode SKU pusat. Stok gudang, SKU penjual, dan mapping marketplace tetap aman.
        </DialogDescription>
      </DialogHeader>

      <Stepper step={step} />

      {error && <ErrorFeedback error={error} />}
      {loadNote && !loading && (
        <div className="flex items-center gap-2 rounded-lg border border-warning/40 bg-warning-subtle px-3 py-2 text-xs text-foreground">
          <AlertTriangle size={14} className="shrink-0 text-warning" />
          <span>{loadNote}</span>
        </div>
      )}

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pe-1">
        {/* Ringkasan produk */}
        <section className="flex flex-col gap-3 rounded-xl border border-primary/25 bg-primary/5 p-3 sm:flex-row sm:items-center sm:p-3.5">
          <VariantThumbnail src={headerImage} alt={preview.productName} size={52} className="rounded-lg" />
          <div className="min-w-0 flex-1 space-y-1">
            <h3 className="truncate text-sm font-semibold text-foreground sm:text-base">{preview.productName}</h3>
            <div className="flex flex-wrap gap-1.5 text-[11px]">
              <span className="inline-flex items-center gap-1 rounded-full bg-background px-2.5 py-0.5 font-medium text-foreground">
                <Layers size={11} className="text-primary" /> {preview.variants.length} varian fisik
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-background px-2.5 py-0.5 font-medium text-foreground">
                {preview.affectedListings} listing
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-background px-2.5 py-0.5 font-medium text-foreground">
                <StoreIcon size={11} className="text-primary" /> {preview.stores.length} toko
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-background px-2.5 py-0.5 font-medium text-foreground">
                Stok gudang {preview.warehouseStockTotal.toLocaleString("id-ID")} (tetap)
              </span>
            </div>
          </div>
        </section>

        {step === 1 && (
          <>
            {/* Kode dasar SKU */}
            <section className="grid gap-2.5 rounded-xl border border-border bg-muted/20 p-3 sm:grid-cols-[1fr_auto] sm:items-end sm:p-3.5">
              <div className="space-y-1">
                <label htmlFor="central-base-sku" className="block text-xs font-semibold text-foreground">
                  Kode dasar SKU <span className="text-destructive">*</span>
                </label>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <input
                    id="central-base-sku"
                    value={base}
                    maxLength={100}
                    disabled={busy}
                    placeholder="Contoh: MAX-KS"
                    onChange={(e) => {
                      setBase(e.target.value);
                      resetConfirm();
                    }}
                    className="h-9 w-full rounded-lg border border-input bg-background px-3 font-mono text-sm font-semibold uppercase tracking-wide focus-visible:border-primary focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-primary sm:max-w-xs"
                  />
                  <p className="text-xs text-muted-foreground">
                    Preview: <span className="rounded bg-background px-1.5 py-0.5 font-mono font-semibold text-foreground">{exampleSku}</span>
                  </p>
                </div>
              </div>
              <Button type="button" variant="outline" size="sm" onClick={addEmptyGroup} disabled={busy}>
                <Plus size={14} /> Kelompok baru
              </Button>
            </section>

            <datalist id="central-sku-color-options">
              {COLOR_OPTIONS.map((option) => (
                <option key={option.key} value={option.key}>
                  {option.label}
                </option>
              ))}
            </datalist>

            {loading ? (
              <div className="flex items-center justify-center gap-2 rounded-xl border border-border p-10 text-sm text-muted-foreground">
                <Loader2 size={16} className="animate-spin" /> Memuat detail produk dan toko...
              </div>
            ) : (
              <div className="space-y-3">
                {computedGroups.map((cg) => {
                  const { group, entries, segments, stores, listings, warehouseStock, conflict, hardSegmentConflict, baseGroupSku, groupImage, variantPlans } = cg;
                  const isExpanded = Boolean(expandedGroups[group.id]);
                  const hasActive = variantPlans.some((p) => !p.skipped);
                  const allMappings = entries.flatMap((e) => e.mappings.map((m) => ({ ...m, variantSku: e.sku })));

                  return (
                    <section
                      key={group.id}
                      className={`space-y-3 rounded-xl border p-3.5 transition-colors sm:p-4 ${
                        hardSegmentConflict && hasActive
                          ? "border-destructive/50 bg-destructive-subtle/30"
                          : conflict && hasActive && !group.manual
                            ? "border-warning/60 bg-warning-subtle/30"
                            : "border-border bg-card"
                      }`}
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
                        <VariantThumbnail src={groupImage} alt={group.color || "Warna"} size={56} className="rounded-lg" />
                        <div className="min-w-0 flex-1 space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <ColorSwatch color={group.color} />
                              <span className="text-xs font-semibold text-foreground">
                                {group.color.trim() ? (colorMeta(group.color)?.label ?? group.color) : "Kelompok tanpa warna"}
                              </span>
                              {segments.map((seg) => (
                                <span key={seg} className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
                                  {segmentLabel(seg)}
                                </span>
                              ))}
                            </div>
                            <div className="flex items-center gap-3">
                              {entries.length === 0 ? (
                                <button
                                  type="button"
                                  onClick={() => removeEmptyGroup(group.id)}
                                  className="text-xs font-medium text-muted-foreground hover:text-destructive"
                                >
                                  Hapus kelompok
                                </button>
                              ) : (
                                <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
                                  <input
                                    type="checkbox"
                                    checked={group.skip}
                                    onChange={(e) => updateGroup(group.id, { skip: e.target.checked })}
                                    className="size-3.5 accent-primary"
                                  />
                                  Pertahankan SKU lama
                                </label>
                              )}
                            </div>
                          </div>

                          <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
                            <label className="space-y-1">
                              <span className="block text-[11px] font-medium text-muted-foreground">Nama warna (bisa diedit)</span>
                              <input
                                disabled={group.skip || busy}
                                list="central-sku-color-options"
                                value={group.color}
                                placeholder="mis. merah, biru-muda, stabilo"
                                onChange={(e) => updateGroup(group.id, { color: e.target.value })}
                                className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm disabled:opacity-60"
                              />
                            </label>
                            <div className="flex h-9 items-center gap-1.5 rounded-lg border border-border bg-muted/50 px-3 text-xs">
                              <span className="text-muted-foreground">SKU:</span>
                              <span className="font-mono font-semibold text-foreground">
                                {group.skip ? "Tetap" : entries.length > 1 && baseGroupSku ? `${baseGroupSku}-*` : baseGroupSku || "…"}
                              </span>
                            </div>
                          </div>

                          {/* Quick color chips */}
                          {!group.skip && (
                            <div className="flex flex-wrap gap-1">
                              {COLOR_OPTIONS.slice(0, 10).map((option) => {
                                const active = normalizeSkuPart(group.color) === option.key;
                                return (
                                  <button
                                    key={option.key}
                                    type="button"
                                    onClick={() => updateGroup(group.id, { color: option.key })}
                                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] transition-colors ${
                                      active
                                        ? "border-primary bg-primary/10 font-semibold text-foreground"
                                        : "border-border bg-background text-muted-foreground hover:bg-muted"
                                    }`}
                                  >
                                    <span
                                      aria-hidden="true"
                                      className="inline-block size-2 rounded-full border border-border/60"
                                      style={{ backgroundColor: option.swatch }}
                                    />
                                    {option.label}
                                  </button>
                                );
                              })}
                            </div>
                          )}

                          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                            <span className="rounded-full bg-muted px-2 py-0.5 font-medium text-foreground">{listings} listing</span>
                            <span className="rounded-full bg-muted px-2 py-0.5 font-medium text-foreground">{stores.length} toko</span>
                            <span className="rounded-full bg-muted px-2 py-0.5 font-medium text-foreground">
                              Stok gudang {warehouseStock.toLocaleString("id-ID")} (tetap)
                            </span>
                            {entries.length > 1 && (
                              <span className="rounded-full bg-primary/10 px-2 py-0.5 font-medium text-primary">
                                {entries.length} varian fisik terpisah
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Peringatan konflik */}
                      {hardSegmentConflict && hasActive && (
                        <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive-subtle p-2.5 text-xs text-foreground">
                          <AlertTriangle size={15} className="mt-0.5 shrink-0 text-destructive" />
                          <div>
                            <p className="font-semibold text-destructive">Konflik Anak &amp; Dewasa terdeteksi</p>
                            <p className="mt-0.5">Pisahkan varian Anak dan Dewasa ke kelompok berbeda agar stok fisik tidak tertukar.</p>
                          </div>
                        </div>
                      )}

                      {!hardSegmentConflict && conflict && hasActive && (
                        <div className="space-y-2 rounded-lg border border-warning/50 bg-warning-subtle p-2.5 text-xs text-foreground">
                          <p className="flex items-center gap-1.5 font-semibold text-foreground">
                            <AlertTriangle size={14} className="text-warning" /> Atribut warna atau ukuran berbeda antar toko
                          </p>
                          <p className="text-muted-foreground">
                            Terdeteksi: {cg.detectedColors.length ? cg.detectedColors.join(", ") : "campuran"}. Periksa foto dan detail marketplace sebelum menggabungkan atau mengubah SKU.
                          </p>
                          <label className="flex cursor-pointer items-center gap-2 font-medium">
                            <input
                              type="checkbox"
                              checked={group.manual}
                              onChange={(e) => updateGroup(group.id, { manual: e.target.checked })}
                              className="size-3.5 accent-primary"
                            />
                            Aktifkan pengelompokan manual untuk kelompok ini
                          </label>
                        </div>
                      )}

                      {/* Daftar varian fisik dalam kelompok */}
                      {entries.length === 0 ? (
                        <p className="rounded-lg border border-dashed border-border p-3 text-center text-xs text-muted-foreground">
                          Kelompok kosong. Pindahkan varian dari kelompok lain ke sini.
                        </p>
                      ) : (
                        <div className="space-y-2 border-t border-border pt-3">
                          {variantPlans.map(({ entry, skipped, suffix, proposedSku, changed }) => {
                            const codeUpper = (skipped ? entry.sku : proposedSku).toUpperCase();
                            const isDup = codeUpper !== "" && duplicateCodes.has(codeUpper);
                            const needsSuffix = entries.length > 1 || isDup || Boolean(suffixByVariant[entry.id]);
                            const otherGroups = groups.filter((g) => g.id !== group.id);

                            return (
                              <div
                                key={entry.id}
                                className={`flex flex-col gap-2 rounded-lg border p-2.5 text-xs ${
                                  isDup ? "border-destructive/50 bg-destructive-subtle/30" : "border-border bg-muted/20"
                                }`}
                              >
                                <div className="flex flex-wrap items-start justify-between gap-2">
                                  <div className="min-w-0 flex-1 space-y-1">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="font-semibold text-foreground">{entry.name || entry.attributes[0] || entry.sku}</span>
                                      {entry.segment !== "unknown" && (
                                        <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
                                          {segmentLabel(entry.segment)}
                                        </span>
                                      )}
                                      {isDup ? (
                                        <span className="rounded-full bg-destructive-subtle px-2 py-0.5 text-[10px] font-semibold text-destructive">Duplikat</span>
                                      ) : !skipped && !proposedSku ? (
                                        <span className="rounded-full bg-warning-subtle px-2 py-0.5 text-[10px] font-semibold text-foreground">Perlu warna</span>
                                      ) : changed ? (
                                        <span className="inline-flex items-center gap-0.5 rounded-full bg-success-subtle px-2 py-0.5 text-[10px] font-semibold text-success">
                                          <CheckCircle2 size={10} /> Berubah
                                        </span>
                                      ) : (
                                        <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">Tetap</span>
                                      )}
                                    </div>
                                    <p className="break-all font-mono text-[11px] text-muted-foreground">
                                      {entry.sku} <span className="mx-1">→</span>{" "}
                                      <strong className={isDup ? "text-destructive" : "text-foreground"}>
                                        {skipped ? entry.sku : proposedSku || "…"}
                                      </strong>
                                    </p>
                                    {entry.attributes.length > 0 && (
                                      <div className="flex flex-wrap gap-1">
                                        {entry.attributes.slice(0, 4).map((attr) => (
                                          <span key={attr} className="rounded-full bg-background px-2 py-0.5 text-[10px] text-muted-foreground">
                                            {attr}
                                          </span>
                                        ))}
                                      </div>
                                    )}
                                  </div>

                                  <div className="flex flex-wrap items-center gap-2">
                                    <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-muted-foreground">
                                      <input
                                        type="checkbox"
                                        disabled={group.skip || busy}
                                        checked={Boolean(skipVariant[entry.id])}
                                        onChange={(e) => {
                                          setSkipVariant((prev) => ({ ...prev, [entry.id]: e.target.checked }));
                                          resetConfirm();
                                        }}
                                        className="size-3.5 accent-primary"
                                      />
                                      Pertahankan
                                    </label>
                                    {entries.length > 1 && (
                                      <button
                                        type="button"
                                        onClick={() => splitVariantToNewGroup(entry.id, group.id)}
                                        className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-[11px] font-medium text-foreground hover:bg-muted"
                                        title="Pisahkan ke kelompok warna baru"
                                      >
                                        <Split size={11} /> Pisahkan
                                      </button>
                                    )}
                                  </div>
                                </div>

                                {(needsSuffix || otherGroups.length > 0) && (
                                  <div className="grid gap-2 border-t border-border/60 pt-2 sm:grid-cols-2">
                                    {needsSuffix && (
                                      <label className="space-y-1">
                                        <span className="block text-[10px] font-medium text-muted-foreground">
                                          Label pembeda varian (opsional, agar SKU unik)
                                        </span>
                                        <input
                                          disabled={skipped || busy}
                                          value={suffix}
                                          placeholder="mis. anak, m, isi-2"
                                          onChange={(e) => {
                                            setSuffixByVariant((prev) => ({ ...prev, [entry.id]: e.target.value }));
                                            resetConfirm();
                                          }}
                                          className="h-8 w-full rounded-md border border-input bg-background px-2.5 font-mono text-[11px] disabled:opacity-60"
                                        />
                                      </label>
                                    )}
                                    {otherGroups.length > 0 && (
                                      <label className="space-y-1">
                                        <span className="block text-[10px] font-medium text-muted-foreground">Pindahkan ke kelompok</span>
                                        <select
                                          disabled={busy}
                                          value={group.id}
                                          onChange={(e) => moveVariantToGroup(entry.id, group.id, e.target.value)}
                                          className="h-8 w-full rounded-md border border-input bg-background px-2 text-[11px]"
                                        >
                                          <option value={group.id}>
                                            Tetap di {group.color.trim() || "kelompok ini"}
                                          </option>
                                          {otherGroups.map((target) => (
                                            <option key={target.id} value={target.id}>
                                              {target.color.trim() ? colorMeta(target.color)?.label ?? target.color : "Kelompok baru"} ({target.variantIds.length} varian)
                                            </option>
                                          ))}
                                        </select>
                                      </label>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* Detail marketplace (collapsible) */}
                      {allMappings.length > 0 && (
                        <div className="border-t border-border pt-2">
                          <button
                            type="button"
                            onClick={() => setExpandedGroups((prev) => ({ ...prev, [group.id]: !prev[group.id] }))}
                            aria-expanded={isExpanded}
                            className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                          >
                            <span className="flex items-center gap-1.5">
                              {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                              Detail marketplace ({allMappings.length} listing di {stores.length} toko)
                            </span>
                            <span className="text-[11px]">{isExpanded ? "Sembunyikan" : "Lihat"}</span>
                          </button>
                          {isExpanded && (
                            <div className="mt-2 grid gap-2 sm:grid-cols-2">
                              {allMappings.map((m) => (
                                <div key={m.id} className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/20 p-2.5 text-xs">
                                  <VariantThumbnail src={m.imageUrl ?? groupImage} alt={m.platformTitle || m.store} size={36} />
                                  <div className="min-w-0 flex-1 space-y-0.5">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="font-semibold text-foreground">{m.store}</span>
                                      <span className="rounded-full bg-background px-1.5 py-0.5 text-[10px] text-muted-foreground">
                                        {platformLabel(m.platform)}
                                      </span>
                                    </div>
                                    {m.variantAttributes && (
                                      <p className="truncate text-[11px] text-foreground">{m.variantAttributes}</p>
                                    )}
                                    <p className="truncate text-[11px] text-muted-foreground">
                                      SKU seller: <span className="font-mono text-foreground">{m.sellerSku || "-"}</span>
                                    </p>
                                    <p className="truncate text-[10px] text-muted-foreground/80">
                                      ID: <span className="font-mono">{m.channelSku}</span>
                                    </p>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </section>
                  );
                })}
              </div>
            )}
          </>
        )}

        {step === 2 && (
          <div className="space-y-4">
            <section className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded-xl border border-border bg-muted/20 p-3">
                <p className="text-[11px] text-muted-foreground">Perubahan SKU</p>
                <p className="mt-0.5 text-lg font-bold text-foreground">{changes.length}</p>
              </div>
              <div className="rounded-xl border border-border bg-muted/20 p-3">
                <p className="text-[11px] text-muted-foreground">Listing terhubung</p>
                <p className="mt-0.5 text-lg font-bold text-foreground">{preview.affectedListings}</p>
              </div>
              <div className="rounded-xl border border-border bg-muted/20 p-3">
                <p className="text-[11px] text-muted-foreground">Toko terkait</p>
                <p className="mt-0.5 text-lg font-bold text-foreground">{preview.stores.length}</p>
              </div>
              <div className="rounded-xl border border-border bg-muted/20 p-3">
                <p className="text-[11px] text-muted-foreground">Stok gudang (tetap)</p>
                <p className="mt-0.5 text-lg font-bold text-foreground">{preview.warehouseStockTotal.toLocaleString("id-ID")}</p>
              </div>
            </section>

            <section className="space-y-2 rounded-xl border border-border p-3.5 sm:p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-semibold text-foreground">Daftar perubahan SKU pusat</h4>
                {unchangedCount > 0 && (
                  <span className="text-xs text-muted-foreground">{unchangedCount} varian tidak diubah</span>
                )}
              </div>
              <div className="space-y-2">
                {changes.map(({ id, old, sku, entry }) => (
                  <div key={id} className="flex items-center gap-3 rounded-lg bg-muted/30 p-2.5 text-xs">
                    <VariantThumbnail src={entry.imageUrl ?? headerImage} alt={entry.name || sku} size={40} />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-foreground">{entry.name || entry.attributes[0] || old}</span>
                        {entry.segment !== "unknown" && (
                          <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
                            {segmentLabel(entry.segment)}
                          </span>
                        )}
                      </div>
                      <p className="break-all font-mono text-[11px]">
                        <span className="text-muted-foreground">{old}</span>
                        <span className="mx-1.5 text-primary">→</span>
                        <strong className="text-foreground">{sku}</strong>
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        {entry.listings} listing · {entry.stores.length} toko · stok gudang {entry.warehouseStock.toLocaleString("id-ID")} (tetap)
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {manualOverrideGroups.length > 0 && (
              <div className="flex items-start gap-2 rounded-xl border border-warning/50 bg-warning-subtle p-3.5 text-xs text-foreground">
                <AlertTriangle size={15} className="mt-0.5 shrink-0 text-warning" />
                <span>
                  <b>{manualOverrideGroups.length} kelompok memakai pengelompokan manual</b> karena atribut toko berbeda. Pastikan foto dan barang fisik sudah diverifikasi.
                </span>
              </div>
            )}

            <div className="flex items-start gap-2 rounded-lg bg-muted p-3 text-xs leading-relaxed text-muted-foreground">
              <Info size={15} className="mt-0.5 shrink-0 text-primary" />
              <span>
                Tindakan ini hanya memperbarui kode SKU pusat. Stok gudang tidak diduplikasi, SKU seller asli di marketplace tidak diubah, dan mapping yang sudah valid tetap dipertahankan. Varian Anak dan Dewasa tetap terpisah.
              </span>
            </div>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-primary/30 bg-primary/5 p-3 text-xs font-medium text-foreground">
              <input
                type="checkbox"
                checked={checked}
                onChange={(e) => setChecked(e.target.checked)}
                className="mt-0.5 size-4 shrink-0 accent-primary"
              />
              <span>
                Saya sudah memeriksa {changes.length} perubahan SKU pusat dan mengonfirmasi bahwa stok fisik, SKU seller, serta mapping marketplace tidak diubah.
              </span>
            </label>
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3.5">
        <div className="min-w-0 flex-1 text-xs text-muted-foreground">
          {problem ? (
            <span role="status" className="text-foreground">{problem}</span>
          ) : step === 1 ? (
            <span>Siap ditinjau: <strong>{changes.length}</strong> perubahan SKU pusat</span>
          ) : (
            <span>{changes.length} perubahan · {preview.affectedListings} listing</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {step === 2 ? (
            <>
              <Button type="button" variant="outline" onClick={() => setStep(1)} disabled={busy}>
                <ArrowLeft size={15} /> Kembali
              </Button>
              <Button type="button" onClick={() => void save()} disabled={busy || Boolean(problem) || !checked}>
                {busy ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
                {busy ? "Menyimpan..." : "Simpan SKU pusat"}
              </Button>
            </>
          ) : (
            <>
              <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
                Batal
              </Button>
              <Button
                type="button"
                onClick={() => {
                  setError(null);
                  setStep(2);
                }}
                disabled={busy || Boolean(problem)}
              >
                Lanjut tinjau <ArrowRight size={15} />
              </Button>
            </>
          )}
        </div>
      </div>
    </DialogContent>
  );
}

