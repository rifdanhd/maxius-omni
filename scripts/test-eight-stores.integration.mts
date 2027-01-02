import assert from "node:assert/strict";
import { setupTestDb } from "./lib/test-db";
const db = setupTestDb("eight_stores");
const { prisma: p } = await import("../lib/db/prisma");
const businessId = "split-biz",
  productId = "split-prod",
  variantId = "shared",
  sellerSku = "MAX-KS";
try {
  await p.business.create({ data: { id: businessId, name: "Split" } });
  await p.inventoryWarehouse.create({
    data: { id: "wh", businessId, name: "Utama", isDefault: true },
  });
  await p.masterProduct.create({
    data: {
      businessId,
      id: productId,
      name: "Kaos Kaki",
      productVariant: {
        create: { id: variantId, sku: sellerSku, stock: 100, safetyStock: 0 },
      },
    },
  });
  await p.variantWarehouseStock.upsert({
    where: { variantId_warehouseId: { variantId, warehouseId: "wh" } },
    create: { variantId, warehouseId: "wh", stock: 100, safetyStock: 0 },
    update: { stock: 100, safetyStock: 0 },
  });
  await p.masterSkuKey.create({ data: { businessId, sellerSku, variantId } });
  for (let i = 0; i < 8; i++) {
    await p.platformAccount.create({
      data: {
        id: "shop" + i,
        label: "Test" + i,
        platform: i < 4 ? "SHOPEE" : "TIKTOK_SHOP",
        externalShopId: String(700 + i),
        businessId,
        stockPushEnabled: false,
      },
    });
    await p.productMapping.create({
      data: {
        id: "mm" + i,
        accountId: "shop" + i,
        variantId,
        channelSku: "ch" + i,
        sellerSku,
        updatedAt: new Date(),
      },
    });
  }
  const { deductStockForOrder } =
    await import("../lib/services/central-stock.service");
  const { drainStockOutbox } =
    await import("../lib/services/stock-outbox.service");
  const { resolveVariantId } =
    await import("../lib/services/order-sync.service");
  for (let i = 0; i < 8; i++) {
    assert.equal(
      await resolveVariantId(p, "shop" + i, "ch" + i, [sellerSku]),
      variantId,
    );
    await p.order.create({
      data: {
        id: "o" + i,
        orderNo: "o" + i,
        status: "AWAITING_SHIPMENT",
        accountId: "shop" + i,
        updatedAt: new Date(),
        items: {
          create: { id: "item" + i, channelSku: "ch" + i, variantId, qty: 1 },
        },
      },
    });
  }
  await Promise.all(
    Array.from({ length: 16 }, (_, i) => deductStockForOrder("o" + (i % 8))),
  );
  // Let the detached order handlers finish before running the worker in a second process.
  await new Promise<void>((resolve) =>
    process.once("beforeExit", () => resolve()),
  );
  await drainStockOutbox(200, businessId);
  const variant = await p.productVariant.findUniqueOrThrow({
    where: { id: variantId },
    include: { warehouseStock: true },
  });
  const ledger = await p.stockLedger.count({
    where: { variantId, reason: "ORDER" },
  });
  // Immediate async fan-out can still hold PROCESSING locks when the outbox finishes.
  const readJobs = () =>
    p.syncJob.findMany({
      where: { variantId },
      select: { status: true, accountId: true, newSellable: true },
    });
  const deadline = Date.now() + 15000;
  let targets = await readJobs();
  while (
    (targets.length !== 8 ||
      targets.some(
        (job) => job.status !== "PENDING" || job.newSellable !== 92,
      )) &&
    Date.now() < deadline
  ) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    targets = await readJobs();
  }
  assert(targets.every((job) => job.status === "PENDING"));
  assert.equal(variant.stock, 92);
  assert.equal(ledger, 8);
  assert.equal(variant.warehouseStock[0].stock, 92);
  assert.equal(targets.length, 8);
  assert.deepEqual(
    targets.map((t) => t.accountId).sort(),
    Array.from({ length: 8 }, (_, i) => "shop" + i),
  );
  assert(targets.every((t) => t.newSellable === 92));
  const { execFileSync } = await import("node:child_process");
  await p.syncJob.updateMany({
    where: { variantId, status: "PENDING" },
    data: { nextRetryAt: null },
  });
  const stdout = execFileSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "--import",
      "./scripts/lib/deny-marketplace-network.mts",
      "scripts/stock-outbox-worker.mts",
      "--once",
    ],
    { encoding: "utf8", timeout: 30000 },
  );
  const run = JSON.parse(stdout.trim().split("\n").at(-1)!);
  assert.equal(run.processed, 8);
  assert.equal(run.disabled, 8);
  assert.equal(run.failed, 0);
  assert.equal(run.succeeded, 0);
  assert.equal(
    await p.syncJob.count({
      where: { variantId, status: "PENDING", newSellable: 92 },
    }),
    8,
  );
  console.log(
    "PASS 8 shops, duplicate events, warehouse, worker held all targets",
  );
} finally {
  await p.$disconnect();
  db.cleanup();
}
