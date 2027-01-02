/**
 * [TEST] Arsip status Shopee resmi + deteksi listing hilang yang aman.
 *
 * Jalankan: npx tsx scripts/test-shopee-archive-sync.integration.mts
 */
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { setupTestDb } from "@/scripts/lib/test-db";

const adminUrl = new URL(process.env.POSTGRES_ADMIN_URL ?? process.env.POSTGRES_URL ?? "postgresql://udan@localhost:5432/postgres");
assert.ok(["localhost", "127.0.0.1", "::1"].includes(adminUrl.hostname), "Test hanya boleh memakai PostgreSQL lokal");
process.env.POSTGRES_URL = adminUrl.toString();
process.env.JWT_SECRET = "shopee-archive-sync-local-integration-secret";
process.env.PII_ENC_KEY = "ab".repeat(32);
process.env.APP_ORIGIN = "http://localhost:3100";
process.env.SHOPEE_PARTNER_ID = "999888";
process.env.SHOPEE_PARTNER_KEY = "local-fixture-partner-key";

const db = setupTestDb("shopee_archive_sync");
const { prisma } = await import("@/lib/db/prisma");
const { syncShopeeListings } = await import("@/lib/services/marketplace-shopee.service");
const { importShopeeListings } = await import("@/lib/services/marketplace-shopee-import.service");
const { createSessionToken } = await import("@/lib/services/auth.service");
const { POST: importRoute } = await import("@/app/api/marketplace/shopee/products/import/route");

type MockItem = { item_id: number; item_status: string };
const fixture = {
  itemsByStatus: {} as Record<string, MockItem[]>,
  info: {} as Record<number, Record<string, unknown>>,
  models: {} as Record<number, Array<{ model_id: number; model_sku?: string; model_status?: string }>>,
  failStatus: new Set<string>(),
  decoyItemId: null as number | null,
};

const originalFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? String(input) : input.url);
  assert.ok(url.hostname.includes("shopeemobile.com"), `Tidak boleh mengakses layanan lain: ${url.hostname}`);
  const status = url.searchParams.get("item_status") ?? "NORMAL";
  if (url.pathname.endsWith("get_item_list")) {
    if (fixture.failStatus.has(status)) {
      return new Response(JSON.stringify({ error: "error_server", message: "internal error", request_id: "req" }), { status: 500, headers: { "content-type": "application/json" } });
    }
    const items = fixture.itemsByStatus[status] ?? [];
    const list = fixture.decoyItemId != null ? [...items, { item_id: fixture.decoyItemId, item_status: status }] : items;
    return new Response(JSON.stringify({ response: { item: list, total_count: list.length, has_next_page: false, next_offset: list.length } }), { status: 200, headers: { "content-type": "application/json" } });
  }
  if (url.pathname.endsWith("get_item_base_info")) {
    const ids = (url.searchParams.get("item_id_list") ?? "").split(",").filter(Boolean).map(Number);
    const item_list = ids.map((id) => fixture.info[id]).filter(Boolean);
    return new Response(JSON.stringify({ response: { item_list } }), { status: 200, headers: { "content-type": "application/json" } });
  }
  if (url.pathname.endsWith("get_model_list")) {
    const itemId = Number(url.searchParams.get("item_id"));
    return new Response(JSON.stringify({ response: { model: fixture.models[itemId] ?? [], item_sku: fixture.info[itemId]?.item_sku } }), { status: 200, headers: { "content-type": "application/json" } });
  }
  return new Response(JSON.stringify({ error: "error_path", message: url.pathname }), { status: 404, headers: { "content-type": "application/json" } });
}) as typeof fetch;

let passed = 0;
async function check(name: string, run: () => Promise<void> | void) {
  await run();
  passed += 1;
  console.log(`PASS ${name}`);
}

