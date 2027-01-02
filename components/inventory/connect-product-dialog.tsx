"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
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
  ["Biru", ["biru", "blue", "navy", "dark blue"]],
  ["Kuning", ["kuning", "yellow"]],
  ["Hijau", ["hijau", "green"]],
  ["Abu-abu", ["abu-abu", "abu abu", "grey", "gray"]],
  ["Pink", ["pink", "merah muda"]],
  ["Coklat", ["coklat", "brown"]],
  ["Ungu", ["ungu", "purple"]],
];
const COLOR_ALIASES = COLORS.flatMap(([, aliases]) => aliases).sort((a, b) => b.length - a.length);
const SIZE_WORDS = /\b(anak|dewasa|kids?|child|junior|adult|balita|xxl|xxxl|xl|[sml])\b/i;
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
  const sizeMatch = text.match(SIZE_WORDS);
  const size = sizeMatch
    ? (["anak", "dewasa", "kids", "child", "junior", "adult", "balita"].includes(sizeMatch[1].toLowerCase())
      ? sizeMatch[1].toLowerCase() === "dewasa" || sizeMatch[1].toLowerCase() === "adult" ? "Dewasa" : "Anak"
      : sizeMatch[1].toUpperCase())
    : null;
  const packMatch = text.match(PACK_WORDS);
  return { color, size, pack: packMatch ? packMatch[0].toLowerCase().replace(/\s+/g, " ") : null, tokens };
}

