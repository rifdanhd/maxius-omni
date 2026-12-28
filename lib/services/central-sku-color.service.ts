import crypto from "node:crypto";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { lockSellerSkus } from "@/lib/services/master-sku.service";

import { COLOR_OPTIONS, SKU_PART, inspectAttributeColors, suggestBaseSku, type VariantSegment } from "@/lib/services/central-sku-color.policy";
export { COLOR_OPTIONS, SKU_PART, colorMeta, normalizeSkuPart, canonicalColor, composeCentralSku, suggestBaseSku, inferVariantSegment, inspectAttributeColors, type VariantSegment } from "@/lib/services/central-sku-color.policy";

type MappingLike = {
  id: string;
  channelSku: string;
  sellerSku: string | null;
  variantAttributes: string | null;
  platformTitle?: string | null;
  imageUrl?: string | null;
  account: { id: string; platform: string; label: string };
};

type WarehouseStockLike = { warehouseId: string; stock: number; safetyStock: number };

type VariantLike = {
  id: string;
  sku: string;
  name: string | null;
  stock: number;
  safetyStock: number;
  version: number;
  isArchived: boolean;
  productMapping: MappingLike[];
  warehouseStock: WarehouseStockLike[];
};

type ProductLike = {
  id: string;
  name: string;
  imageUrl?: string | null;
  isActive: boolean;
  type: string;
  productVariant: VariantLike[];
};

export type SkuGroupingPreview = {
  productId: string;
  productName: string;
  productImageUrl: string | null;
  baseSku: string;
  colorOptions: Array<{ key: string; label: string; swatch: string }>;
  affectedListings: number;
  stores: Array<{ id: string; label: string; platform: string; listings: number }>;
  warehouseStockTotal: number;
  variants: Array<{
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
    mappings: Array<{
      id: string;
      channelSku: string;
      sellerSku: string | null;
      variantAttributes: string | null;
      platformTitle: string | null;
      imageUrl: string | null;
      platform: string;
      store: string;
    }>;
  }>;
};

export function buildSkuGroupingPreview(product: ProductLike): SkuGroupingPreview {
  const storeCounts = new Map<string, { id: string; label: string; platform: string; listings: number }>();
  let affectedListings = 0;
  let warehouseStockTotal = 0;

  const variants = product.productVariant.map((variant) => {
    const attrValues = variant.productMapping
      .map((mapping) => mapping.variantAttributes?.trim() || "")
      .filter(Boolean);
    const uniqueAttrs = [...new Set(attrValues)];
    const values = [
      variant.name,
      variant.sku,
      ...variant.productMapping.flatMap((mapping) => [mapping.variantAttributes, mapping.sellerSku]),
    ];
    const info = inspectAttributeColors(values);
    affectedListings += variant.productMapping.length;
    for (const mapping of variant.productMapping) {
      const current = storeCounts.get(mapping.account.id) ?? {
        id: mapping.account.id,
        label: mapping.account.label,
        platform: mapping.account.platform,
        listings: 0,
      };
      current.listings += 1;
      storeCounts.set(mapping.account.id, current);
    }
    const warehouseStock = variant.warehouseStock.length > 0
      ? variant.warehouseStock.reduce((sum, row) => sum + row.stock, 0)
      : variant.stock;
    warehouseStockTotal += warehouseStock;
    const imageUrl = variant.productMapping.find((mapping) => mapping.imageUrl)?.imageUrl ?? null;
    return {
      id: variant.id,
      sku: variant.sku,
      name: variant.name,
      version: variant.version,
      stock: variant.stock,
      safetyStock: variant.safetyStock,
      imageUrl,
      masterImageUrl: product.imageUrl ?? null,
      attributes: uniqueAttrs,
      segment: info.segment,
      suggestedColor: info.colors.length === 1 ? info.colors[0] : null,
      colors: info.colors,
      attributeConflict: info.conflict || info.segmentConflict,
      segmentConflict: info.segmentConflict,
      listings: variant.productMapping.length,
      stores: [...new Set(variant.productMapping.map((mapping) => mapping.account.label))].sort(),
      warehouseStock,
      mappings: variant.productMapping.map((mapping) => ({
        id: mapping.id,
        channelSku: mapping.channelSku,
        sellerSku: mapping.sellerSku,
        variantAttributes: mapping.variantAttributes,
        platformTitle: mapping.platformTitle ?? null,
        imageUrl: mapping.imageUrl ?? null,
        platform: mapping.account.platform,
        store: mapping.account.label,
      })),
    };
  });

  return {
    productId: product.id,
    productName: product.name,
    productImageUrl: product.imageUrl ?? null,
    baseSku: suggestBaseSku(product.productVariant.map((variant) => variant.sku)),
    colorOptions: COLOR_OPTIONS.map(({ key, label, swatch }) => ({ key, label, swatch })),
    affectedListings,
    stores: [...storeCounts.values()].sort((a, b) => a.label.localeCompare(b.label)),
    warehouseStockTotal,
    variants,
  };
}

