import assert from "node:assert/strict";
import { setupTestDb } from "./lib/test-db";
const db = setupTestDb("readback");
const { prisma: p } = await import("../lib/db/prisma");
const { logStockPush } = await import("../lib/services/sync-log.util");
const { verifyStockPushes } = await import("../lib/services/stock-readback.service");
const { getDashboardKpi } = await import("../lib/services/dashboard-kpi.service");
const orig = globalThis.fetch;
const businessId = "readback",
  variantId = "shared";
let ttAvailable: number | undefined = 0;
let modelAvailable = 7;
let interrupt = false;
let calls = 0;
globalThis.fetch = async (input) => {
  const url = new URL(String(input));
  calls++;
  if (url.pathname.endsWith("/inventory/search")) {
    if (interrupt) {
      interrupt = false;
      await logStockPush("tt", "987", 3, "success", "newer");
    }
    return Response.json({
      code: 0,
      data: {
        inventory: [
          {
            product_id: "9",
            skus: [
              {
                id: "987",
                total_available_quantity: ttAvailable,
                warehouse_inventory: [{ warehouse_id: "wh" }],
              },
            ],
          },
        ],
      },
    });
  }
  if (url.pathname.endsWith("/get_model_list")) {
    return Response.json({
      response: {
        model: [{ model_id: 1, stock_info_v2: { summary_info: { total_available_stock: modelAvailable } } }],
      },
    });
  }
  if (url.pathname.endsWith("/get_item_base_info")) {
    return Response.json({
      response: {
        item_list: [
          { item_id: 200, has_model: false, stock_info_v2: { summary_info: { total_available_stock: 5 } } },
        ],
      },
    });
  }
  throw Error("unexpected API");
};
const snapshot = async (id: string) =>
  (await p.productMapping.findUniqueOrThrow({ where: { id } })).platformStock;
try {
  await p.business.create({ data: { id: businessId, name: "Fixture" } });
  await p.masterProduct.create({
    data: { businessId, name: "Test", productVariant: { create: { id: variantId, sku: "A", stock: 42 } } },
  });
  await p.platformAccount.createMany({
    data: [
      {
        businessId,
        id: "tt",
        platform: "TIKTOK_SHOP",
        label: "TikTok",
        shopCipher: "cipher",
        accessToken: "test",
      },
      {
        businessId,
        id: "sh",
        platform: "SHOPEE",
        label: "Shopee",
        externalShopId: "42",
        accessToken: "test",
      },
    ],
  });
  for (const [id, accountId, channelSku, product, sku, expected] of [
    ["tt1", "tt", "987", "9", "987", 0],
    ["sh1", "sh", "100:1", "100", "1", 8],
    ["sh2", "sh", "200:0", "200", "0", 5],
  ] as const) {
    await p.productMapping.create({
      data: {
        id,
        accountId,
        variantId,
        channelSku,
        platformProductId: product,
        platformSkuId: sku,
        platformStock: 12,
        updatedAt: new Date(),
      },
    });
    await logStockPush(accountId, channelSku, expected, "success", "test");
    assert.equal(await snapshot(id), 12);
  }
  const at = (s: number) => new Date(Date.now() + s * 1000);
  await verifyStockPushes();
  assert.equal(calls, 0);
  const first = await Promise.all([verifyStockPushes(at(20)), verifyStockPushes(at(20))]);
  assert.equal(
    first.reduce((n, r) => n + r.matched, 0),
    2,
  );
  assert.equal(calls, 3);
  assert.equal(await snapshot("tt1"), 0);
  assert.equal(await snapshot("sh1"), 7);
  assert.equal(await snapshot("sh2"), 5);
  await verifyStockPushes(at(90));
  assert.equal((await verifyStockPushes(at(280))).different, 1);
  assert.deepEqual((await getDashboardKpi(businessId)).readback, {
    matched: 2,
    different: 1,
    pending: 0,
    unreadable: 0,
  });
  ttAvailable = undefined;
  await logStockPush("tt", "987", 0, "success", "test");
  await verifyStockPushes(at(20));
  await verifyStockPushes(at(90));
  assert.equal((await verifyStockPushes(at(280))).unreadable, 1);
  assert.equal(await snapshot("tt1"), 0);
  ttAvailable = 99;
  interrupt = true;
  await logStockPush("tt", "987", 99, "success", "older");
  assert.equal((await verifyStockPushes(at(20))).stale, 1);
  assert.equal(await snapshot("tt1"), 0);
  ttAvailable = 3;
  assert.equal((await verifyStockPushes(at(20))).matched, 1);
  assert.equal(await snapshot("tt1"), 3);
  modelAvailable = 6;
  await logStockPush("sh", "100:1", 6, "success", "test");
  await p.productMapping.update({ where: { id: "sh1" }, data: { platformSkuId: "2" } });
  assert.equal((await verifyStockPushes(at(20))).stale, 1);
  assert.equal(await snapshot("sh1"), 7);
  assert.equal((await p.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stock, 42);
  assert.equal(await p.stockLedger.count(), 0);
  console.log(
    "PASS readback per listing, missing vs zero, retries, concurrency, stale mapping, warehouse unchanged",
  );
} finally {
  globalThis.fetch = orig;
  await p.$disconnect();
  db.cleanup();
}