function candidateAttributes(variant: CentralVariant, listings: Listing[]): Attributes {
  const related = listings
    .filter((row) => row.variant?.id === variant.id)
    .flatMap((row) => [row.attributes, row.platformTitle, row.sellerSku]);
  const fromSku = variant.sku.split(/[-_.\s]+/).filter(Boolean).join(" ");
  return parseAttributes(variant.name, fromSku, ...related);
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
          <li key={label} className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${current ? "border-primary bg-primary/5 font-semibold text-foreground" : done ? "border-border bg-muted/40 text-foreground" : "border-border text-muted-foreground"}`}>
            <span className={`flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${current ? "bg-primary text-primary-foreground" : done ? "bg-success text-success-foreground" : "bg-muted text-muted-foreground"}`}>
              {done ? <Check size={12} /> : index + 1}
            </span>
            <span className="truncate">{label}</span>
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
  const [newStock, setNewStock] = useState("0");
  const [acknowledge, setAcknowledge] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const storeName = useCallback((id?: string | null) =>
    stores.find((store) => store.id === id)?.name
    ?? listings.find((row) => row.account?.id === id)?.account?.label
    ?? "Toko tidak diketahui", [stores, listings]);

  const [limit, setLimit] = useState(30);
  const chosen = useMemo(() => {
    const byId = new Map(listings.map(row => [row.id, row]));
    if (initialListing?.isOrphan) byId.set(initialListing.id, initialListing);
    return selectedIds.flatMap(id => {
      const item = byId.get(id);
      return item ? [item] : [];
    });
  }, [initialListing, listings, selectedIds]);
  const primary = chosen[0];
  const primaryAttrs = useMemo(() => parseAttributes(primary?.attributes, primary?.platformTitle), [primary]);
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
      setNewStock("0");
      setNewSku("");
      setNewName("");
      setVariantQuery("");
    }
  }

  const ranked = useMemo(() => {
    if (!primary) return [];
    return variants.map((variant) => {
      const attrs = candidateAttributes(variant, listings);
      const conflicts = chosen.flatMap((row) => findConflicts(parseAttributes(row.attributes, row.platformTitle), attrs));
      const score = (primaryAttrs.color && attrs.color === primaryAttrs.color ? 3 : 0)
        + (primaryAttrs.size && attrs.size === primaryAttrs.size ? 2 : 0)
        + (primaryAttrs.pack && attrs.pack === primaryAttrs.pack ? 2 : 0)
        + (variant.masterProduct.name.toLowerCase().includes((primary.platformTitle ?? "").split(" ")[0]?.toLowerCase() ?? "") ? 1 : 0);
      return { variant, attrs, conflicts, score };
    }).sort((a, b) => Number(b.conflicts.length === 0) - Number(a.conflicts.length === 0) || b.score - a.score);
  }, [variants, listings, primary, chosen, primaryAttrs]);

  const recommended = ranked.filter((item) => item.conflicts.length === 0 && item.score >= 2).slice(0, 4);
  const visibleRanked = ranked.filter((item) => {
    const q = variantQuery.trim().toLowerCase();
    return !q || [item.variant.sku, item.variant.name, item.variant.masterProduct.name, item.attrs.color, item.attrs.size].some((value) => value?.toLowerCase().includes(q));
  });
  const effectiveTargetId = !createNew && targetId ? targetId : (!createNew && recommended.length ? recommended[0].variant.id : "");
  const selectedCandidate = ranked.find((item) => item.variant.id === effectiveTargetId) ?? null;
  const conflicts = selectedCandidate?.conflicts ?? [];

  async function save() {
    if (!chosen.length || saving || (createNew ? !newSku.trim() : !effectiveTargetId) || (conflicts.length > 0 && !acknowledge)) return;
    setSaving(true);
    setError(null);
    try {
      let finalVariantId = effectiveTargetId;
      let first = true;
      for (const row of chosen) {
        if (createNew && first) {
          const result = await request<{ variantId: string; stockWarnings?: string[] }>("/api/inventory/mappings", {
            accountId: row.account?.id,
            channelSku: row.channelSku,
            internalSku: newSku.trim().toUpperCase(),
            newProductName: newName.trim() || undefined,
            stock: Number(newStock) || 0,
          });
          finalVariantId = result.variantId;
          if (result.stockWarnings?.length) notify("warning", result.stockWarnings.join("\n"));
          first = false;
        } else if (row.isOrphan && finalVariantId) {
          await request("/api/inventory/mappings", {
            accountId: row.account?.id,
            channelSku: row.channelSku,
            variantId: finalVariantId,
          });
          first = false;
        } else if (finalVariantId) {
          await request("/api/inventory/mappings/connect", {
            sellerSku: row.sellerSku ?? null,
            variantId: finalVariantId,
            acknowledge: true,
            listings: [{ id: row.id, variantId: row.variant?.id ?? null, updatedAt: row.updatedAt }],
          });
        }
      }
      notify("success", `${chosen.length} produk toko terhubung ke satu stok fisik. Jumlah stok tidak digandakan.`);
      await onSaved();
      onOpenChange(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Hubungan belum tersimpan.");
    } finally {
      setSaving(false);
    }
  }

  const footer = (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
      <div className="text-xs text-muted-foreground">
        {step === 1 ? `${chosen.length} produk dipilih` : step === 2 ? createNew ? "Membuat varian gudang baru" : selectedCandidate ? `Target: ${selectedCandidate.variant.sku}` : "Pilih varian gudang" : `${chosen.length} listing → satu stok fisik`}
      </div>
      <div className="flex items-center gap-2">
        {step > 1 && <Button variant="outline" onClick={() => { setError(null); setStep((s) => (s - 1) as 1 | 2); }} disabled={saving}><ArrowLeft size={15} /> Kembali</Button>}
        {step < 3 ? (
          <Button onClick={() => { setError(null); if (step === 2) setTargetId(effectiveTargetId); setStep((s) => (s + 1) as 2 | 3); }} disabled={saving || (step === 1 ? !chosen.length : !createNew && !effectiveTargetId)}>
            Lanjut <ArrowRight size={15} />
          </Button>
        ) : (
          <Button onClick={save} disabled={saving || (conflicts.length > 0 && !acknowledge)}>
            {saving ? <Loader2 size={15} className="animate-spin" /> : <Link2 size={15} />} Simpan hubungan
          </Button>
        )}
      </div>
    </div>
  );

  return (
    <DialogContent className="flex max-h-[92dvh] max-w-5xl flex-col gap-4 overflow-hidden p-5 md:p-6">
        <DialogHeader className="text-start">
          <DialogTitle className="flex items-center gap-2 text-lg">
            <Link2 size={18} className="text-primary" /> Hubungkan Produk
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Satu stok fisik gudang dapat dipakai bersama oleh beberapa listing toko. Stok Anak dan Dewasa tetap terpisah bila barangnya berbeda.
          </DialogDescription>
        </DialogHeader>
        <Stepper step={step} />
        {error && <ErrorFeedback error={error} />}

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pe-1">
          {step === 1 && (
            <>
              {primary ? (
                <section className="flex flex-col gap-4 rounded-xl border border-primary/30 bg-primary/5 p-4 sm:flex-row sm:items-start">
                  <Photo src={primary.imageUrl} alt={primary.platformTitle || primary.channelSku} size={88} />
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 rounded-full bg-background px-2.5 py-1 text-xs font-semibold text-foreground"><StoreIcon size={12} /> {storeName(primary.account?.id)}</span>
                      {primary.account?.platform && <span className="rounded-full bg-muted px-2 py-1 text-[11px] text-muted-foreground">{primary.account.platform === "TIKTOK_SHOP" ? "TikTok Shop" : primary.account.platform === "SHOPEE" ? "Shopee" : primary.account.platform}</span>}
                    </div>
                    <h3 className="text-base font-semibold text-foreground">{primary.platformTitle || "Nama produk belum tersedia"}</h3>
                    <p className="text-xs text-muted-foreground">SKU seller: <strong className="font-mono text-foreground">{primary.sellerSku || "Belum tersimpan"}</strong> · Kode toko: <span className="font-mono">{primary.channelSku}</span></p>
                    <AttributeChips attributes={primaryAttrs} />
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
                  <div className="flex w-full gap-2 sm:w-auto">
                    <div className="relative flex-1 sm:w-56">
                      <Search size={14} className="absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                      <input value={listingQuery} onChange={(e) => { setListingQuery(e.target.value); setLimit(30); }} placeholder="Cari produk, SKU, warna" aria-label={primary ? "Cari listing terkait" : "Cari produk marketplace"} className="h-9 w-full rounded-lg border border-input bg-background ps-8 pe-3 text-xs" />
                    </div>
                    <select value={listingStore} onChange={(e) => { setListingStore(e.target.value); setLimit(30); }} aria-label="Filter toko listing" className="h-9 rounded-lg border border-input bg-background px-2 text-xs">
                      <option value="all">Semua toko</option>
                      {stores.map((store) => <option key={store.id} value={store.id}>{store.name} · {store.platform === "TIKTOK_SHOP" ? "TikTok Shop" : store.platform}</option>)}
                    </select>
                  </div>
                </div>
                {visibleGroup.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-border p-6 text-center text-xs text-muted-foreground">{primary ? "Tidak ada hasil lain. Cari dengan kode toko atau lanjutkan dengan pilihan sekarang." : "Tidak ada produk yang cocok. Ubah pencarian atau pilih toko lain."}</p>
                ) : (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {visibleGroup.map((row) => {
                      const checked = selectedIds.includes(row.id);
                      const attrs = parseAttributes(row.attributes, row.platformTitle);
                      return (
                        <label key={row.id} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors ${checked ? "border-primary bg-primary/5" : "border-border hover:bg-muted/30"}`}>
                          <input type="checkbox" checked={checked} onChange={(e) => changeSelection(e.target.checked ? [...selectedIds, row.id] : selectedIds.filter(id => id !== row.id))} className="mt-1 size-4 shrink-0 accent-primary" />
                          <Photo src={row.imageUrl} alt={row.platformTitle || row.channelSku} size={44} />
                          <div className="min-w-0 flex-1 space-y-1">
                            <p className="text-xs font-semibold text-muted-foreground">{storeName(row.account?.id)} · {row.account?.platform === "TIKTOK_SHOP" ? "TikTok Shop" : row.account?.platform}</p>
                            <p className="truncate text-sm font-medium text-foreground">{row.platformTitle || row.channelSku}</p>
                            <p className="font-mono text-[11px] text-muted-foreground">{row.attributes} · {row.sellerSku || row.channelSku} · {row.variant?.sku ?? "belum terhubung"}</p>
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
                  <h4 className="text-sm font-semibold">Rekomendasi varian gudang</h4>
                  <p className="text-xs text-muted-foreground">Diperingkat dari kecocokan warna, ukuran, dan isi paket. Konflik atribut tidak direkomendasikan otomatis.</p>
                </div>
                <Button variant={createNew ? "default" : "outline"} size="sm" onClick={() => { setCreateNew((v) => !v); setTargetId(""); setAcknowledge(false); }}>
                  <Package size={14} /> {createNew ? "Batal buat baru" : "Buat varian baru"}
                </Button>
              </div>

              {createNew ? (
                <section className="grid gap-3 rounded-xl border border-border bg-muted/20 p-4 sm:grid-cols-2">
                  <label className="space-y-1 text-xs font-medium">SKU pusat baru <span className="text-destructive">*</span>
                    <input value={newSku} onChange={(e) => setNewSku(e.target.value)} placeholder="Mis. MAX-KS-MERAH" className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm font-mono" />
                  </label>
                  <label className="space-y-1 text-xs font-medium">Nama produk gudang
                    <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder={primary?.platformTitle || "Nama produk"} className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm" />
                  </label>
                  <label className="space-y-1 text-xs font-medium">Stok fisik awal (satu gudang)
                    <input type="number" min={0} value={newStock} onChange={(e) => setNewStock(e.target.value)} className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm" />
                  </label>
                  <p className="self-end text-xs leading-relaxed text-muted-foreground">Stok awal dicatat sekali sebagai titik nol. Listing lain yang dipilih akan mengacu ke varian ini tanpa menambah stok.</p>
                </section>
              ) : (
                <>
                  {recommended.length > 0 && (
                    <section className="space-y-2">
                      <p className="text-xs font-semibold text-success">Paling cocok</p>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {recommended.map(({ variant, attrs, score }) => (
                          <VariantOption key={variant.id} variant={variant} attrs={attrs} conflicts={[]} selected={effectiveTargetId === variant.id} onSelect={() => { setTargetId(variant.id); setAcknowledge(false); }} badge={score >= 5 ? "Cocok semua atribut" : "Cocok sebagian"} />
                        ))}
                      </div>
                    </section>
                  )}
                  <section className="space-y-2">
                    <div className="relative">
                      <Search size={14} className="absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                      <input value={variantQuery} onChange={(e) => setVariantQuery(e.target.value)} placeholder="Cari SKU pusat, nama produk, atau warna" aria-label="Cari varian gudang" className="h-10 w-full rounded-lg border border-input bg-background ps-9 pe-3 text-sm" />
                    </div>
                    {visibleRanked.length === 0 ? (
                      <p className="rounded-lg border border-dashed border-border p-6 text-center text-xs text-muted-foreground">Tidak ada varian gudang yang cocok dengan pencarian.</p>
                    ) : (
                      <div className="grid max-h-[42dvh] gap-2 overflow-y-auto pe-1 sm:grid-cols-2">
                        {visibleRanked.map(({ variant, attrs, conflicts: variantConflicts }) => (
                          <VariantOption key={variant.id} variant={variant} attrs={attrs} conflicts={variantConflicts} selected={effectiveTargetId === variant.id} onSelect={() => { setTargetId(variant.id); setAcknowledge(false); }} />
                        ))}
                      </div>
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
                    <div key={row.id} className="flex items-center gap-3 rounded-lg bg-muted/30 p-2.5">
                      <Photo src={row.imageUrl} alt={row.platformTitle || row.channelSku} size={44} />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-medium text-muted-foreground">{storeName(row.account?.id)}</p>
                        <p className="truncate text-sm font-medium">{row.platformTitle || row.channelSku}</p>
                        <p className="font-mono text-[11px] text-muted-foreground">{row.sellerSku || row.channelSku}</p>
                        <AttributeChips attributes={parseAttributes(row.attributes, row.platformTitle)} />
                      </div>
                      <span className="text-xs text-muted-foreground">{row.variant?.sku ? `→ ${row.variant.sku}` : "→ Baru"}</span>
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
                      <p className="mt-1 text-xs text-muted-foreground">Tersedia di pusat: {Math.max(0, selectedCandidate.variant.stock - selectedCandidate.variant.safetyStock).toLocaleString("id-ID")} (stok {selectedCandidate.variant.stock.toLocaleString("id-ID")} − cadangan {selectedCandidate.variant.safetyStock.toLocaleString("id-ID")})</p>
                    </div>
                  </div>
                ) : null}
              </section>

              {conflicts.length > 0 && (
                <div className="space-y-2 rounded-xl border border-destructive/40 bg-destructive-subtle p-4 text-sm">
                  <p className="flex items-center gap-2 font-semibold text-destructive"><AlertTriangle size={16} /> Konflik atribut terdeteksi</p>
                  <ul className="list-disc space-y-1 ps-5 text-xs text-foreground">
                    {conflicts.map((conflict, index) => <li key={`${conflict.field}-${index}`}>{conflict.field}: listing <strong>{conflict.listingValue}</strong> berbeda dengan gudang <strong>{conflict.candidateValue}</strong>.</li>)}
                  </ul>
                  <label className="flex items-start gap-2 pt-1 text-xs font-medium">
                    <input type="checkbox" checked={acknowledge} onChange={(e) => setAcknowledge(e.target.checked)} className="mt-0.5 size-4 accent-primary" />
                    Saya sudah memeriksa produk fisik dan yakin tetap menghubungkan meskipun ada konflik atribut.
                  </label>
                </div>
              )}

              <div className="flex items-start gap-2 rounded-lg bg-muted p-3 text-xs leading-relaxed text-muted-foreground">
                <Info size={15} className="mt-0.5 shrink-0 text-primary" />
                <span>{chosen.length} listing akan mengacu ke satu stok fisik tanpa duplikasi inventori. Stok Anak dan Dewasa tetap terpisah bila barangnya berbeda. Penyimpanan tidak mengubah jumlah stok atau mengirim stok ke marketplace.</span>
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
    <button type="button" onClick={onSelect} className={`flex w-full items-start gap-3 rounded-xl border p-3 text-start transition-colors ${selected ? "border-primary bg-primary/5" : "border-border hover:bg-muted/30"}`}>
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
        <p className="text-[11px] text-muted-foreground">Stok gudang: {variant.stock.toLocaleString("id-ID")} · tersedia: {Math.max(0, variant.stock - variant.safetyStock).toLocaleString("id-ID")}</p>
      </div>
    </button>
  );
}

export type ConnectProductTypes = { Listing: Listing; CentralVariant: CentralVariant };