export async function getSkuGroupingPreview(tx: Prisma.TransactionClient, businessId: string, productId: string) {
  const product = await tx.masterProduct.findFirst({
    where: { id: productId, businessId, isActive: true, type: "single" },
    select: {
      id: true,
      name: true,
      imageUrl: true,
      isActive: true,
      type: true,
      productVariant: {
        where: { isArchived: false },
        select: {
          id: true,
          sku: true,
          name: true,
          stock: true,
          safetyStock: true,
          version: true,
          isArchived: true,
          productMapping: {
            select: {
              id: true,
              channelSku: true,
              sellerSku: true,
              variantAttributes: true,
              platformTitle: true,
              imageUrl: true,
              account: { select: { id: true, platform: true, label: true } },
            },
            orderBy: { updatedAt: "desc" },
          },
          warehouseStock: { select: { warehouseId: true, stock: true, safetyStock: true } },
        },
        orderBy: { sku: "asc" },
      },
    },
  });
  return product ? buildSkuGroupingPreview(product) : null;
}

export const skuChangeSchema = z.object({
  productId: z.string().min(1).max(200),
  changes: z.array(z.object({
    id: z.string().min(1).max(200),
    old: z.string().max(512),
    sku: z.string().max(200).regex(SKU_PART),
  }).strict()).min(1).max(200),
  acknowledgeConflicts: z.boolean().optional().default(false),
}).strict();

export type SkuChangeInput = z.infer<typeof skuChangeSchema>;

export class SkuGroupingConflict extends Error {}

