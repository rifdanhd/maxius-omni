/**
 * [TEST] Alur stok pesanan setelah split SKU dan pesanan pra-split yang
 * batal/retur setelah split.
 *
 * Jalankan: npx tsx scripts/test-sku-split-orders.integration.mts
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { setupTestDb } from "@/scripts/lib/test-db";

const adminUrl = new URL(process.env.POSTGRES_ADMIN_URL ?? process.env.POSTGRES_URL ?? "postgresql://udan@localhost:5432/postgres");
assert.ok(["localhost", "127.0.0.1", "::1"].includes(adminUrl.hostname), "Test hanya boleh memakai PostgreSQL lokal");
process.env.POSTGRES_URL = adminUrl.toString();
process.env.PII_ENC_KEY = "ab".repeat(32);
process.env.TIKTOK_APP_KEY = "split-orders";
process.env.TIKTOK_APP_SECRET = "split-orders-secret";

const db = setupTestDb("split_orders");
const { prisma } = await import("@/lib/db/prisma");
const { splitSku, snapshot } = await import("@/lib/services/sku-split.service");
const { getSkuGroupingPreview } = await import("@/lib/services/central-sku-color.service");
const { suggestListing, listingSku } = await import("@/lib/services/central-sku-color.policy");
const { ingestTikTokOrdersPage } = await import("@/lib/services/order-sync.service");
const { deductStockForOrder, restoreStockForCanceledOrder, STOCK_REASONS } = await import("@/lib/services/central-stock.service");
const { upsertTikTokReturn } = await import("@/lib/services/return-ingest.service");
const { restockReturnItem } = await import("@/lib/services/return-restock.service");

const VAR_SKU = "MAXS-KK-AS";
const LEGACY_KEY = "MAXS-KK-AS";
const LISTING_SELLER_SKU = "MAX-KK-AS";
const colors = ["Biru", "Hijau", "Hitam", "Kuning", "Merah", "Oren", "Putih", "Turkis"];
const segments = ["Dewasa", "Anak"] as const;
const labels = colors.flatMap((color) => segments.map((segment) => `${color}, ${segment}`));
const channelSkus = Array.from({ length: 16 }, (_, i) => `order-channel-${i}`);

function emptyResult() {
  return { fetched: 0, created: 0, skipped: 0, errors: [] as string[], reconciled: 0, reconcileScan: 0, trackingEvents: 0 };
}

async function ingestOrder(accountId: string, externalOrderId: string, channelSku: string, status = "AWAITING_SHIPMENT") {
  const result = emptyResult();
  await ingestTikTokOrdersPage(prisma, accountId, [{
    id: externalOrderId,
    status,
    create_time: Math.floor(Date.now() / 1000),
    line_items: [{
      id: `${externalOrderId}-line`,
      sku_id: channelSku,
      seller_sku: LISTING_SELLER_SKU,
      product_name: "Kaos Kaki",
      sku_name: "Varian",
      sale_price: 10000,
    }],
  }], result);
  assert.deepEqual(result.errors, [], `ingest ${externalOrderId} tanpa error`);
  return result;
}

async function seedSplit(prefix: string, initialStock: number) {
  const businessId = `${prefix}-biz`;
  const productId = `${prefix}-prod`;
  const variantId = `${prefix}-old-variant`;
  const warehouseId = `${prefix}-wh`;
  const userId = `${prefix}-user`;
  const accountId = `${prefix}-tiktok`;
  const mappingIds = labels.map((_, i) => `${prefix}-map-${i}`);
  const channelToMapping = new Map(channelSkus.map((sku, i) => [sku, mappingIds[i]]));

  await prisma.business.create({ data: { id: businessId, name: `${prefix} Brand` } });
  await prisma.user.create({ data: { id: userId, username: `${prefix}-tester`, passwordHash: "fixture" } });
  await prisma.inventoryWarehouse.create({ data: { id: warehouseId, businessId, name: "Utama", isDefault: true } });
  await prisma.inventorySetting.create({
    data: { id: businessId, businessId, stockBaselineReady: false, stockPushEnabled: false },
  });
  await prisma.masterProduct.create({
    data: {
      id: productId,
      businessId,
      name: "Kaos Kaki",
      productVariant: { create: { id: variantId, sku: VAR_SKU, stock: initialStock, safetyStock: 0 } },
    },
  });
  await prisma.variantWarehouseStock.upsert({
    where: { variantId_warehouseId: { variantId, warehouseId } },
    create: { variantId, warehouseId, stock: initialStock, safetyStock: 0 },
    update: { stock: initialStock, safetyStock: 0 },
  });
  await prisma.masterSkuKey.create({ data: { businessId, sellerSku: LEGACY_KEY, variantId } });
  await prisma.platformAccount.create({
    data: {
      id: accountId,
      businessId,
      platform: "TIKTOK_SHOP",
      label: "TikTok",
      externalShopId: `${prefix}-shop`,
      accessToken: "test-token",
      shopCipher: "test-cipher",
      stockPushEnabled: false,
    },
  });
  await prisma.productMapping.createMany({
    data: labels.map((label, i) => ({
      id: mappingIds[i],
      accountId,
      channelSku: channelSkus[i],
      variantId,
      sellerSku: LISTING_SELLER_SKU,
      variantAttributes: label,
      updatedAt: new Date(),
    })),
  });

  async function buildInput() {
    const preview = (await getSkuGroupingPreview(prisma, businessId, productId))!;
    assert.equal(preview.variants.length, 1);
    const choices = preview.variants[0].mappings.map((m) => {
      const choice = suggestListing(m);
      assert.notEqual(choice.segment, "unknown");
      return { ...choice, segment: choice.segment as "anak" | "dewasa" };
    });
    const grouped = new Map<string, number>();
    for (const choice of choices) {
      const sku = listingSku(VAR_SKU, choice);
      assert.ok(sku);
      grouped.set(sku, (grouped.get(sku) ?? 0) + 1);
    }
    assert.equal(grouped.size, 16);
    return {
      action: "split" as const,
      confirmed: true as const,
      productId,
      base: VAR_SKU,
      snapshot: snapshot(preview),
      choices,
      amounts: [...grouped.keys()].sort().map((sku) => ({ sku, stock: 1, safety: 0 })),
    };
  }

  async function doSplit() {
    const result = await splitSku(businessId, userId, await buildInput());
    assert.equal(result.updated, 16);
    const mappings = await prisma.productMapping.findMany({
      where: { id: { in: mappingIds } },
      select: { id: true, channelSku: true, variantId: true },
    });
    assert.equal(mappings.length, 16);
    const variantByChannel = new Map(mappings.map((m) => [m.channelSku, m.variantId!]));
    assert.equal(new Set(variantByChannel.values()).size, 16);
    for (const variant of variantByChannel.values()) assert.notEqual(variant, variantId);
    return { accountId, businessId, productId, variantId, userId, warehouseId, variantByChannel };
  }

  return { businessId, productId, variantId, warehouseId, userId, accountId, mappingIds, channelToMapping, buildInput, doSplit };
}

async function stockOf(variantId: string) {
  return (await prisma.productVariant.findUniqueOrThrow({ where: { id: variantId }, select: { stock: true } })).stock;
}

try {
  // 1) Setelah split: tiap listing memotong variannya sendiri; batal & retur
  //    mengembalikan stok ke varian yang sama.
  {
    const seed = await seedSplit("after", 16);
    const split = await seed.doSplit();
    const ordered = channelSkus.map((channelSku) => ({ channelSku, variantId: split.variantByChannel.get(channelSku)! }));
    assert.equal(ordered.length, 16);

    for (let i = 0; i < ordered.length; i += 1) {
      await ingestOrder(split.accountId, `AFTER-${i}`, ordered[i].channelSku);
      for (let j = 0; j < ordered.length; j += 1) {
        assert.equal(await stockOf(ordered[j].variantId), j <= i ? 0 : 1,
          `order listing ${i} hanya memotong varian listing ${i}`);
      }
    }
    assert.equal(await stockOf(split.variantId), 0);
    assert.equal(await prisma.productVariant.aggregate({
      where: { masterProductId: split.productId, isArchived: false }, _sum: { stock: true },
    }).then((row) => row._sum.stock), 0);

    for (let i = 0; i < ordered.length; i += 1) {
      const item = ordered[i];
      if (i % 2 === 0) {
        await ingestOrder(split.accountId, `AFTER-${i}`, item.channelSku, "CANCELLED");
        assert.equal(await stockOf(item.variantId), 1, `batal order listing ${i} kembali ke varian listing ${i}`);
        assert.equal(await prisma.stockLedger.count({
          where: { reason: STOCK_REASONS.ORDER_CANCELLED, referenceId: { in: await prisma.order.findMany({ where: { orderNo: `AFTER-${i}` }, select: { id: true } }).then((rows) => rows.map((r) => r.id)) }, variantId: item.variantId },
        }), 1);
      } else {
        const order = await prisma.order.findFirstOrThrow({ where: { orderNo: `AFTER-${i}` }, select: { id: true } });
        const returnId = await upsertTikTokReturn(split.accountId, {
          return_id: `AFTER-RET-${i}`,
          order_id: `AFTER-${i}`,
          return_status: "REFUND_OR_RETURN_REQUEST_COMPLETE",
          return_type: "RETURN_AND_REFUND",
          return_line_items: [{ sku_id: item.channelSku, seller_sku: LISTING_SELLER_SKU, return_qty: 1 }],
        });
        assert.ok(returnId);
        const returnItem = await prisma.returnItem.findFirstOrThrow({ where: { returnId, channelSku: item.channelSku } });
        assert.equal(returnItem.variantId, item.variantId);
        const restocked = await restockReturnItem(returnItem.id, { id: split.userId, username: "after-tester" });
        assert.equal(restocked.ok, true, `retur order listing ${i} berhasil: ${restocked.reason ?? ""}`);
        assert.equal(await stockOf(item.variantId), 1, `retur order listing ${i} kembali ke varian listing ${i}`);
        assert.equal(await prisma.stockLedger.count({
          where: { reason: STOCK_REASONS.RETURN_RESTOCK, referenceId: returnItem.id, variantId: item.variantId },
        }), 1);
        assert.equal((await prisma.returnItem.findUniqueOrThrow({ where: { id: returnItem.id } })).restockedAt !== null, true);
        assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: order.id }, select: { status: true } })).status, "AWAITING_SHIPMENT");
      }
    }
    for (const item of ordered) assert.equal(await stockOf(item.variantId), 1);
    assert.equal(await stockOf(split.variantId), 0);
    console.log("PASS 1: setelah split, tiap listing memotong variannya; batal/retur kembali ke varian yang sama");
  }

  // 2) Pesanan dibuat SEBELUM split lalu batal/retur SESUDAH split.
  {
    const seed = await seedSplit("before", 18);
    await ingestOrder(seed.accountId, "BEFORE-CANCEL", channelSkus[0]);
    await ingestOrder(seed.accountId, "BEFORE-RETURN", channelSkus[1]);
    assert.equal(await stockOf(seed.variantId), 16);

    const cancelOrder = await prisma.order.findFirstOrThrow({ where: { orderNo: "BEFORE-CANCEL" }, select: { id: true } });
    const returnOrder = await prisma.order.findFirstOrThrow({ where: { orderNo: "BEFORE-RETURN" }, select: { id: true } });
    assert.equal(await prisma.stockLedger.count({
      where: { reason: STOCK_REASONS.ORDER, referenceId: { in: [cancelOrder.id, returnOrder.id] }, variantId: seed.variantId },
    }), 2);

    await assert.rejects(
      async () => splitSku(seed.businessId, seed.userId, await seed.buildInput()),
      /Periksa bundel, pesanan, retur atau opname/,
      "split ditolak selama pesanan pra-split masih aktif",
    );

    await prisma.order.updateMany({
      where: { id: { in: [cancelOrder.id, returnOrder.id] } },
      data: { status: "COMPLETED" },
    });
    const split = await seed.doSplit();
    assert.equal(await stockOf(split.variantId), 0);
    const cancelTarget = split.variantByChannel.get(channelSkus[0])!;
    const returnTarget = split.variantByChannel.get(channelSkus[1])!;
    assert.equal(await stockOf(cancelTarget), 1);
    assert.equal(await stockOf(returnTarget), 1);

    // Batal sesudah split.
    await ingestOrder(seed.accountId, "BEFORE-CANCEL", channelSkus[0], "CANCELLED");
    assert.equal(await stockOf(cancelTarget), 2, "batal pesanan pra-split masuk ke varian listing hasil split");
    assert.equal(await stockOf(split.variantId), 0, "varian sumber arsip tidak menerima restore");
    const cancelLedger = await prisma.stockLedger.findFirstOrThrow({
      where: { reason: STOCK_REASONS.ORDER_CANCELLED, referenceId: cancelOrder.id },
    });
    assert.equal(cancelLedger.variantId, cancelTarget);
    assert.equal(cancelLedger.changeQty, 1);

    // Retur sesudah split.
    const returnId = await upsertTikTokReturn(seed.accountId, {
      return_id: "BEFORE-RET-1",
      order_id: "BEFORE-RETURN",
      return_status: "REFUND_OR_RETURN_REQUEST_COMPLETE",
      return_type: "RETURN_AND_REFUND",
      return_line_items: [{ sku_id: channelSkus[1], seller_sku: LISTING_SELLER_SKU, return_qty: 1 }],
    });
    assert.ok(returnId);
    const returnItem = await prisma.returnItem.findFirstOrThrow({ where: { returnId, channelSku: channelSkus[1] } });
    assert.equal(returnItem.variantId, returnTarget);
    const restocked = await restockReturnItem(returnItem.id, { id: seed.userId, username: "before-tester" });
    assert.equal(restocked.ok, true, `retur pra-split harus berhasil: ${restocked.reason ?? ""}`);
    assert.equal(await stockOf(returnTarget), 2, "retur pesanan pra-split masuk ke varian listing hasil split");
    assert.equal(await stockOf(split.variantId), 0, "varian sumber arsip tidak menerima retur");
    const returnLedger = await prisma.stockLedger.findFirstOrThrow({
      where: { reason: STOCK_REASONS.RETURN_RESTOCK, referenceId: returnItem.id },
    });
    assert.equal(returnLedger.variantId, returnTarget);
    assert.equal(returnLedger.changeQty, 1);
    for (const [channelSku, variantId] of split.variantByChannel) {
      if (channelSku === channelSkus[0] || channelSku === channelSkus[1]) continue;
      assert.equal(await stockOf(variantId), 1, `varian lain ${channelSku} tidak berubah`);
    }
    console.log("PASS 2: pesanan pra-split batal/retur sesudah split masuk ke varian listing hasil split, bukan varian arsip");
  }
} finally {
  await prisma.$disconnect();
  db.cleanup();
}
