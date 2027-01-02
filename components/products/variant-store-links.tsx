import { ChevronRight, Store } from "lucide-react";

type Mapping = {
  variantAttributes?: string | null;
  id: string;
  channelSku: string;
  sellerSku?: string | null;
  account: { id: string; platform: string; label: string } | null;
};

function platformLabel(platform?: string) {
  if (platform === "TIKTOK_SHOP") return "TikTok Shop";
  if (platform === "SHOPEE") return "Shopee";
  return platform ?? "Marketplace";
}

function platformTone(platform?: string) {
  if (platform === "TIKTOK_SHOP") return "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300";
  if (platform === "SHOPEE") return "border-orange-500/30 bg-orange-500/10 text-orange-700 dark:text-orange-300";
  return "border-border bg-muted text-muted-foreground";
}

type StoreGroup = {
  key: string;
  label: string;
  platform?: string;
  listings: Mapping[];
};

function groupByStore(mappings: Mapping[]): StoreGroup[] {
  const groups = new Map<string, StoreGroup>();
  for (const m of mappings) {
    const key = m.account?.id ?? `unknown-${m.account?.platform ?? "x"}`;
    const existing = groups.get(key);
    if (existing) {
      existing.listings.push(m);
    } else {
      groups.set(key, {
        key,
        label: m.account?.label ?? "Toko tidak dikenal",
        platform: m.account?.platform,
        listings: [m],
      });
    }
  }
  return [...groups.values()];
}

export function VariantStoreLinks({ sku, mappings }: { sku: string; mappings: Mapping[] }) {
  const href = `/products/mapping?q=${encodeURIComponent(sku)}`;

  if (!mappings.length) {
    return (
      <a
        href={href}
        className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-700 transition-colors hover:bg-amber-500/20 dark:text-amber-300"
      >
        <Store className="size-3.5" /> Periksa SKU
      </a>
    );
  }

  const groups = groupByStore(mappings);
  const distinctAttributes = new Set(
    mappings.map((m) => (m.variantAttributes ?? "").trim().toLowerCase()).filter(Boolean)
  );
  const hasAttributeDiff = distinctAttributes.size > 1;

  return (
    <div className="min-w-0 space-y-1.5">
      <a
        href={href}
        className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/50 px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-muted"
      >
        <Store className="size-3.5 text-muted-foreground" />
        <span>{groups.length} toko</span>
        <span className="text-muted-foreground">·</span>
        <span className="text-muted-foreground">{mappings.length} listing</span>
      </a>

      <details className="group max-w-sm text-xs">
        <summary className="flex w-fit cursor-pointer list-none items-center gap-1 rounded px-0.5 py-0.5 text-[11px] font-medium text-primary hover:underline [&::-webkit-details-marker]:hidden">
          <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" />
          Rincian listing
          {hasAttributeDiff && (
            <span className="ml-1 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
              Atribut berbeda
            </span>
          )}
        </summary>

        <div className="mt-1.5 divide-y divide-border overflow-hidden rounded-lg border border-border bg-muted/20">
          {groups.map((store) => (
            <div key={store.key} className="p-2">
              <div className="mb-1.5 flex min-w-0 items-center gap-1.5">
                <span className="truncate text-[11px] font-semibold text-foreground">{store.label}</span>
                <span className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium ${platformTone(store.platform)}`}>
                  {platformLabel(store.platform)}
                </span>
                <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">{store.listings.length} listing</span>
              </div>

              <ul className="space-y-1">
                {store.listings.map((m) => (
                  <li key={m.id} className="rounded-md bg-card px-2 py-1.5 ring-1 ring-border/60">
                    <div className="flex min-w-0 items-baseline justify-between gap-2">
                      <span className="min-w-0 truncate text-[11px] font-medium text-foreground" title={m.variantAttributes ?? undefined}>
                        {m.variantAttributes || <span className="font-normal text-muted-foreground">Atribut belum tersedia</span>}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-muted-foreground" title={`SKU penjual ${m.sellerSku || "belum tersedia"}`}>
                        {m.sellerSku || "—"}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate font-mono text-[10px] text-muted-foreground" title={m.channelSku}>
                      ID {m.channelSku}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </details>
    </div>
  );
}