try {
  const business = await prisma.business.create({ data: { name: "Shopee Archive Sync" } });
  const account = await prisma.platformAccount.create({
    data: { platform: "SHOPEE", label: "Toko Arsip", businessId: business.id, accessToken: "fixture-token", externalShopId: "777001" },
  });
  const master = await prisma.masterProduct.create({ data: { name: "Master Arsip", businessId: business.id } });
  const makeVariant = (sku: string) => prisma.productVariant.create({ data: { sku, stock: 10, masterProductId: master.id } });
  const makeMapping = (variantId: string, channelSku: string, sellerSku?: string) =>
    prisma.productMapping.create({ data: { accountId: account.id, channelSku, variantId, sellerSku, platformProductId: channelSku.split(":")[0], platformStatus: "NORMAL", updatedAt: new Date() } });

  const vPresent = await makeVariant("V-PRESENT");
  const vMissing = await makeVariant("V-MISSING");
  const vUnlist = await makeVariant("V-UNLIST");
  const vDelete = await makeVariant("V-DELETE");
  const mPresent = await makeMapping(vPresent.id, "3001:0", "SK-PRESENT");
  const mMissing = await makeMapping(vMissing.id, "3002:0", "SK-MISSING");
  const mUnlist = await makeMapping(vUnlist.id, "3003:0", "SK-UNLIST");
  const mDelete = await makeMapping(vDelete.id, "3004:0", "SK-DELETE");

  fixture.info[3001] = { item_id: 3001, item_name: "Masih Normal", item_status: "NORMAL", item_sku: "SK-PRESENT", stock_info: [{ stock: 4 }] };
  fixture.info[3003] = { item_id: 3003, item_name: "Di-unlist", item_status: "UNLIST", item_sku: "SK-UNLIST" };
  fixture.info[3004] = { item_id: 3004, item_name: "Seller hapus", item_status: "SELLER_DELETE", item_sku: "SK-DELETE" };
  fixture.models[3001] = [];
  fixture.models[3003] = [];
  fixture.models[3004] = [];

  const resetMissing = async () => {
    await prisma.productMapping.update({ where: { id: mMissing.id }, data: { platformStatus: "NORMAL" } });
    await prisma.productVariant.update({ where: { id: vMissing.id }, data: { isArchived: false } });
  };

  await check("S1: scan penuh → listing NORMAL ter-update, UNLIST/SELLER_DELETE diarsipkan, listing hilang → UNMATCHED + arsip", async () => {
    fixture.itemsByStatus = {
      NORMAL: [{ item_id: 3001, item_status: "NORMAL" }],
      UNLIST: [{ item_id: 3003, item_status: "UNLIST" }],
      SELLER_DELETE: [{ item_id: 3004, item_status: "SELLER_DELETE" }],
    };
    const [res] = await syncShopeeListings(business.id, account.id);
    assert.equal(res.error, undefined);
    assert.equal(res.unmatched, 1);

    const present = await prisma.productMapping.findUniqueOrThrow({ where: { id: mPresent.id } });
    assert.equal(present.platformStatus, "NORMAL");
    assert.equal(present.platformStock, 4);
    assert.equal((await prisma.productVariant.findUniqueOrThrow({ where: { id: vPresent.id } })).isArchived, false);

    const unlist = await prisma.productMapping.findUniqueOrThrow({ where: { id: mUnlist.id } });
    assert.equal(unlist.platformStatus, "UNLIST");
    assert.equal((await prisma.productVariant.findUniqueOrThrow({ where: { id: vUnlist.id } })).isArchived, true);

    const del = await prisma.productMapping.findUniqueOrThrow({ where: { id: mDelete.id } });
    assert.equal(del.platformStatus, "SELLER_DELETE");
    assert.equal((await prisma.productVariant.findUniqueOrThrow({ where: { id: vDelete.id } })).isArchived, true);

    const missing = await prisma.productMapping.findUniqueOrThrow({ where: { id: mMissing.id } });
    assert.equal(missing.platformStatus, "UNMATCHED");
    assert.equal((await prisma.productVariant.findUniqueOrThrow({ where: { id: vMissing.id } })).isArchived, true);
  });

  await check("S2: fetch gagal di salah satu status → TIDAK ada arsip listing hilang", async () => {
    await resetMissing();
    fixture.failStatus = new Set(["BANNED"]);
    const [res] = await syncShopeeListings(business.id, account.id);
    fixture.failStatus.clear();
    assert.ok(res.error, "error per akun dilaporkan");
    const missing = await prisma.productMapping.findUniqueOrThrow({ where: { id: mMissing.id } });
    assert.equal(missing.platformStatus, "NORMAL");
    assert.equal((await prisma.productVariant.findUniqueOrThrow({ where: { id: vMissing.id } })).isArchived, false);
  });

  await check("S3: respons sebagian (base info tidak lengkap) → TIDAK ada arsip listing hilang", async () => {
    await resetMissing();
    fixture.decoyItemId = 3999;
    const [res] = await syncShopeeListings(business.id, account.id);
    fixture.decoyItemId = null;
    assert.equal(res.error, undefined);
    const missing = await prisma.productMapping.findUniqueOrThrow({ where: { id: mMissing.id } });
    assert.equal(missing.platformStatus, "NORMAL");
    assert.equal((await prisma.productVariant.findUniqueOrThrow({ where: { id: vMissing.id } })).isArchived, false);
  });

  await check("S4: sinkron pilihan produk (sebagian) tidak menandai listing lain hilang", async () => {
    await resetMissing();
    const [res] = await syncShopeeListings(business.id, account.id, { products: [{ accountId: account.id, productId: "3001" }] });
    assert.equal(res.error, undefined);
    const missing = await prisma.productMapping.findUniqueOrThrow({ where: { id: mMissing.id } });
    assert.equal(missing.platformStatus, "NORMAL");
    assert.equal((await prisma.productVariant.findUniqueOrThrow({ where: { id: vMissing.id } })).isArchived, false);
  });

  await check("S5: import status resmi — UNLIST/SELLER_DELETE arsipkan mapping lama, tidak membuat master baru", async () => {
    const mastersBefore = await prisma.masterProduct.count({ where: { businessId: business.id } });
    await prisma.productVariant.update({ where: { id: vUnlist.id }, data: { isArchived: false } });
    await prisma.productVariant.update({ where: { id: vDelete.id }, data: { isArchived: false } });
    const newUnlist = { item_id: 3005, item_name: "Baru Unlist", item_status: "UNLIST", item_sku: "SK-NEW-UNLIST" };
    fixture.info[3001] = { ...fixture.info[3001], item_status: "NORMAL" };
    fixture.info[3005] = newUnlist;
    fixture.models[3005] = [];
    fixture.info[3003] = { ...fixture.info[3003], item_status: "UNLIST" };
    fixture.info[3004] = { ...fixture.info[3004], item_status: "SELLER_DELETE" };
    fixture.itemsByStatus = {
      NORMAL: [{ item_id: 3001, item_status: "NORMAL" }],
      UNLIST: [{ item_id: 3003, item_status: "UNLIST" }, { item_id: 3005, item_status: "UNLIST" }],
      SELLER_DELETE: [{ item_id: 3004, item_status: "SELLER_DELETE" }],
    };
    const [res] = await importShopeeListings({ businessId: business.id, accountIds: [account.id] });
    assert.equal(res.error, undefined);
    assert.equal(res.importedItems, 0, "tidak ada master baru dari listing nonaktif");
    assert.equal(await prisma.masterProduct.count({ where: { businessId: business.id } }), mastersBefore);
    assert.equal((await prisma.productMapping.findUniqueOrThrow({ where: { id: mUnlist.id } })).platformStatus, "UNLIST");
    assert.equal((await prisma.productMapping.findUniqueOrThrow({ where: { id: mDelete.id } })).platformStatus, "SELLER_DELETE");
    assert.equal((await prisma.productVariant.findUniqueOrThrow({ where: { id: vUnlist.id } })).isArchived, true);
    assert.equal((await prisma.productVariant.findUniqueOrThrow({ where: { id: vDelete.id } })).isArchived, true);
    assert.equal(await prisma.productMapping.count({ where: { accountId: account.id, platformProductId: "3005" } }), 0);
  });

  await check("S6: route impor UI menolak tanpa konfirmasi, menerima setelah confirmCreateMasters", async () => {
    const user = await prisma.user.create({ data: { id: crypto.randomUUID(), username: "shopee-import-confirm", passwordHash: "fixture" } });
    await prisma.userBusiness.create({ data: { userId: user.id, businessId: business.id, role: "owner" } });
    const token = createSessionToken(user, business.id);
    const headers = { cookie: `maxius_session=${token}`, Origin: "http://localhost:3100", "Content-Type": "application/json" };
    const call = (body: unknown) => importRoute(new NextRequest("http://localhost:3100/api/marketplace/shopee/products/import", { method: "POST", headers, body: JSON.stringify(body) }), { params: Promise.resolve({}) });

    fixture.info[3006] = { item_id: 3006, item_name: "Master Baru Konfirmasi", item_status: "NORMAL", item_sku: "SK-CONFIRM-NEW" };
    fixture.models[3006] = [];
    fixture.itemsByStatus = { NORMAL: [{ item_id: 3001, item_status: "NORMAL" }, { item_id: 3006, item_status: "NORMAL" }] };

    const rejected = await call({ accountIds: [account.id], limit: 50 });
    assert.equal(rejected.status, 409);
    const rejectedBody = await rejected.json();
    assert.equal(rejectedBody.requiresConfirmation, true);
    assert.equal(await prisma.masterProduct.count({ where: { businessId: business.id, name: "Master Baru Konfirmasi" } }), 0);

    const accepted = await call({ accountIds: [account.id], limit: 50, confirmCreateMasters: true });
    assert.equal(accepted.status, 200);
    assert.equal(await prisma.masterProduct.count({ where: { businessId: business.id, name: "Master Baru Konfirmasi" } }), 1);
  });

  await check("S7: varian dipakai 2 toko — nonaktif di Shopee, masih aktif di TikTok → TIDAK diarsipkan", async () => {
    const tiktok = await prisma.platformAccount.create({
      data: { platform: "TIKTOK_SHOP", label: "TikTok Pasangan", businessId: business.id, accessToken: "tt-token", externalShopId: "tt-777" },
    });
    const vMulti = await makeVariant("V-MULTI");
    const shopeeMap = await makeMapping(vMulti.id, "3010:0", "SK-MULTI");
    const ttMap = await prisma.productMapping.create({
      data: { accountId: tiktok.id, channelSku: "TT-3010", sellerSku: "SK-MULTI", variantId: vMulti.id, platformStatus: "ACTIVATE", updatedAt: new Date() },
    });
    fixture.info[3010] = { item_id: 3010, item_name: "Multi Toko", item_status: "UNLIST", item_sku: "SK-MULTI" };
    fixture.models[3010] = [];
    fixture.itemsByStatus = {
      NORMAL: [{ item_id: 3001, item_status: "NORMAL" }],
      UNLIST: [{ item_id: 3003, item_status: "UNLIST" }, { item_id: 3005, item_status: "UNLIST" }, { item_id: 3010, item_status: "UNLIST" }],
      SELLER_DELETE: [{ item_id: 3004, item_status: "SELLER_DELETE" }],
    };
    const [res] = await importShopeeListings({ businessId: business.id, accountIds: [account.id] });
    assert.equal(res.error, undefined);
    assert.equal((await prisma.productMapping.findUniqueOrThrow({ where: { id: shopeeMap.id } })).platformStatus, "UNLIST");
    assert.equal((await prisma.productMapping.findUniqueOrThrow({ where: { id: ttMap.id } })).platformStatus, "ACTIVATE");
    assert.equal((await prisma.productVariant.findUniqueOrThrow({ where: { id: vMulti.id } })).isArchived, false, "varian masih aktif di TikTok");
  });

  await check("S8: dry-run menampilkan daftar yang AKAN diarsipkan tanpa mengubah data", async () => {
    await resetMissing();
    await prisma.productMapping.update({ where: { id: mUnlist.id }, data: { platformStatus: "NORMAL" } });
    await prisma.productVariant.update({ where: { id: vUnlist.id }, data: { isArchived: false } });
    const snapshot = async () => ({
      missingStatus: (await prisma.productMapping.findUniqueOrThrow({ where: { id: mMissing.id } })).platformStatus,
      missingArchived: (await prisma.productVariant.findUniqueOrThrow({ where: { id: vMissing.id } })).isArchived,
      unlistStatus: (await prisma.productMapping.findUniqueOrThrow({ where: { id: mUnlist.id } })).platformStatus,
      unlistArchived: (await prisma.productVariant.findUniqueOrThrow({ where: { id: vUnlist.id } })).isArchived,
    });
    const before = await snapshot();
    const [plan] = await syncShopeeListings(business.id, account.id, { dryRun: true });
    assert.equal(plan.error, undefined);
    const plannedSkus = new Set((plan.willArchive ?? []).map((p) => p.channelSku));
    assert.ok(plannedSkus.has("3002:0"), "listing hilang masuk rencana arsip");
    assert.ok(plannedSkus.has("3003:0"), "listing UNLIST masuk rencana arsip");
    assert.ok(plannedSkus.has("3004:0"), "listing SELLER_DELETE masuk rencana arsip");
    assert.ok((plan.willArchive ?? []).every((p) => p.sku), "rencana menyertakan SKU varian");
    assert.deepEqual(await snapshot(), before, "dry-run tidak mengubah status maupun arsip");
  });

  await check("S9: route sinkron menerima dryRun dan mengembalikan willArchive", async () => {
    const user = await prisma.user.findFirstOrThrow({ where: { username: "shopee-import-confirm" } });
    const token = createSessionToken(user, business.id);
    const headers = { cookie: `maxius_session=${token}`, Origin: "http://localhost:3100", "Content-Type": "application/json" };
    const { POST: syncRoute } = await import("@/app/api/marketplace/shopee/products/sync/route");
    const res = await syncRoute(new NextRequest("http://localhost:3100/api/marketplace/shopee/products/sync", {
      method: "POST", headers, body: JSON.stringify({ accountIds: [account.id], dryRun: true }),
    }), { params: Promise.resolve({}) });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(Array.isArray(body.accounts?.[0]?.willArchive));
    assert.ok(body.accounts[0].willArchive.some((p: { channelSku: string }) => p.channelSku === "3002:0"));
    assert.equal((await prisma.productMapping.findUniqueOrThrow({ where: { id: mMissing.id } })).platformStatus, "NORMAL");
  });

  console.log(`${passed} Shopee archive/sync checks passed`);
} finally {
  globalThis.fetch = originalFetch;
  await prisma.$disconnect();
  db.cleanup();
}
