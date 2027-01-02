import assert from "node:assert/strict";
import { setupTestDb } from "./lib/test-db";
const db = setupTestDb("inventory_recovery");
const { prisma: p } = await import("../lib/db/prisma");
const { recordSale } = await import("../lib/services/sales.service");
const { upsertShopeeReturn } = await import("../lib/services/return-ingest.service");
const { restockReturnItem } = await import("../lib/services/return-restock.service");
const { resolveVariantId } = await import("../lib/services/order-sync.service");
const { deductStockForOrder, restoreStockForCanceledOrder } =
  await import("../lib/services/central-stock.service");
const { applyShopeeStockEffectsForStatus } = await import("../lib/services/shopee-order-status.service");
const { updateInventorySettings } = await import("../lib/services/inventory-settings.service");
const { processDueSyncJobs } = await import("../lib/services/sync-job.service");
const businessId = "recovery",
  accountId = "shop",
  variantId = "red",
  channelSku = "123:456";
const user = { id: "operator", username: "tester" };
async function balance(expected: number) {
  const v = await p.productVariant.findUniqueOrThrow({
    where: { id: variantId },
    include: { warehouseStock: true },
  });
  assert.equal(v.stock, expected);
  assert.equal(v.warehouseStock[0].stock, expected);
}
try {
  await p.business.create({ data: { id: businessId, name: "Fixture" } });
  await p.user.create({ data: { ...user, passwordHash: "fixture" } });
  await p.platformAccount.create({
    data: { id: accountId, businessId, label: "Store", platform: "SHOPEE", stockPushEnabled: false },
  });
  await p.masterProduct.create({
    data: {
      businessId,
      name: "Socks",
      productVariant: {
        create: [
          { id: variantId, sku: "RED", stock: 20 },
          { id: "blue", sku: "BLUE", stock: 0 },
        ],
      },
    },
  });
  for (const [sku, id] of [
    [channelSku, variantId],
    ["123:789", "blue"],
  ]) {
    await p.productMapping.create({
      data: { accountId, channelSku: sku, variantId: id, sellerSku: "SHARED", updatedAt: new Date() },
    });
    await p.stockLedger.create({
      data: {
        id: "init-" + id,
        variantId: id,
        reason: "INIT",
        changeQty: 0,
        stockAfter: id === "blue" ? 0 : 20,
      },
    });
  }
  assert.equal(await resolveVariantId(p, accountId, channelSku, ["SHARED"]), variantId);
  assert.equal(await resolveVariantId(p, accountId, "123:000", ["SHARED"]), null);
  await assert.rejects(
    updateInventorySettings(businessId, { stockBaselineReady: true }),
    /Baseline belum lengkap/,
  );
  await p.stockOpname.create({
    data: {
      code: "COUNT",
      status: "COMPLETED",
      finalizedAt: new Date(),
      items: {
        create: [
          { id: "a", variantId, systemStock: 20, countedStock: 20 },
          { id: "b", variantId: "blue", systemStock: 0, countedStock: 0 },
        ],
      },
    },
  });
  assert.equal(
    (await updateInventorySettings(businessId, { stockBaselineReady: true })).stockBaselineReady,
    true,
  );
  const sale = { accountId, channelSku, qty: 1, requestId: "manual" };
  await p.$executeRaw`ALTER TABLE "SalesLog" ADD CONSTRAINT fail_fixture CHECK (qty < 0)`;
  await assert.rejects(recordSale(sale));
  await balance(20);
  assert.equal(await p.stockLedger.count({ where: { reason: "SALE" } }), 0);
  await p.$executeRaw`ALTER TABLE "SalesLog" DROP CONSTRAINT fail_fixture`;
  const sales = await Promise.all([recordSale(sale), recordSale(sale)]);
  assert.equal(sales[0].entry.id, sales[1].entry.id);
  await assert.rejects(recordSale({ ...sale, qty: 2 }), /berbeda/);
  await balance(19);
  const orderId = "order";
  await p.order.create({
    data: {
      id: orderId,
      accountId,
      orderNo: "O1",
      status: "AWAITING_SHIPMENT",
      updatedAt: new Date(),
      items: {
        create: [
          { id: "first", channelSku, variantId, qty: 2 },
          { id: "late", channelSku: "second", qty: 1 },
        ],
      },
    },
  });
  await deductStockForOrder(orderId);
  await balance(17);
  await p.orderItem.update({ where: { id: "late" }, data: { variantId } });
  await Promise.all([deductStockForOrder(orderId), deductStockForOrder(orderId)]);
  await balance(16);
  await p.order.update({ where: { id: orderId }, data: { status: "REFUNDED" } });
  await applyShopeeStockEffectsForStatus(orderId, "REFUNDED");
  await balance(16);
  const input = {
    return_sn: "R1",
    return_solution: 2,
    item: [{ item_id: 123, model_id: 456, variation_sku: "SHARED", amount: 2 }],
  };
  const id = await upsertShopeeReturn(accountId, input);
  assert.ok(id);
  assert.equal(await upsertShopeeReturn(accountId, input), id);
  await p.returnRequest.update({ where: { id }, data: { orderId } });
  const item = await p.returnItem.findFirstOrThrow({ where: { returnId: id } });
  assert.equal(item.variantId, variantId);
  const confirmations = await Promise.all([
    restockReturnItem(item.id, user),
    restockReturnItem(item.id, user),
  ]);
  assert.equal(confirmations.filter((r) => r.already).length, 1);
  await balance(18);
  const excess = await p.returnItem.create({
    data: { returnId: id, variantId, channelSku: "other", qty: 2 },
  });
  assert.equal((await restockReturnItem(excess.id, user)).ok, false);
  await p.order.update({ where: { id: orderId }, data: { status: "CANCELLED" } });
  await restoreStockForCanceledOrder(orderId, "ORDER_CANCELLED");
  await restoreStockForCanceledOrder(orderId, "ORDER_CANCELLED");
  await balance(19);
  const start = Date.now();
  await p.syncJob.createMany({
    data: Array.from({ length: 51 }, (_, i) => ({
      variantId,
      accountId,
      channelSku: "q" + i,
      createdAt: new Date(start + i),
      newSellable: 19,
    })),
  });
  const called = new Set<string>();
  for (let n = 0; n < 2; n++)
    await processDueSyncJobs({
      businessId,
      now: new Date(start + 1000 + n * 31000),
      pusher: async (j) => {
        called.add(j.channelSku);
        return { success: true, outcome: "disabled" };
      },
    });
  assert.equal(called.size, 51);
  console.log("PASS inventory recovery");
} finally {
  await p.$disconnect();
  db.cleanup();
}
