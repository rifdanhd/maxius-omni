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

const remoteSkus = [
  { id: "remote-new", seller_sku: LISTING_SELLER_SKU },
  { id: "remote-history", seller_sku: LISTING_SELLER_SKU },
  { id: "remote-other", seller_sku: LISTING_SELLER_SKU },
  { id: "remote-legacy-key", seller_sku: LEGACY_KEY },
];
globalThis.fetch = (async (input: unknown) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? String(input) : (input as { url: string }).url);
  if (url.pathname.endsWith("/products/search")) {
    return new Response(JSON.stringify({
      code: 0,
      data: {
        products: [{ id: "product-new", title: "Listing TikTok baru", status: "ACTIVE", skus: remoteSkus }],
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
    { id: "legacy-key-shopee-a", businessId, platform: "SHOPEE", label: "Toko A", externalShopId: "810001", stockPushEnabled: false },
    { id: "legacy-key-shopee-b", businessId, platform: "SHOPEE", label: "Toko B", externalShopId: "810002", stockPushEnabled: false },
    { id: tiktokAccountId, businessId, platform: "TIKTOK_SHOP", label: "TikTok Baru", externalShopId: "810003", accessToken: "test-token", shopCipher: "test-cipher", stockPushEnabled: false },
    { id: otherAccountId, businessId, platform: "SHOPEE", label: "Toko Lain", externalShopId: "810004", stockPushEnabled: false },
  ] });

  const colors = ["Merah", "Putih", "Hitam", "Biru"];
  const segments = ["Anak", "Dewasa"] as const;
  const labels = colors.flatMap((color) => segments.map((segment) => `${color}, ${segment}`));
  const mappings = Array.from({ length: 16 }, (_, i) => ({
    id: `legacy-map-${i}`,
    accountId: i % 2 === 0 ? "legacy-key-shopee-a" : "legacy-key-shopee-b",
    channelSku: `legacy-channel-${i}`,
    variantId: oldVariantId,
    sellerSku: LISTING_SELLER_SKU,
    variantAttributes: labels[i % labels.length],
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
  assert.equal(grouped.size, 8);
  const amounts = [...grouped.keys()].sort().map((sku) => ({ sku, stock: 2, safety: 0 }));

  const result = await splitSku(businessId, actorId, {
    action: "split",
    confirmed: true,
    productId,
    base,
    snapshot: snapshot(preview),
    choices,
    amounts,
  });
  assert.equal(result.updated, 8);

  const oldVariant = () => prisma.productVariant.findUniqueOrThrow({ where: { id: oldVariantId } });
  assert.equal((await oldVariant()).isArchived, true);
  assert.equal((await oldVariant()).stock, 0);

  const active = await prisma.productVariant.findMany({ where: { masterProductId: productId, isArchived: false } });
  assert.equal(active.length, 8);
  assert.equal(active.reduce((sum, row) => sum + row.stock, 0), 16);
  assert.equal(await prisma.productMapping.count({ where: { variantId: { in: active.map((v) => v.id) }, sellerSku: LISTING_SELLER_SKU } }), 16);
  assert.equal(await prisma.productMapping.count({ where: { variantId: oldVariantId } }), 0);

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
  assert.equal(await prisma.productMapping.count({
    where: { accountId: tiktokAccountId, channelSku: { in: remoteSkus.map((s) => s.id) }, variantId: { not: null } },
  }), 0);
  assert.equal(await prisma.productMapping.count({
    where: { accountId: tiktokAccountId, variantId: { in: [oldVariantId, ...active.map((v) => v.id)] } },
  }), 0);
  assert.equal((await prisma.masterSkuKey.findUniqueOrThrow({ where: { businessId_sellerSku: { businessId, sellerSku: LEGACY_KEY } } })).variantId, null);
  assert.equal((await prisma.masterSkuKey.findUniqueOrThrow({ where: { businessId_sellerSku: { businessId, sellerSku: LISTING_SELLER_SKU } } })).variantId, null);

  console.log("PASS split dengan MasterSkuKey legacy + 16 mapping seller SKU baru");
  console.log("PASS sync TikTok/auto-link tidak menautkan ke varian lama atau satu varian hasil split");
} finally {
  await prisma.$disconnect();
  db.cleanup();
}
