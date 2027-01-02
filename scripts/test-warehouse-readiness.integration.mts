import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { setupTestDb } from "./lib/test-db";
const db = setupTestDb("warehouse_readiness");
const { prisma: p } = await import("../lib/db/prisma");
const { warehouseReadiness } = await import("../lib/services/warehouse-readiness.service");
const { warehouseWorksheet } = await import("../lib/services/warehouse-worksheet.service");
const { updateInventorySettings } = await import("../lib/services/inventory-settings.service");
const businessId = "a";
const read = (query = "") => warehouseReadiness(businessId, new URLSearchParams(query));
try {
  for (const id of ["a", "b"]) {
    await p.business.create({ data: { id, name: id } });
    await p.inventoryWarehouse.create({ data: { businessId: id, name: "Utama", isDefault: true } });
    await p.masterProduct.create({
      data: { businessId: id, id, name: id === "a" ? "Socks" : "Other tenant" },
    });
  }
  await p.productVariant.createMany({
    data: Array.from({ length: 43 }, (_, i) => ({
      masterProductId: businessId,
      id: "v" + i,
      sku: i === 0 ? "0000123" : "SKU-" + i,
      stock: i === 2 ? 88888 : 0,
      isArchived: i === 42,
    })),
  });
  await p.productVariant.create({ data: { masterProductId: "b", sku: "foreign", stock: 5 } });
  for (let i = 0; i < 8; i++) {
    const accountId = "shop" + i;
    await p.platformAccount.create({
      data: { id: accountId, businessId, platform: i < 4 ? "SHOPEE" : "TIKTOK_SHOP", label: accountId },
    });
    await p.productMapping.create({
      data: {
        accountId,
        variantId: "v0",
        channelSku: "shared",
        variantAttributes: i < 4 ? "Merah" : "Biru",
        updatedAt: new Date(),
      },
    });
  }
  await p.productMapping.create({
    data: { accountId: "shop0", variantId: "v1", channelSku: "single", updatedAt: new Date() },
  });
  await p.stockLedger.create({
    data: { id: "import", variantId: "v0", reason: "INIT", changeQty: 0, stockAfter: 0 },
  });
  await p.stockLedger.create({
    data: {
      id: "old",
      variantId: "v1",
      reason: "INIT",
      changeQty: 88888,
      stockAfter: 88888,
      createdAt: new Date("2025-01-01"),
    },
  });
  await p.stockOpname.create({
    data: {
      code: "done",
      status: "COMPLETED",
      finalizedAt: new Date(),
      items: { create: { id: "count", variantId: "v1", systemStock: 0, countedStock: 0 } },
    },
  });
  const result = await read();
  assert.equal(result.total, 42);
  assert.equal(result.rows.length, 40);
  assert.equal(result.pages, 2);
  assert.equal((await read("page=2")).rows.length, 2);
  assert.deepEqual(result.summary, {
    total: 42,
    mapped: 2,
    missing: 1,
    counted: 1,
    unmapped: 40,
    mixed: 1,
    review: 1,
    confirmed: false,
    stores: 8,
    warehouses: ["Utama"],
  });
  const missing = await read("filter=missing");
  assert.equal(missing.total, 1);
  assert.equal(missing.rows[0].id, "v0");
  assert.equal(missing.rows[0].stores, 8);
  assert.equal((await read("filter=mixed&q=merah")).total, 1);
  assert.equal((await read("filter=unmapped")).total, 40);
  assert.equal((await read("filter=review")).rows[0].id, "v2");
  assert.equal((await read("q=foreign")).total, 0);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await warehouseWorksheet(await read("format=xlsx&page=2")));
  const sheet = book.worksheets[0];
  assert.equal(sheet.rowCount, 43);
  assert.equal(sheet.getCell("A2").value, "0000123");
  assert.equal(sheet.getCell("E2").value, "Utama");
  for (const col of ["F", "G", "H"]) assert.equal(sheet.getCell(col + "2").value, null);
  assert.equal(await p.inventorySetting.count(), 0);
  assert.equal(await p.stockLedger.count(), 2);
  await assert.rejects(updateInventorySettings(businessId, { stockBaselineReady: true }), /perlu ditinjau/);
  await p.productVariant.update({ where: { id: "v2" }, data: { isArchived: true } });
  await assert.rejects(updateInventorySettings(businessId, { stockBaselineReady: true }), /1 dari 2/);
  console.log(
    "PASS warehouse evidence, zero count, eight stores, tenant scope, filtered pagination and full XLSX",
  );
} finally {
  await p.$disconnect();
  db.cleanup();
}
