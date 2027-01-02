import { prisma } from "@/lib/db/prisma";
import { getStockReviews } from "./stock-review.service";

type Variant = {
  id: string;
  sku: string;
  stock: number;
  safetyStock: number;
  name: string;
  variantName: string | null;
  productId: string;
  countedAt: Date | null;
  listings: number;
  stores: number;
  attributes: string[];
};

// Same population as the initial stock gate. Every variant is counted once,
// even when multiple marketplace accounts share its seller SKU.
export async function warehouseVariants(businessId: string) {
  return prisma.$queryRaw<Variant[]>`
    WITH physical AS (
      SELECT sl."variantId", MAX(sl."createdAt") AS counted
      FROM "StockLedger" sl JOIN "ProductVariant" v ON v.id=sl."variantId"
      JOIN "MasterProduct" p ON p.id=v."masterProductId"
      WHERE p."businessId"=${businessId} AND sl.reason IN ('INITIAL_STOCK','STOCK_OPNAME')
      GROUP BY sl."variantId"
      UNION ALL
      SELECT i."variantId", MAX(o."finalizedAt")
      FROM "StockOpnameItem" i JOIN "StockOpname" o ON o.id=i."opnameId"
      JOIN "ProductVariant" v ON v.id=i."variantId" JOIN "MasterProduct" p ON p.id=v."masterProductId"
      WHERE p."businessId"=${businessId} AND i."countedStock" IS NOT NULL
        AND o.status='COMPLETED' AND o."finalizedAt" IS NOT NULL AND o."cancelledAt" IS NULL
      GROUP BY i."variantId"
    ), channels AS (
      SELECT m."variantId", COUNT(*)::int AS listings, COUNT(DISTINCT m."accountId")::int AS stores,
        array_remove(array_agg(DISTINCT NULLIF(TRIM(m."variantAttributes"),'')),NULL) AS attributes
      FROM "ProductMapping" m JOIN "PlatformAccount" a ON a.id=m."accountId"
      WHERE a."businessId"=${businessId} AND m."variantId" IS NOT NULL GROUP BY m."variantId"
    )
    SELECT v.id, v.sku, v.stock, v."safetyStock", v.name AS "variantName", p.name, p.id AS "productId", t.counted AS "countedAt",
      COALESCE(c.listings,0) AS listings, COALESCE(c.stores,0) AS stores,
      COALESCE(c.attributes, ARRAY[]::text[]) AS attributes
    FROM "ProductVariant" v JOIN "MasterProduct" p ON p.id=v."masterProductId"
    LEFT JOIN channels c ON c."variantId"=v.id
    LEFT JOIN (SELECT "variantId",MAX(counted) AS counted FROM physical GROUP BY "variantId") t ON t."variantId"=v.id
    WHERE p."businessId"=${businessId} AND p."isActive" AND NOT v."isArchived"
    ORDER BY v.sku, v.id
  `;
}

export async function warehouseReadiness(businessId: string, params: URLSearchParams) {
  const [variants, reviews, warehouses, settings, stores] = await Promise.all([
    warehouseVariants(businessId),
    getStockReviews(businessId),
    prisma.inventoryWarehouse.findMany({
      where: { businessId },
      select: { name: true },
      orderBy: { name: "asc" },
    }),
    prisma.inventorySetting.findUnique({ where: { businessId }, select: { stockBaselineReady: true } }),
    prisma.platformAccount.count({ where: { businessId } }),
  ]);
  const flagged = new Map(reviews.map((r) => [r.variantId, r.reasons]));
  const rows = variants.map((v) => ({
    ...v,
    countedAt: v.countedAt?.toISOString() ?? null,
    reasons: flagged.get(v.id) ?? [],
  }));
  const mapped = rows.filter((r) => r.listings > 0);
  const missing = mapped.filter((r) => !r.countedAt).length;
  const summary = {
    total: rows.length,
    mapped: mapped.length,
    missing,
    counted: mapped.length - missing,
    unmapped: rows.length - mapped.length,
    review: reviews.length,
    mixed: rows.filter((r) => r.attributes.length > 1).length,
    confirmed: settings?.stockBaselineReady ?? false,
    stores,
    warehouses: warehouses.map((w) => w.name),
  };
  const q = params.get("q")?.trim().toLowerCase() ?? "";
  const filter = params.get("filter");
  const filtered = rows.filter((r) => {
    if (filter === "missing" && (!r.listings || r.countedAt)) return false;
    if (filter === "unmapped" && r.listings) return false;
    if (filter === "review" && !r.reasons.length) return false;
    if (filter === "mixed" && r.attributes.length < 2) return false;
    return (
      !q || [r.sku, r.name, r.variantName, ...r.attributes].some((value) => value?.toLowerCase().includes(q))
    );
  });
  const size = 40;
  const pages = Math.max(1, Math.ceil(filtered.length / size));
  const page = Math.min(pages, Math.max(1, Math.floor(Number(params.get("page"))) || 1));
  return {
    summary,
    total: filtered.length,
    page,
    pages,
    rows: params.get("format") === "xlsx" ? filtered : filtered.slice((page - 1) * size, page * size),
  };
}
export type WarehouseReadiness = Awaited<ReturnType<typeof warehouseReadiness>>;