export async function updateCentralVariantSkus(
  businessId: string,
  actor: { id: string; username: string },
  input: SkuChangeInput
) {
  const codes = input.changes.map((change) => change.sku.toUpperCase());
  const ids = input.changes.map((change) => change.id);
  if (new Set(ids).size !== ids.length || new Set(codes).size !== codes.length) {
    throw new SkuGroupingConflict("SKU atau varian ganda.");
  }

  return await prismaTransaction(async (tx) => {
    const old = input.changes.map((change) => change.old);
    await lockSellerSkus(tx, businessId, [input.productId, ...old, ...codes, ...old.map((s) => s.toUpperCase())]);

    const preview = await getSkuGroupingPreview(tx, businessId, input.productId);
    if (!preview) throw new SkuGroupingConflict("Produk tidak ditemukan dalam bisnis ini.");

    const rows = await tx.productVariant.findMany({
      where: {
        masterProductId: input.productId,
        isArchived: false,
        masterProduct: { businessId, isActive: true, type: "single" },
        id: { in: ids },
      },
      select: { id: true, sku: true, version: true },
    });
    const duplicate = await tx.productVariant.findFirst({
      where: {
        masterProduct: { businessId },
        sku: { in: codes, mode: "insensitive" },
        id: { notIn: ids },
      },
      select: { sku: true },
    });
    if (duplicate) throw new SkuGroupingConflict(`SKU "${duplicate.sku}" sudah digunakan dalam katalog. Periksa kembali kode baru.`);

    const keys = await tx.masterSkuKey.findMany({
      where: { businessId, sellerSku: { in: [...old, ...codes], mode: "insensitive" } },
      select: { sellerSku: true, variantId: true },
    });
    const mapped = await tx.productMapping.findMany({
      where: { account: { businessId }, sellerSku: { in: [...old, ...codes], mode: "insensitive" } },
      select: { sellerSku: true, variantId: true },
    });

    const targetSegments = new Map<string, string>();
    for (const change of input.changes) {
      const row = rows.find((item) => item.id === change.id && item.sku === change.old);
      if (!row) throw new SkuGroupingConflict("Varian berubah. Muat ulang katalog.");
      const variantPreview = preview.variants.find((item) => item.id === change.id);
      if (!variantPreview) throw new SkuGroupingConflict("Varian tidak aktif atau tidak termasuk bisnis ini.");
      if (variantPreview.segmentConflict) {
        throw new SkuGroupingConflict("Varian Anak dan Dewasa tidak boleh digabung ke SKU pusat yang sama.");
      }
      if (variantPreview.attributeConflict && !input.acknowledgeConflicts) {
        throw new SkuGroupingConflict("Atribut warna atau ukuran tidak konsisten antar toko. Aktifkan pengelompokan manual dan konfirmasi peringatan sebelum menyimpan.");
      }
      const oldUpper = change.old.toUpperCase();
      const newUpper = change.sku.toUpperCase();
      const relevant = [oldUpper, newUpper];
      if ([...keys, ...mapped].some((item) => item.sellerSku && relevant.includes(item.sellerSku.toUpperCase()) && item.variantId !== change.id)) {
        throw new SkuGroupingConflict("Kode terkait dengan listing lain atau belum dipetakan. Periksa Hubungkan Produk.");
      }
      if (
        mapped.some((item) => item.sellerSku?.toUpperCase() === oldUpper) &&
        !keys.some((item) => item.sellerSku.toUpperCase() === oldUpper && item.variantId === change.id)
      ) {
        throw new SkuGroupingConflict("Kode lama masih menjadi acuan toko tanpa kunci pemetaan. Periksa Hubungkan Produk.");
      }
      if (variantPreview.segment !== "unknown") {
        const previous = targetSegments.get(newUpper);
        if (previous && previous !== variantPreview.segment) {
          throw new SkuGroupingConflict("Varian Anak dan Dewasa tidak boleh digabung ke SKU pusat yang sama.");
        }
        targetSegments.set(newUpper, variantPreview.segment);
      }
    }

    for (const change of input.changes) {
      const row = rows.find((item) => item.id === change.id)!;
      const result = await tx.productVariant.updateMany({
        where: { masterProductId: input.productId, isArchived: false, masterProduct: { businessId }, id: change.id, version: row.version, sku: change.old },
        data: { sku: change.sku, version: { increment: 1 } },
      });
      if (result.count !== 1) throw new SkuGroupingConflict("Data berubah. Muat ulang katalog.");
    }

    const account = await tx.platformAccount.findFirst({ where: { businessId }, select: { id: true }, orderBy: { id: "asc" } });
    const auditId = crypto.randomUUID();
    if (account) {
      await tx.syncLog.create({ data: {
        id: auditId,
        accountId: account.id,
        direction: "internal",
        kind: "central_sku_rename",
        status: "SUCCESS",
        message: `SKU pusat diperbarui oleh ${actor.username} pada produk ${preview.productName}.`,
        payload: JSON.stringify({ productId: input.productId, changed: input.changes.length, userId: actor.id, stockChanged: false }),
      } });
    }

    return {
      updated: input.changes.length,
      affectedListings: preview.affectedListings,
      stores: preview.stores.length,
      warehouseStockTotal: preview.warehouseStockTotal,
      audited: Boolean(account),
      auditId: account ? auditId : null,
    };
  });
}

async function prismaTransaction<T>(callback: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  const { prisma } = await import("@/lib/db/prisma");
  return prisma.$transaction(callback, { timeout: 30000 });
}
