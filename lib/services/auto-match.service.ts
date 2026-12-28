import { prisma } from "@/lib/db/prisma";
import { getTikTokUnmapped } from "@/lib/services/marketplace-tiktok.service";

const PROMO_WORDS = new Set(["promo", "murah", "gratis", "free", "official", "ori", "original", "ready", "stok", "best", "sale"]);
const COLOR_ALIASES: Record<string, string> = { kuning: "yellow", yellow: "yellow", hijau: "green", green: "green", hitam: "black", blk: "black", black: "black", putih: "white", white: "white", abu: "grey", abuabu: "grey", grey: "grey", gray: "grey", merah: "red", red: "red", biru: "blue", blue: "blue", navy: "navy", coklat: "brown", brown: "brown" };
const SIZE_ALIASES: Record<string, string> = { kecil: "s", small: "s", sedang: "m", medium: "m", besar: "l", large: "l", xbesar: "xl", xlarge: "xl" };

export type MatchBucket = "exact" | "suggested" | "review" | "new";
export type MatchRow = {
  accountId: string; accountLabel: string; platformProductId: string; channelSku: string; sellerSku: string | null;
  title: string | null; variantName: string | null; imageUrl: string | null; stock: number; bucket: MatchBucket;
  score: number; candidate: { variant: string | null; id: string; sku: string; name: string; imageUrl: string | null; stock: number } | null;
};

