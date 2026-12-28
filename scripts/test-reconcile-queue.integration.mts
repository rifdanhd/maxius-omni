import assert from "node:assert/strict";
import { setupTestDb } from "@/scripts/lib/test-db";

if (!process.env.POSTGRES_ADMIN_URL) throw new Error("Database test terisolasi diperlukan");
const db = setupTestDb("reconcile_queue");
const { prisma } = await import("@/lib/db/prisma");
const { enqueueSyncJobs } = await import("@/lib/services/sync-job.service");
const originalFetch = globalThis.fetch;
globalThis.fetch = async () => { throw new Error("External API not allowed"); };

try {
  const business = await prisma.business.create({ data: { name: "Reconcile fixture" } });
  const account = await prisma.platformAccount.create({ data: { businessId: business.id, platform: "SHOPEE", label: "Fixture" } });
  const product = await prisma.masterProduct.create({ data: { businessId: business.id, name: "Kaos kaki" } });
  const variant = await prisma.productVariant.create({ data: { masterProductId: product.id, sku: "TEST-BLUE", stock: 50 } });
  const targets = [{ accountId: account.id, channelSku: "1:2" }];
  const jobs = () => prisma.syncJob.findMany({ where: { variantId: variant.id } });
  await enqueueSyncJobs(variant.id, targets, 49);
  await enqueueSyncJobs(variant.id, targets, 45);
  assert.equal((await jobs()).length, 1);
  assert.equal((await jobs())[0].newSellable, 45);
  console.log("PASS sequential coalesce");
  await prisma.syncJob.deleteMany({ where: { variantId: variant.id } });
  await Promise.all(Array.from({ length: 10 }, () => enqueueSyncJobs(variant.id, targets, 40)));
  assert.equal((await jobs()).length, 1);
  assert.equal((await jobs())[0].newSellable, 40);
  console.log("PASS concurrent enqueue dedup");
  await prisma.syncJob.updateMany({ where: { variantId: variant.id }, data: { status: "PROCESSING" } });
  await enqueueSyncJobs(variant.id, targets, 35);
  assert.equal((await jobs()).length, 2);
  assert.equal((await jobs()).find(j => j.status === "PENDING")?.newSellable, 35);
  assert.equal((await jobs()).find(j => j.status === "PROCESSING")?.newSellable, 40);
  assert.equal((await prisma.productVariant.findUniqueOrThrow({ where: { id: variant.id } })).stock, 50);
  console.log("PASS new pending while worker processing; central stock unchanged");

  const mapping = await prisma.productMapping.create({ data: { accountId: account.id, channelSku: "1:2", sellerSku: "TEST-BLUE", updatedAt: new Date() } });
  await prisma.masterSkuKey.create({ data: { businessId: business.id, sellerSku: "TEST-BLUE", variantId: variant.id } });
  await prisma.skuMappingReview.create({ data: { businessId: business.id, mappingId: mapping.id, sellerSku: "TEST-BLUE", reason: "fixture", candidateIds: [] } });
  await prisma.productMapping.delete({ where: { id: mapping.id } });
  assert.equal(await prisma.skuMappingReview.count({ where: { businessId: business.id } }), 0);
  await prisma.productVariant.delete({ where: { id: variant.id } });
  assert.equal(await prisma.masterSkuKey.count({ where: { businessId: business.id } }), 0);
  console.log("PASS historical cascade migration on synthetic database");
} finally {
  globalThis.fetch = originalFetch;
  await prisma.$disconnect();
  db.cleanup();
}
