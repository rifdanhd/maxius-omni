/**
 * [TEST] Split manual ketika MasterSkuKey varian memakai seller SKU lama
 * (MAXS-KK-AS) sedangkan 16 mapping memakai MAX-KK-AS.
 *
 * Jalankan: npx tsx scripts/test-sku-split-legacy-seller-key.integration.mts
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { setupTestDb } from "@/scripts/lib/test-db";

const adminUrl = new URL(process.env.POSTGRES_ADMIN_URL ?? process.env.POSTGRES_URL ?? "postgresql://udan@localhost:5432/postgres");
assert.ok(["localhost", "127.0.0.1", "::1"].includes(adminUrl.hostname), "Test hanya boleh memakai PostgreSQL lokal");
process.env.POSTGRES_URL = adminUrl.toString();
process.env.PII_ENC_KEY = "ab".repeat(32);
process.env.TIKTOK_APP_KEY = "split-legacy-key";
process.env.TIKTOK_APP_SECRET = "split-legacy-secret";

const db = setupTestDb("split_legacy_seller_key");
const { prisma } = await import("@/lib/db/prisma");
const { splitSku, snapshot } = await import("@/lib/services/sku-split.service");
const { getSkuGroupingPreview } = await import("@/lib/services/central-sku-color.service");
const { suggestListing, listingSku } = await import("@/lib/services/central-sku-color.policy");
const { findMasterSku } = await import("@/lib/services/master-sku.service");
const { syncTikTokListings } = await import("@/lib/services/marketplace-tiktok.service");

const VAR_SKU = "MAXS-KK-AS";
const LEGACY_KEY = "MAXS-KK-AS";
const LISTING_SELLER_SKU = "MAX-KK-AS";

const colors = ["Merah", "Putih", "Oren", "Biru Muda", "Hitam", "Kuning", "Hijau", "Pink"];
const segments = ["Anak", "Dewasa"] as const;
const labels = colors.flatMap((color) => segments.map((segment) => `${color}, ${segment}`));
const sourceChannelSkus = Array.from({ length: 16 }, (_, i) => `legacy-channel-${i}`);
const remoteOnlySkus = [
  { id: "remote-new", seller_sku: LISTING_SELLER_SKU, stock: 1 },
  { id: "remote-history", seller_sku: LISTING_SELLER_SKU, stock: 1 },
  { id: "remote-other", seller_sku: LISTING_SELLER_SKU, stock: 1 },
  { id: "remote-legacy-key", seller_sku: LEGACY_KEY, stock: 1 },
];
const remoteSkus = [
  ...sourceChannelSkus.map((id, i) => ({ id, seller_sku: LISTING_SELLER_SKU, stock: 1, sku_name: labels[i] })),
  ...remoteOnlySkus,
];
globalThis.fetch = (async (input: unknown) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? String(input) : (input as { url: string }).url);
  if (url.pathname.endsWith("/products/search")) {
    return new Response(JSON.stringify({
      code: 0,
      data: {
        products: [{ id: "product-active", title: "Kaos Kaki", status: "ACTIVE", skus: remoteSkus }],
        next_page_token: null,
      },
    }), { status: 200, headers: { "content-type": "application/json" } });
  }
  return new Response(JSON.stringify({ error: "unexpected", message: url.href }), { status: 500, headers: { "content-type": "application/json" } });
}) as typeof fetch;

try {
  const businessId = "legacy-key-biz";
  const productId = "legacy-key-prod";
  const oldVariantId = "legacy-key-old-variant";
  const warehouseId = "legacy-key-wh";
  const actorId = "legacy-key-actor";
  const tiktokAccountId = "legacy-key-tiktok";
  const otherAccountId = "legacy-key-other";

  await prisma.business.create({ data: { id: businessId, name: "Legacy Key Brand" } });
  await prisma.user.create({ data: { id: actorId, username: "legacy-key-tester", passwordHash: "fixture" } });
  await prisma.inventoryWarehouse.create({ data: { id: warehouseId, businessId, name: "Utama", isDefault: true } });
  await prisma.inventorySetting.create({ data: { id: businessId, businessId, stockBaselineReady: false } });
  await prisma.masterProduct.create({
    data: {
      id: productId,
      businessId,
      name: "Kaos Kaki",
      productVariant: { create: { id: oldVariantId, sku: VAR_SKU, stock: 16, safetyStock: 0 } },
    },
  });
  await prisma.variantWarehouseStock.upsert({
    where: { variantId_warehouseId: { variantId: oldVariantId, warehouseId } },
    create: { variantId: oldVariantId, warehouseId, stock: 16, safetyStock: 0 },
    update: { stock: 16, safetyStock: 0 },
  });
  await prisma.masterSkuKey.create({ data: { businessId, sellerSku: LEGACY_KEY, variantId: oldVariantId } });

  await prisma.platformAccount.createMany({ data: [
    { id: tiktokAccountId, businessId, platform: "TIKTOK_SHOP", label: "TikTok Baru", externalShopId: "810003", accessToken: "test-token", shopCipher: "test-cipher", stockPushEnabled: false },
    { id: otherAccountId, businessId, platform: "SHOPEE", label: "Toko Lain", externalShopId: "810004", stockPushEnabled: false },
  ] });

  const mappings = labels.map((label, i) => ({
    id: `legacy-map-${i}`,
    accountId: tiktokAccountId,
    channelSku: sourceChannelSkus[i],
    variantId: oldVariantId,
    sellerSku: LISTING_SELLER_SKU,
    variantAttributes: label,
    updatedAt: new Date(),
  }));
  await prisma.productMapping.createMany({ data: mappings });
  assert.equal(await prisma.productMapping.count({ where: { variantId: oldVariantId, sellerSku: LISTING_SELLER_SKU } }), 16);

  const preview = (await getSkuGroupingPreview(prisma, businessId, productId))!;
  assert.equal(preview.variants.length, 1);
  assert.equal(preview.variants[0].mappings.length, 16);

  const choices = preview.variants[0].mappings.map((m) => {
    const choice = suggestListing(m);
    assert.notEqual(choice.segment, "unknown");
    return { ...choice, segment: choice.segment as "anak" | "dewasa" };
  });
  const base = VAR_SKU;
  const grouped = new Map<string, number>();
  for (const choice of choices) {
    const sku = listingSku(base, choice);
    assert.ok(sku, `SKU tujuan harus terbentuk untuk ${choice.id}`);
    grouped.set(sku, (grouped.get(sku) ?? 0) + 1);
  }
  assert.equal(grouped.size, 16);
  const amounts = [...grouped.keys()].sort().map((sku) => ({ sku, stock: 1, safety: 0 }));

  const result = await splitSku(businessId, actorId, {
    action: "split",
    confirmed: true,
    productId,
    base,
    snapshot: snapshot(preview),
    choices,
    amounts,
  });
  assert.equal(result.updated, 16);

  const oldVariant = () => prisma.productVariant.findUniqueOrThrow({ where: { id: oldVariantId } });
  assert.equal((await oldVariant()).isArchived, true);
  assert.equal((await oldVariant()).stock, 0);

  const active = await prisma.productVariant.findMany({ where: { masterProductId: productId, isArchived: false } });
  assert.equal(active.length, 16);
  assert.equal(active.reduce((sum, row) => sum + row.stock, 0), 16);
  assert.equal(await prisma.productMapping.count({ where: { variantId: { in: active.map((v) => v.id) }, sellerSku: LISTING_SELLER_SKU } }), 16);
  assert.equal(await prisma.productMapping.count({ where: { variantId: oldVariantId } }), 0);
  const splitMappings = await prisma.productMapping.findMany({
    where: { variantId: { in: active.map((v) => v.id) } },
    select: { id: true, channelSku: true, sellerSku: true, variantId: true },
    orderBy: { id: "asc" },
  });
  assert.equal(splitMappings.length, 16);
  for (const variant of active) {
    assert.equal(splitMappings.filter((mapping) => mapping.variantId === variant.id).length, 1);
  }

  assert.equal((await prisma.masterSkuKey.findUniqueOrThrow({ where: { businessId_sellerSku: { businessId, sellerSku: LEGACY_KEY } } })).variantId, null);
  assert.equal((await prisma.masterSkuKey.findUniqueOrThrow({ where: { businessId_sellerSku: { businessId, sellerSku: LISTING_SELLER_SKU } } })).variantId, null);

  for (const sellerSku of [LEGACY_KEY, LISTING_SELLER_SKU]) {
    const resolution = await prisma.$transaction((tx) => findMasterSku(tx, businessId, sellerSku));
    assert.equal(resolution.variantId, null, `findMasterSku(${sellerSku}) tidak boleh memilih varian`);
    assert.equal(resolution.ambiguous, true);
  }
  assert.equal((await oldVariant()).isArchived, true);

  await prisma.order.create({
    data: {
      id: crypto.randomUUID(),
      orderNo: "LEGACY-HISTORY",
      accountId: tiktokAccountId,
      status: "COMPLETED",
      updatedAt: new Date(),
      items: { create: { id: crypto.randomUUID(), channelSku: "remote-history", variantId: oldVariantId, qty: 1 } },
    },
  });
  await prisma.productMapping.create({
    data: {
      id: "legacy-history-other-shop",
      accountId: otherAccountId,
      channelSku: "remote-other",
      sellerSku: null,
      variantId: oldVariantId,
      updatedAt: new Date(),
    },
  });

  const [sync] = await syncTikTokListings(businessId, tiktokAccountId);
  assert.equal(sync.error, undefined);
  assert.equal((await oldVariant()).isArchived, true);
  const afterSyncMappings = await prisma.productMapping.findMany({
    where: { id: { in: splitMappings.map((m) => m.id) } },
    select: { id: true, channelSku: true, sellerSku: true, variantId: true },
    orderBy: { id: "asc" },
  });
  assert.deepEqual(afterSyncMappings, splitMappings);
  assert.equal(await prisma.productMapping.count({ where: { variantId: { in: active.map((v) => v.id) } } }), 16);
  for (const variant of active) {
    assert.equal(await prisma.productMapping.count({ where: { variantId: variant.id } }), 1);
  }
  assert.equal(await prisma.productMapping.count({
    where: { accountId: tiktokAccountId, channelSku: { in: remoteOnlySkus.map((s) => s.id) }, variantId: { not: null } },
  }), 0);
  assert.equal(await prisma.productMapping.count({ where: { variantId: oldVariantId, id: { not: "legacy-history-other-shop" } } }), 0);
  assert.equal((await prisma.masterSkuKey.findUniqueOrThrow({ where: { businessId_sellerSku: { businessId, sellerSku: LEGACY_KEY } } })).variantId, null);
  assert.equal((await prisma.masterSkuKey.findUniqueOrThrow({ where: { businessId_sellerSku: { businessId, sellerSku: LISTING_SELLER_SKU } } })).variantId, null);

  console.log("PASS split dengan MasterSkuKey legacy + 16 atribut menjadi 16 varian @1 mapping, stok total 16");
  console.log("PASS sync TikTok mempertahankan 16 mapping hasil split dan tidak menautkan listing baru");
} finally {
  await prisma.$disconnect();
  db.cleanup();
}