function tokens(value: string | null | undefined): string[] {
  return [...new Set((value ?? "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/).filter(Boolean).filter((token) => !PROMO_WORDS.has(token)))];
}
function canonicalTokens(value: string | null | undefined): string[] {
  return tokens(value).map((token) => COLOR_ALIASES[token] ?? SIZE_ALIASES[token] ?? token);
}
type Candidate = NonNullable<MatchRow["candidate"]> & { variant: string | null };
type Source = Pick<MatchRow,"accountId"|"accountLabel"|"platformProductId"|"channelSku"|"sellerSku"|"title"|"variantName"|"imageUrl"|"stock">;

function matchCatalog(candidates: Candidate[], sources: Source[]) {
  const bySku = new Map<string, Candidate | null>();
  // Gunakan judul dan atribut lengkap untuk saran ketika SKU toko berbeda.
  // Pertahankan jumlah, urutan, dan tanda baca pada atribut paket.
  const byDescription = new Map<string, Candidate | null>();
  function description(title?: string | null, variant?: string | null) {
    const clean = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
    if (!title?.trim() || !variant?.trim()) return "";
    return JSON.stringify([clean(title), clean(variant).replace(/[a-z]+/g, w => Object.prototype.hasOwnProperty.call(COLOR_ALIASES,w) ? COLOR_ALIASES[w] : w)]);
  }
  const words = new Map<string, number[]>();
  const index = candidates.map((c, i) => {
    const key = c.sku.trim().toLowerCase();
    bySku.set(key, bySku.has(key) ? null : c);
    const desc = description(c.name, c.variant);
    if (desc) byDescription.set(desc, byDescription.has(desc) ? null : c);
    const terms = new Set(canonicalTokens([c.name,c.variant,c.sku].join(" ")));
    for (const term of terms) {
      const ids = words.get(term) ?? [];
      ids.push(i);
      words.set(term, ids);
    }
    return terms;
  });
  const frequency = new Map<string, number>();
  for (const row of sources) {
    const key = row.sellerSku?.trim().toLowerCase();
    if (key) frequency.set(key, (frequency.get(key) ?? 0) + 1);
  }
  return sources.map((row): MatchRow => {
    const key = row.sellerSku?.trim().toLowerCase() ?? "";
    const exact = key ? bySku.get(key) : undefined;
    const repeated = (frequency.get(key) ?? 0) > 1;
    const result = (bucket: MatchBucket, score: number, candidate: Candidate | null): MatchRow =>
      ({ ...row, bucket, score, candidate });
    if (exact) {
      const left = row.variantName?.trim().toLowerCase();
      const right = exact.variant?.trim().toLowerCase();
      const same = !repeated && left && left === right && row.title?.trim().toLowerCase() === exact.name.trim().toLowerCase();
      return result(same ? "exact" : "review", same ? 1 : 0, exact);
    }
    if (exact === null) return result("review", 0, null);
    const similar = byDescription.get(description(row.title, row.variantName));
    if (similar === null) return result("review", 0, null);
    if (similar) return result("suggested", 0.99, similar);
    const terms = new Set(canonicalTokens([row.title,row.variantName,row.sellerSku].join(" ")));
    const matches = new Map<number, number>();
    for (const term of terms) for (const id of words.get(term) ?? []) {
      matches.set(id, (matches.get(id) ?? 0) + 1);
    }
    let best = 0, next = 0, choice: Candidate | null = null;
    for (const [id, count] of matches) {
      const score = count / (terms.size + index[id].size - count);
      if (score > best) { next = best; best = score; choice = candidates[id]; }
      else next = Math.max(next, score);
    }
    if (best < 0.4) return result(repeated ? "review" : "new", best, null);
    if (best === next) return result("review", best, null);
    const sameVariant = !!row.variantName?.trim() && row.variantName.trim().toLowerCase() === choice?.variant?.trim().toLowerCase();
    return result(sameVariant && !repeated && best >= 0.72 && best - next >= 0.1 ? "suggested" : "review", best, choice);
  });
}

export async function previewAutoMatch(businessId: string, accountId?: string): Promise<{ rows: MatchRow[]; counts: Record<MatchBucket, number> }> {
  if (!accountId) throw new Error("Pilih satu toko.");
  const account = await prisma.platformAccount.findFirst({
    where: { id: accountId, businessId, platform: { in: ["TIKTOK_SHOP","SHOPEE"] } },
    select: { id: true, platform: true, label: true },
  });
  if (!account) throw new Error("Toko tidak ditemukan.");
  const variants = await prisma.productVariant.findMany({
    where: { isArchived: false, masterProduct: { businessId, isActive: true, status: "active", type: "single" } },
    select: { id: true, sku: true, stock: true, name: true, masterProduct: { select: { name: true, imageUrl: true } } },
  });
  const candidates = variants.map(v => ({ id:v.id, sku:v.sku, variant:v.name, name:v.masterProduct.name, imageUrl:v.masterProduct.imageUrl, stock:v.stock }));
  const sources: Source[] = [];
  if (account.platform === "SHOPEE") {
    const listings = await prisma.productMapping.findMany({
      where: { accountId, variantId: null },
      select: { channelSku:true, platformProductId:true, sellerSku:true, platformTitle:true, variantAttributes:true, imageUrl:true, platformStock:true },
      orderBy: { channelSku:"asc" },
    });
    for (const m of listings) sources.push({ accountId, accountLabel:account.label, platformProductId:m.platformProductId ?? "", channelSku:m.channelSku, sellerSku:m.sellerSku, title:m.platformTitle, variantName:m.variantAttributes, imageUrl:m.imageUrl, stock:m.platformStock ?? 0 });
  } else {
    const unmapped = await getTikTokUnmapped(businessId, accountId);
    for (const store of unmapped) if (store.accountId === accountId)
      for (const product of store.unmapped) for (const sku of product.skus)
        if (sku.skuId) sources.push({ accountId, accountLabel:store.label, platformProductId:product.platformProductId, channelSku:sku.skuId, sellerSku:sku.sellerSku, title:product.title, variantName:sku.skuName ?? null, imageUrl:sku.imageUrl ?? product.imageUrl, stock:sku.stock });
  }
  const rows = matchCatalog(candidates, sources);
  // Beberapa warna yang mengarah ke satu varian harus ditinjau sendiri.
  const uses = new Map<string, number>();
  for (const {candidate} of rows) if (candidate) uses.set(candidate.id, (uses.get(candidate.id) ?? 0) + 1);
  for (const row of rows) if (row.candidate && uses.get(row.candidate.id)! > 1 && row.bucket === "suggested") row.bucket = "review";
  const counts = { exact: 0, suggested: 0, review: 0, new: 0 } as Record<MatchBucket, number>;
  for (const row of rows) counts[row.bucket] += 1;
  return { rows, counts };
}

export async function applyAutoMatch(businessId: string, decisions: Array<{ accountId: string; channelSku: string; variantId?: string; expectedBucket?: MatchBucket; createMaster?: boolean; masterName?: string; sku?: string; imageUrl?: string | null }>) {
  if (!decisions.length || decisions.length > 500) throw new Error("Pilih 1–500 hasil auto-match untuk diproses.");
  const ids = [...new Set(decisions.map((d) => d.accountId))];
  const accounts = await prisma.platformAccount.findMany({ where: { id: { in: ids }, businessId }, select: { id: true } });
  if (accounts.length !== ids.length) throw new Error("Ada toko yang bukan milik brand aktif.");
  if (ids.length !== 1) throw new Error("Pilih satu toko per proses.");
  const preview = await previewAutoMatch(businessId, ids[0]);
  const current = new Map(preview.rows.map(row => [row.channelSku, row]));
  if (current.size !== preview.rows.length) throw new Error("Kode marketplace ganda. Periksa data toko.");
  for (const d of decisions) {
    const row = current.get(d.channelSku);
    if (!row || (d.expectedBucket && row.bucket !== d.expectedBucket) || d.createMaster || !d.variantId || row.candidate?.id !== d.variantId)
      throw new Error("Kandidat berubah. Muat ulang pratinjau.");
  }
  return prisma.$transaction(async (tx) => {
    let mapped = 0; const created = 0;
    for (const decision of decisions) {
      const variantId = decision.variantId;
      if (!variantId) throw new Error("Varian tujuan wajib diisi.");
      const variant = await tx.productVariant.findFirst({ where: { id: variantId, masterProduct: { businessId, isActive:true, status:"active", type:"single" }, isArchived:false }, select:{ id:true } });
      if (!variant) throw new Error("Varian tujuan tidak aktif.");
      const source = current.get(decision.channelSku)!;
      const where = { accountId: decision.accountId, channelSku: decision.channelSku };
      const existing = await tx.productMapping.findUnique({ where: { accountId_channelSku: where }, select: { id:true, updatedAt:true, variantId:true } });
      const data = { variantId, origin:"auto", updatedAt:new Date() };
      if (existing) {
        const updated = await tx.productMapping.updateMany({ where:{id:existing.id, ...where, variantId:null, updatedAt:existing.updatedAt}, data });
        if (updated.count !== 1) throw new Error("Hubungan berubah. Muat ulang pratinjau.");
      } else {
        await tx.productMapping.create({ data: { ...where, ...data, sellerSku:source.sellerSku, platformProductId:source.platformProductId || null, platformTitle:source.title, variantAttributes:source.variantName } });
      }
      mapped += 1;
    }
    return { mapped, created };
  }, { timeout: 30000 });
}
