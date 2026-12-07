import crypto from "node:crypto";
import { prisma } from "@/lib/db/prisma";
import { getItemList, getItemBaseInfo, getModelList, readStockInfo, itemBaseImage } from "@/lib/integrations/shopee";
import { loadShopeeAccount, withRefreshedToken } from "@/lib/services/marketplace-shopee.service";
import { shopeeRawWithModels } from "@/lib/services/shopee-raw";
import { variantAttributesFromRaw } from "@/lib/services/variant-attributes";
import { shopeeProductStatus } from "@/lib/services/shopee-product-status";

const STATUSES = ["NORMAL", "UNLIST", "BANNED", "REVIEWING", "SELLER_DELETE", "SHOPEE_DELETE"];
export type ShopeePullCursor = { statusIndex: number; offset: number };

export async function pullShopeeCatalog(businessId: string, accountId: string, cursor: ShopeePullCursor) {
  const account = await loadShopeeAccount(accountId);
  if (!account || account.platform !== "SHOPEE" || account.businessId !== businessId) return null;
  if (cursor.statusIndex >= STATUSES.length) throw new Error("Status produk tidak valid.");
  const signal = AbortSignal.timeout(40_000);
  const call = <T>(fn: Parameters<typeof withRefreshedToken<T>>[1]) => withRefreshedToken(account, fn, signal);
  const listing = await call((token, shopId, creds) => getItemList(token, shopId, {
    offset: cursor.offset, pageSize: 5, itemStatus: [STATUSES[cursor.statusIndex]],
  }, creds));
  if (listing.hasNextPage && listing.nextOffset <= cursor.offset) throw new Error("Shopee tidak mengembalikan halaman berikutnya. Coba lagi.");
  const ids = listing.items.map((item) => Number(item.item_id));
  if (ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) throw new Error("ID produk Shopee tidak valid.");
  const infos = await call((token, shopId, creds) => getItemBaseInfo(token, shopId, ids, creds));
  if (infos.length !== ids.length || infos.some((info) => !ids.includes(Number(info.item_id)))) {
    throw new Error("Sebagian detail produk belum dikembalikan Shopee. Coba lagi untuk melanjutkan.");
  }
  let variants = 0;
  for (const info of infos) {
    signal.throwIfAborted();
    const itemId = String(info.item_id);
    const deleted = ["SELLER_DELETE", "SHOPEE_DELETE"].includes(String(info.item_status));
    const { models } = info.has_model === false || deleted ? { models: [] }
      : await call((token, shopId, creds) => getModelList(token, shopId, Number(itemId), creds));
    const raw = shopeeRawWithModels({ ...info, catalog_image_url: itemBaseImage(info) }, models);
    const descriptors = models.length ? models.map((model) => ({
      modelId: String(model.model_id), sellerSku: model.model_sku?.trim() || null, stock: readStockInfo(model),
      price: priceOf(model),
    })) : [{ modelId: "0", sellerSku: typeof info.item_sku === "string" ? info.item_sku.trim() || null : null,
      stock: readStockInfo(info), price: priceOf(info) }];
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`shopee-catalog:${accountId}:${itemId}`}, 0))`;
      const known = await tx.productMapping.findMany({ where: { accountId, OR: [{ platformProductId: itemId }, { channelSku: { in: descriptors.map((descriptor) => `${itemId}:${descriptor.modelId}`) } }] }, select: {
        id: true, channelSku: true, platformProductId: true, platformSkuId: true,
      } });
      for (const descriptor of descriptors) {
        const channelSku = `${itemId}:${descriptor.modelId}`;
        const hits = known.filter((mapping) => mapping.channelSku === channelSku ||
          (mapping.platformProductId === itemId && (mapping.platformSkuId === descriptor.modelId ||
            (mapping.platformSkuId === null && descriptor.sellerSku !== null &&
              descriptors.filter((candidate) => candidate.sellerSku === descriptor.sellerSku).length === 1 &&
              mapping.channelSku === descriptor.sellerSku))));
        const data = { platformProductId: itemId, platformSkuId: descriptor.modelId, sellerSku: descriptor.sellerSku,
          platformTitle: typeof info.item_name === "string" ? info.item_name : null,
          platformStatus: shopeeProductStatus(typeof info.item_status === "string" ? info.item_status : STATUSES[cursor.statusIndex]),
          platformStatusRaw: raw, imageUrl: itemBaseImage(info),
          variantAttributes: variantAttributesFromRaw("SHOPEE", raw, channelSku), lastSyncedAt: new Date(), updatedAt: new Date(),
          ...(descriptor.stock !== null ? { platformStock: descriptor.stock } : {}),
          ...(descriptor.price !== null ? { price: descriptor.price, priceUpdatedAt: new Date() } : {}),
        };
        if (hits.length) await tx.productMapping.updateMany({ where: { accountId, id: { in: hits.map((hit) => hit.id) } }, data });
        else await tx.productMapping.upsert({ where: { accountId_channelSku: { accountId, channelSku } },
          create: { id: crypto.randomUUID(), accountId, channelSku, origin: "auto", ...data }, update: data });
      }
    }, { timeout: 10_000 });
    variants += descriptors.length;
  }
  const nextCursor = listing.hasNextPage ? { ...cursor, offset: listing.nextOffset }
    : cursor.statusIndex + 1 < STATUSES.length ? { statusIndex: cursor.statusIndex + 1, offset: 0 } : null;
  return { ok: true, accountId, label: account.label, items: infos.length, variants, nextCursor };
}

function priceOf(value: unknown): number | null {
  const prices = (value as { price_info?: Array<{ current_price?: unknown }> })?.price_info;
  const price = prices?.[0]?.current_price;
  return typeof price === "number" && Number.isFinite(price) && price >= 0 ? price : null;
}
