import assert from "node:assert/strict";
import { setupTestDb } from "./lib/test-db";

const db = setupTestDb("central_sku_color");
process.env.PII_ENC_KEY = "ab".repeat(32);

const { prisma } = await import("../lib/db/prisma");
const { buildSkuGroupingPreview, getSkuGroupingPreview, updateCentralVariantSkus, SkuGroupingConflict, skuChangeSchema } = await import("../lib/services/central-sku-color.service");
const { canonicalColor, composeCentralSku, inspectAttributeColors, suggestBaseSku } = await import("../lib/services/central-sku-color.policy");

try {
  // Policy unit assertions
  assert.equal(canonicalColor("Merah"), "merah");
  assert.equal(canonicalColor("Baby Blue"), "biru-muda");
  assert.equal(canonicalColor("Biru Muda Dewasa"), "biru-muda");
  assert.equal(canonicalColor("Merah Muda"), "pink");
  assert.equal(canonicalColor("Hijau Stabilo"), "stabilo");
  assert.equal(composeCentralSku("MAX-KS", "Merah"), "MAX-KS-merah");
  assert.equal(composeCentralSku("MAX-KS", "Biru Muda"), "MAX-KS-biru-muda");
  assert.equal(composeCentralSku("MAX-KS", "Merah", "anak"), "MAX-KS-merah-anak");
  assert.equal(suggestBaseSku(["MAX-KS-MERAH", "MAX-KS-PUTIH"]), "MAX-KS");
  assert.equal(suggestBaseSku(["MAX-KS-MERAH", "MAX-KS-PUTIH", "MAX-KS-MERAH-ANAK"]), "MAX-KS");
  assert.equal(inspectAttributeColors(["Merah", "Biru"]).conflict, true);
  assert.equal(inspectAttributeColors(["Anak Merah", "Dewasa Merah"]).segmentConflict, true);
  console.log("PASS: aturan warna, compound alias, base SKU, dan segment Anak/Dewasa");

  await prisma.business.create({ data: { id: "biz-color", name: "Uji Warna" } });
  await prisma.user.create({ data: { id: "actor-color", username: "uji", passwordHash: "fixture-only" } });
  await prisma.inventoryWarehouse.create({ data: { id: "wh-color", businessId: "biz-color", name: "Gudang Utama", isDefault: true } });
  await prisma.masterProduct.create({
    data: {
      id: "prod-color",
      name: "Kaos Kaki MAXIUS",
      imageUrl: "https://cdn.example.com/prod-cover.jpg",
      businessId: "biz-color",
      type: "single",
    },
  });
  for (const [index, label] of ["Toko A", "Toko B"].entries()) {
    await prisma.platformAccount.create({ data: { id: `acc-color-${index}`, businessId: "biz-color", platform: "SHOPEE", label, externalShopId: `900${index}` } });
  }

  await prisma.productVariant.create({ data: { id: "var-merah", sku: "MAX-KS-MERAH", stock: 40, safetyStock: 5, masterProductId: "prod-color" } });
  await prisma.productVariant.create({ data: { id: "var-putih", sku: "MAX-KS-PUTIH", stock: 25, safetyStock: 0, masterProductId: "prod-color" } });
  await prisma.productVariant.create({ data: { id: "var-anak", sku: "MAX-KS-MERAH-ANAK", stock: 12, safetyStock: 0, name: "Anak Merah", masterProductId: "prod-color" } });
  // DB trigger auto-creates VariantWarehouseStock for the default warehouse on variant creation
  // and keeps ProductVariant.stock in sync with SUM(VariantWarehouseStock.stock).
  await prisma.variantWarehouseStock.upsert({
    where: { variantId_warehouseId: { variantId: "var-merah", warehouseId: "wh-color" } },
    update: { stock: 40, safetyStock: 5 },
    create: { variantId: "var-merah", warehouseId: "wh-color", stock: 40, safetyStock: 5 },
  });
  await prisma.variantWarehouseStock.upsert({
    where: { variantId_warehouseId: { variantId: "var-putih", warehouseId: "wh-color" } },
    update: { stock: 25, safetyStock: 0 },
    create: { variantId: "var-putih", warehouseId: "wh-color", stock: 25, safetyStock: 0 },
  });
  await prisma.variantWarehouseStock.upsert({
    where: { variantId_warehouseId: { variantId: "var-anak", warehouseId: "wh-color" } },
    update: { stock: 12, safetyStock: 0 },
    create: { variantId: "var-anak", warehouseId: "wh-color", stock: 12, safetyStock: 0 },
  });
  await prisma.productMapping.createMany({ data: [
    { id: "map-a-merah", accountId: "acc-color-0", variantId: "var-merah", channelSku: "A:MERAH", sellerSku: "MAX-KS-MERAH", variantAttributes: "Merah", imageUrl: "https://cdn.example.com/merah.jpg", platformStatusRaw: "Merah", updatedAt: new Date() },
    { id: "map-b-merah", accountId: "acc-color-1", variantId: "var-merah", channelSku: "B:MERAH", sellerSku: "MAX-KS-MERAH", variantAttributes: "Merah", platformStatusRaw: "Merah", updatedAt: new Date() },
    { id: "map-a-putih", accountId: "acc-color-0", variantId: "var-putih", channelSku: "A:PUTIH", sellerSku: "MAX-KS-PUTIH", variantAttributes: "Putih", updatedAt: new Date() },
    { id: "map-b-putih", accountId: "acc-color-1", variantId: "var-putih", channelSku: "B:PUTIH", sellerSku: "MAX-KS-PUTIH", variantAttributes: "Putih", updatedAt: new Date() },
    { id: "map-a-anak", accountId: "acc-color-0", variantId: "var-anak", channelSku: "A:ANAK", sellerSku: "MAX-KS-MERAH-ANAK", variantAttributes: "Anak Merah", updatedAt: new Date() },
  ] });
  await prisma.masterSkuKey.createMany({ data: [
    { businessId: "biz-color", sellerSku: "MAX-KS-MERAH", variantId: "var-merah" },
    { businessId: "biz-color", sellerSku: "MAX-KS-PUTIH", variantId: "var-putih" },
    { businessId: "biz-color", sellerSku: "MAX-KS-MERAH-ANAK", variantId: "var-anak" },
  ] });
  await prisma.stockLedger.create({ data: { id: "ledger-color-1", variantId: "var-merah", changeQty: 40, reason: "INITIAL_STOCK", referenceId: "ledger-color-1", stockAfter: 40, note: "Fixture" } });

  const preview = await getSkuGroupingPreview(prisma, "biz-color", "prod-color");
  assert.ok(preview);
  assert.equal(preview.productImageUrl, "https://cdn.example.com/prod-cover.jpg");
  assert.equal(preview.baseSku, "MAX-KS");
  assert.equal(preview.affectedListings, 5);
  assert.equal(preview.stores.length, 2);
  assert.equal(preview.warehouseStockTotal, 77);
  const merah = preview.variants.find((v) => v.id === "var-merah")!;
  assert.equal(merah.suggestedColor, "merah");
  assert.equal(merah.imageUrl, "https://cdn.example.com/merah.jpg");
  assert.equal(merah.listings, 2);
  assert.equal(merah.stores.length, 2);
  assert.equal(merah.warehouseStock, 40);
  assert.equal(merah.attributeConflict, false);
  assert.equal(merah.mappings[0].channelSku.length > 0, true);
  assert.equal(preview.variants.find((v) => v.id === "var-anak")!.segment, "anak");
  assert.equal(preview.variants.find((v) => v.id === "var-anak")!.warehouseStock, 12);
  const fallbackCheck = buildSkuGroupingPreview({
    id: "prod-fallback",
    name: "Fallback",
    isActive: true,
    type: "single",
    productVariant: [{ id: "v-fb", sku: "FB-MERAH", name: "Merah", stock: 9, safetyStock: 0, version: 0, isArchived: false, productMapping: [], warehouseStock: [] }],
  });
  assert.equal(fallbackCheck.warehouseStockTotal, 9);
  assert.equal(buildSkuGroupingPreview({ ...(await prisma.masterProduct.findUniqueOrThrow({ where: { id: "prod-color" }, include: { productVariant: { include: { productMapping: { include: { account: true } }, warehouseStock: true } } } })) }).warehouseStockTotal, 77);
  console.log("PASS: pratinjau foto, warna, listing/toko, stok satu gudang (dengan fallback), dan identitas Anak/Dewasa");

  const baseInput = { productId: "prod-color" };
  const actor = { id: "actor-color", username: "uji" };
  const payload = skuChangeSchema.parse({
    ...baseInput,
    changes: [
      { id: "var-merah", old: "MAX-KS-MERAH", sku: "MAX-KS-merah" },
      { id: "var-putih", old: "MAX-KS-PUTIH", sku: "MAX-KS-putih" },
    ],
  });
  const result = await updateCentralVariantSkus("biz-color", actor, payload);
  assert.equal(result.updated, 2);
  assert.equal(result.affectedListings, 5);
  assert.equal(result.stores, 2);
  assert.equal(result.warehouseStockTotal, 77);
  assert.equal(result.audited, true);
  assert.equal((await prisma.productVariant.findUniqueOrThrow({ where: { id: "var-merah" } })).sku, "MAX-KS-merah");
  assert.equal((await prisma.productVariant.findUniqueOrThrow({ where: { id: "var-putih" } })).sku, "MAX-KS-putih");
  assert.equal(await prisma.productMapping.count({ where: { sellerSku: { in: ["MAX-KS-MERAH", "MAX-KS-PUTIH"] } } }), 4);
  assert.equal((await prisma.variantWarehouseStock.findUniqueOrThrow({ where: { variantId_warehouseId: { variantId: "var-merah", warehouseId: "wh-color" } } })).stock, 40);
  assert.equal(await prisma.stockLedger.count(), 1);
  assert.equal(await prisma.syncLog.count({ where: { kind: "central_sku_rename", status: "SUCCESS" } }), 1);
  console.log("PASS: rename SKU pusat (termasuk perubahan huruf besar/kecil) tanpa mengubah stok, sellerSku, mapping, atau ledger");

  await assert.rejects(updateCentralVariantSkus("biz-color", actor, { ...baseInput, acknowledgeConflicts: false, changes: [
    { id: "var-anak", old: "MAX-KS-MERAH-ANAK", sku: "MAX-KS-merah" },
  ] }), SkuGroupingConflict);
  assert.equal((await prisma.productVariant.findUniqueOrThrow({ where: { id: "var-anak" } })).sku, "MAX-KS-MERAH-ANAK");
  console.log("PASS: bentrok SKU ke varian lain diblokir");

  await prisma.productMapping.update({ where: { id: "map-b-merah" }, data: { sellerSku: "MAX-KS-MERAH", variantAttributes: "Biru" } });
  await assert.rejects(updateCentralVariantSkus("biz-color", actor, { ...baseInput, acknowledgeConflicts: false, changes: [
    { id: "var-merah", old: "MAX-KS-merah", sku: "MAX-KS-biru" },
  ] }), SkuGroupingConflict);
  const acked = await updateCentralVariantSkus("biz-color", actor, {
    ...baseInput,
    acknowledgeConflicts: true,
    changes: [{ id: "var-merah", old: "MAX-KS-merah", sku: "MAX-KS-biru" }],
  });
  assert.equal(acked.updated, 1);
  assert.equal((await prisma.productVariant.findUniqueOrThrow({ where: { id: "var-merah" } })).sku, "MAX-KS-biru");
  assert.equal((await prisma.productMapping.findUniqueOrThrow({ where: { id: "map-b-merah" } })).sellerSku, "MAX-KS-MERAH");
  console.log("PASS: konflik atribut diblokir tanpa konfirmasi manual, diizinkan setelah acknowledgeConflicts");

  // Hard block segment conflict even with acknowledgeConflicts: true
  await prisma.productMapping.update({ where: { id: "map-a-anak" }, data: { variantAttributes: "Dewasa Merah" } });
  await assert.rejects(updateCentralVariantSkus("biz-color", actor, {
    ...baseInput,
    acknowledgeConflicts: true,
    changes: [{ id: "var-anak", old: "MAX-KS-MERAH-ANAK", sku: "MAX-KS-anak-baru" }],
  }), SkuGroupingConflict);
  console.log("PASS: konflik Anak/Dewasa tetap diblokir walau acknowledgeConflicts=true");
} finally {
  await prisma.$disconnect();
  db.cleanup();
}
