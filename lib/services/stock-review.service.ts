import { prisma } from "@/lib/db/prisma";
import { stockReviewReason } from "@/lib/services/stock-review.policy";

export async function getStockReviews(businessId: string, variantIds?: string[]) {
  const variants = await prisma.productVariant.findMany({
    where: {
      masterProduct: { businessId, isActive: true },
      isArchived: false,
      ...(variantIds ? { id: { in: variantIds } } : {}),
    },
    select: {
      id: true,
      sku: true,
      stock: true,
      masterProduct: { select: { name: true } },
      stockOpnameItem: {
        where: {
          countedStock: { not: null },
          opname: { status: "COMPLETED", finalizedAt: { not: null }, cancelledAt: null },
        },
        orderBy: { opname: { finalizedAt: "desc" } },
        take: 1,
        select: { countedStock: true, opname: { select: { finalizedAt: true } } },
      },
      stockLedger: {
        where: { reason: { in: ["INIT", "INITIAL_STOCK", "STOCK_OPNAME"] } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 1,
        select: { stockAfter: true, reason: true, createdAt: true },
      },
    },
  });
  return variants.flatMap((variant) => {
    const last = variant.stockLedger[0];
    // An unchanged physical count has no adjustment ledger. It still supersedes an older import.
    const count = variant.stockOpnameItem[0];
    const initial =
      count?.opname.finalizedAt &&
      count.countedStock !== null &&
      (!last || count.opname.finalizedAt > last.createdAt)
        ? { stockAfter: count.countedStock, reason: "STOCK_OPNAME" }
        : last;
    const reasons = [
      ...new Set(
        [stockReviewReason(variant.stock), initial ? stockReviewReason(initial.stockAfter) : null].filter(
          (reason): reason is string => reason !== null,
        ),
      ),
    ];
    return reasons.length
      ? [
          {
            variantId: variant.id,
            sku: variant.sku,
            name: variant.masterProduct.name,
            stock: variant.stock,
            initialStock: initial?.stockAfter ?? null,
            initialReason: initial?.reason ?? null,
            reasons,
          },
        ]
      : [];
  });
}
