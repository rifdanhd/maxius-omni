/**
 * [TEST] Split SKU tidak boleh dihidupkan ulang / ditautkan ulang oleh
 * sync TikTok maupun impor Shopee yang membawa seller SKU lama.
 *
 * Jalankan: npx tsx scripts/test-split-no-resurrect.integration.mts
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { setupTestDb } from "@/scripts/lib/test-db";

const adminUrl = new URL(process.env.POSTGRES_ADMIN_URL ?? process.env.POSTGRES_URL ?? "postgresql://udan@localhost:5432/postgres");
assert.ok(["localhost", "127.0.0.1", "::1"].includes(adminUrl.hostname), "Test hanya boleh memakai PostgreSQL lokal");
process.env.POSTGRES_URL = adminUrl.toString();
process.env.PII_ENC_KEY = "ab".repeat(32);
process.env.TIKTOK_APP_KEY = "split-no-resurrect-key";
process.env.TIKTOK_APP_SECRET = "split-no-resurrect-secret";
process.env.SHOPEE_PARTNER_ID = "999888";
process.env.SHOPEE_PARTNER_KEY = "local-split-partner-key";

const db = setupTestDb("split_no_resurrect");
const { prisma } = await import("@/lib/db/prisma");
const { splitSku, snapshot } = await import("@/lib/services/sku-split.service");
const { getSkuGroupingPreview } = await import("@/lib/services/central-sku-color.service");
const { findMasterSku } = await import("@/lib/services/master-sku.service");
const { suggestListing } = await import("@/lib/services/central-sku-color.policy");
const { syncTikTokListings } = await import("@/lib/services/marketplace-tiktok.service");
const { importShopeeListings } = await import("@/lib/services/marketplace-shopee-import.service");

const SELLER_SKU = "MAXS-KK-AS";
const OLD_CHANNEL = "ch-old";
const OLD_SKU = "MAXS-KK-AS";

type TikTokSku = { id: string; seller_sku: string; stock?: number };
const tiktokFixture = {
  skus: [
    { id: "remote-new", seller_sku: SELLER_SKU },
    { id: "remote-history", seller_sku: SELLER_SKU },
    { id: "remote-other", seller_sku: SELLER_SKU },
    { id: "remote-active", seller_sku: SELLER_SKU },
  ] as TikTokSku[],
};
const shopeeFixture = {
  item: {
    item_id: 5001,
    item_name: "Kaos Kaki Baru",
    item_status: "NORMAL",
    item_sku: "",
  },
  models: {
    model: [
      { model_id: 1, model_sku: SELLER_SKU, model_status: "NORMAL", stock_info: [{ stock: 3 }], model_name: "Merah, Anak" },
    ],
  },
};

globalThis.fetch = (async (input: unknown) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? String(input) : (input as { url: string }).url);
  if (url.pathname.endsWith("/products/search")) {
    const raw = JSON.stringify({
      code: 0,
      data: {
        products: [{ id: "product-1", title: "Listing baru", status: "ACTIVE", skus: tiktokFixture.skus }],
        next_page_token: null,
      },
    });
    return new Response(raw, { status: 200, headers: { "content-type": "application/json" } });
  }
  if (url.hostname.includes("shopeemobile.com")) {
    if (url.pathname.endsWith("get_item_list")) {
      const requested = (url.searchParams.get("item_status") ?? "NORMAL").split(",").map((s) => s.trim().toUpperCase());
      const list = requested.includes("NORMAL") ? [{ item_id: shopeeFixture.item.item_id, item_status: "NORMAL" }] : [];
      return new Response(JSON.stringify({ response: { item: list, total_count: list.length, has_next_page: false, next_offset: list.length } }), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (url.pathname.endsWith("get_item_base_info")) {
      return new Response(JSON.stringify({ response: { item_list: [shopeeFixture.item] } }), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (url.pathname.endsWith("get_model_list")) {
      return new Response(JSON.stringify({ response: shopeeFixture.models }), { status: 200, headers: { "content-type": "application/json" } });
    }
  }
  return new Response(JSON.stringify({ error: "unexpected", message: url.href }), { status: 500, headers: { "content-type": "application/json" } });
}) as typeof fetch;

let passed = 0;
async function ok(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

try {
  const businessId = "split-resurrect-biz";
  const productId = "split-resurrect-prod";
  const oldVariantId = "split-resurrect-old";
  const warehouseId = "split-resurrect-wh";
  const actorId = "split-resurrect-actor";

  await prisma.business.create({ data: { id: businessId, name: "Split Resurrect" } });
  await prisma.user.create({ data: { id: actorId, username: "split-resurrect", passwordHash: "fixture" } });
  await prisma.inventoryWarehouse.create({ data: { id: warehouseId, businessId, name: "Utama", isDefault: true } });
  await prisma.inventorySetting.create({ data: { id: businessId, businessId, stockBaselineReady: false } });
  await prisma.masterProduct.create({
    data: {
      id: productId,
      businessId,
      name: "Kaos Kaki",
      productVariant: { create: { id: oldVariantId, sku: OLD_SKU, stock: 15, safetyStock: 0 } },
    },
  });
  await prisma.variantWarehouseStock.upsert({ where: { variantId_warehouseId: { variantId: oldVariantId, warehouseId } }, create: { variantId: oldVariantId, warehouseId, stock: 15, safetyStock: 0 }, update: { stock: 15, safetyStock: 0 } });
  await prisma.masterSkuKey.create({ data: { businessId, sellerSku: SELLER_SKU, variantId: oldVariantId } });

  const tiktokAccount = await prisma.platformAccount.create({
    data: { id: "split-tiktok", businessId, platform: "TIKTOK_SHOP", label: "TikTok Split", accessToken: "test-token", shopCipher: "test-cipher", stockPushEnabled: false },
  });
  const otherAccount = await prisma.platformAccount.create({
    data: { id: "split-other-shop", businessId, platform: "SHOPEE", label: "Toko Lain", externalShopId: "700001", stockPushEnabled: false },
  });
  const shopeeAccount = await prisma.platformAccount.create({
    data: { id: "split-shopee-import", businessId, platform: "SHOPEE", label: "Shopee Import", externalShopId: "700002", accessToken: "shopee-token", stockPushEnabled: false },
  });

  await prisma.productMapping.create({
    data: {
      id: "split-map-old",
      accountId: tiktokAccount.id,
      channelSku: OLD_CHANNEL,
      sellerSku: SELLER_SKU,
      variantId: oldVariantId,
      platformSkuId: OLD_CHANNEL,
      platformProductId: "old-product",
      platformStatus: "ACTIVE",
      variantAttributes: "Merah, Anak",
      updatedAt: new Date(),
    },
  });
  await prisma.productMapping.create({
    data: {
      id: "split-map-old-2",
      accountId: otherAccount.id,
      channelSku: "ch-old-2",
      sellerSku: SELLER_SKU,
      variantId: oldVariantId,
      variantAttributes: "Biru, Dewasa",
      updatedAt: new Date(),
    },
  });

  const preview = (await getSkuGroupingPreview(prisma, businessId, productId))!;
  const choices = preview.variants[0].mappings.map((m) => {
    const choice = suggestListing(m);
    assert.notEqual(choice.segment, "unknown");
    return { ...choice, segment: choice.segment as "anak" | "dewasa" };
  });
  const amounts = [
    { sku: `${SELLER_SKU}-merah-anak`, stock: 10, safety: 0 },
    { sku: `${SELLER_SKU}-biru`, stock: 5, safety: 0 },
  ];
  const result = await splitSku(businessId, actorId, {
    action: "split",
    confirmed: true,
    productId,
    base: SELLER_SKU,
    snapshot: snapshot(preview),
    choices,
    amounts,
  });
  assert.equal(result.updated, 2);

  const oldVariant = () => prisma.productVariant.findUniqueOrThrow({ where: { id: oldVariantId } });
  assert.equal((await oldVariant()).isArchived, true);
  assert.equal((await prisma.masterSkuKey.findUniqueOrThrow({ where: { businessId_sellerSku: { businessId, sellerSku: SELLER_SKU } } })).variantId, null);
  const activeVariants = await prisma.productVariant.findMany({ where: { masterProductId: productId, isArchived: false } });
  assert.equal(activeVariants.length, 2);
  assert.ok(!activeVariants.some((v) => v.id === oldVariantId));

  await ok("findMasterSku dengan kunci seller SKU null tidak menghidupkan varian arsip", async () => {
    const resolution = await prisma.$transaction((tx) => findMasterSku(tx, businessId, SELLER_SKU));
    assert.equal(resolution.variantId, null);
    assert.equal(resolution.ambiguous, true);
    assert.equal((await oldVariant()).isArchived, true);
  });

  const historyOrderId = crypto.randomUUID();
  await prisma.order.create({
    data: {
      id: historyOrderId,
      orderNo: "SPLIT-HISTORY",
      accountId: tiktokAccount.id,
      status: "COMPLETED",
      updatedAt: new Date(),
      items: { create: { id: crypto.randomUUID(), channelSku: "remote-history", variantId: oldVariantId, qty: 1 } },
    },
  });
  await prisma.order.create({
    data: {
      id: crypto.randomUUID(),
      orderNo: "SPLIT-ACTIVE",
      accountId: tiktokAccount.id,
      status: "COMPLETED",
      updatedAt: new Date(),
      items: { create: { id: crypto.randomUUID(), channelSku: "remote-active", variantId: activeVariants[0].id, qty: 1 } },
    },
  });
  await prisma.productMapping.create({
    data: {
      id: "split-history-other-shop",
      accountId: otherAccount.id,
      channelSku: "remote-other",
      sellerSku: null,
      variantId: oldVariantId,
      updatedAt: new Date(),
    },
  });

  await ok("sync TikTok tidak menautkan listing seller SKU lama ke varian arsip", async () => {
    const [sync] = await syncTikTokListings(businessId, tiktokAccount.id);
    assert.equal(sync.error, undefined);
    assert.equal((await oldVariant()).isArchived, true);
    const oldLink = await prisma.productMapping.findFirst({ where: { accountId: tiktokAccount.id, variantId: oldVariantId, channelSku: { in: ["remote-new", "remote-history", "remote-other", "remote-active"] } } });
    assert.equal(oldLink, null);
    assert.equal(await prisma.productMapping.count({ where: { accountId: tiktokAccount.id, channelSku: { in: ["remote-new", "remote-history", "remote-other"] }, variantId: { not: null } } }), 0);
    const activeLink = await prisma.productMapping.findUnique({ where: { accountId_channelSku: { accountId: tiktokAccount.id, channelSku: "remote-active" } } });
    assert.equal(activeLink?.variantId, activeVariants[0].id);
    assert.equal((await oldVariant()).isArchived, true);
  });

  await ok("impor Shopee dengan seller SKU lama tidak mengaktifkan/menautkan varian arsip", async () => {
    const [res] = await importShopeeListings({ businessId, accountIds: [shopeeAccount.id] });
    assert.equal(res.error, undefined);
    assert.equal(res.importedVariants, 0);
    assert.equal(res.orphan, 1);
    const imported = await prisma.productMapping.findFirst({ where: { accountId: shopeeAccount.id, sellerSku: SELLER_SKU } });
    assert.ok(imported);
    assert.equal(imported.variantId, null);
    assert.equal(await prisma.productMapping.count({ where: { accountId: shopeeAccount.id, variantId: oldVariantId } }), 0);
    assert.equal((await oldVariant()).isArchived, true);
    assert.equal((await prisma.masterSkuKey.findUniqueOrThrow({ where: { businessId_sellerSku: { businessId, sellerSku: SELLER_SKU } } })).variantId, null);
    assert.equal(await prisma.productVariant.count({ where: { masterProductId: productId } }), 3);
    assert.equal(await prisma.productVariant.count({ where: { masterProductId: productId, isArchived: false } }), 2);
    assert.equal(await prisma.skuMappingReview.count({ where: { businessId, status: "PENDING" } }), 1);
  });

  console.log(`PASS ${passed} cek split-no-resurrect`);
} finally {
  await prisma.$disconnect();
  db.cleanup();
}
