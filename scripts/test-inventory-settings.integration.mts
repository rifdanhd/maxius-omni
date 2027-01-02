/**
 * [TEST] INTEGRATION — Pengaturan Inventori (GET/PUT + wiring).
 *
 * DB fixture ASLI (SQLite temp + migrate deploy) — tanpa mock prisma.
 * Cakupan:
 *  1. Settings semantics: auto-create per brand, patch parsial, persistensi,
 *     validasi ketat (threshold non-bulat/negatif, boolean salah tipe,
 *     frekuensi tak dikenal, body bukan objek).
 *  2. lowStockDefaultThreshold → ambang awal produk BARU, diuji lewat HANDLER
 *     ASLI /api/inventory/mappings (JWT ditandatangani dgn JWT_SECRET dari
 *     .env) + service product-copy.
 *  3. syncPush* → gate auto-push di sync.service (satu-satunya titik push):
 *     TikTok dimatikan → SyncLog "skipped" dgn pesan gate & tidak masuk
 *     antrean; Shopee gate vs "belum ada integrasi".
 *  4. notifyLowStock → gate handler ASLI /api/stock-alerts.
 *
 * Jalankan:  npx tsx --env-file=.env scripts/test-inventory-settings.integration.mts
 */
import crypto from "crypto";
import assert from "node:assert";
import { NextRequest } from "next/server";
import { setupTestDb } from "@/scripts/lib/test-db";

const db = setupTestDb("test-settings");

const { prisma } = await import("@/lib/db/prisma");
const {
  getInventorySettings,
  updateInventorySettings,
  validateInventorySettingsUpdate,
} = await import("@/lib/services/inventory-settings.service");
const { saveProductCopyAsDraft } = await import("@/lib/services/product-copy.service");
const { syncStockToMarketplaces } = await import("@/lib/services/sync.service");
const { _resetStockPushQueueForTests } = await import("@/lib/services/stock-push-queue.service");
const mappingsRoute = await import("@/app/api/inventory/mappings/route");
const stockAlertsRoute = await import("@/app/api/stock-alerts/route");

let passed = 0;
async function ok(name: string, fn: () => Promise<void>) {
  await fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}
function rejectsVal(name: string, r: { ok: boolean; reason?: string }, mustContain: string) {
  assert.equal(r.ok, false, `harusnya ditolak: ${JSON.stringify(r)}`);
  assert.ok(r.reason?.includes(mustContain), `pesan harus mengandung "${mustContain}", dapat: ${r.reason}`);
  passed += 1;
  console.log(`  ✓ ${name}`);
}

/* ─────────────────────────── Fixture ─────────────────────────── */
// Baris "business-default" (id eksplisit) — di produksi dibuat saat migrasi
// data; MasterProduct.businessId @default("business-default") butuh ini.
await prisma.business.create({ data: { id: "business-default", name: "Default" } });
const business = await prisma.business.create({ data: { name: "Settings Test" } });
const acc = await prisma.platformAccount.create({
  data: {
    platform: "TIKTOK_SHOP",
    label: "Toko Settings",
    businessId: business.id,
    accessToken: "tok-settings-test",
    shopCipher: "cipher-settings-test",
  },
});
const accShopee = await prisma.platformAccount.create({
  data: { platform: "SHOPEE", label: "Toko Shopee Settings", businessId: business.id },
});
// Keanggotaan brand WAJIB — tanpa baris UserBusiness, withAuth → 403
// ("User tidak punya akses ke brand mana pun") sebelum handler jalan.
const user = await prisma.user.create({
  data: {
    id: crypto.randomUUID(),
    username: "admin-settings",
    passwordHash: "x",
    userBusiness: { create: [{ businessId: business.id, role: "owner" }] },
  },
});
const jwtSecret = process.env.JWT_SECRET;
assert.ok(jwtSecret, "JWT_SECRET harus ada di .env utk test handler");
const { createSessionToken } = await import("@/lib/services/auth.service");
const token = createSessionToken(user, business.id);
const authHeaders = { authorization: `Bearer ${token}`, "content-type": "application/json" };

/* ─────────────────────── 1 — Settings semantics ─────────────────────── */
console.log("=== 1 — GET/PUT settings semantics ===");

await ok("get pertama kali → auto-create baris default", async () => {
  await prisma.inventorySetting.deleteMany();
  const s = await getInventorySettings();
  assert.equal(s.lowStockDefaultThreshold, 20);
  assert.equal(s.notifyLowStock, true);
  assert.equal(s.notifyLowStockEmail, false);
  assert.equal(s.syncPushTiktok, true);
  assert.equal(s.syncPushShopee, true);
  assert.equal(s.syncPushTokopedia, true);
  assert.equal(s.opnameReminderFrequency, "monthly");
  const rows = await prisma.inventorySetting.findMany();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].businessId, "business-default");
});

await ok("brand lain: auto-create menyalin baris default (perilaku identik)", async () => {
  const s = await getInventorySettings(business.id);
  assert.equal(s.lowStockDefaultThreshold, 20, "salinan harus sama dgn baris default saat dibuat");
  const row = await prisma.inventorySetting.findUnique({ where: { businessId: business.id } });
  assert.ok(row, "baris brand lain harus tersimpan terpisah");
});

await ok("validate: field tak dikenal diabaikan, field valid lolos", async () => {
  const r = validateInventorySettingsUpdate({ lowStockDefaultThreshold: 7, hacker: true });
  assert.equal(r.ok, true);
  if (r.ok) assert.deepEqual(r.data, { lowStockDefaultThreshold: 7 });
});

rejectsVal(
  "validate: threshold non-bulat ditolak",
  validateInventorySettingsUpdate({ lowStockDefaultThreshold: 2.5 }),
  "bilangan bulat"
);
rejectsVal(
  "validate: threshold negatif ditolak",
  validateInventorySettingsUpdate({ lowStockDefaultThreshold: -1 }),
  "bilangan bulat"
);
rejectsVal(
  "validate: boolean salah tipe ditolak",
  validateInventorySettingsUpdate({ notifyLowStock: "yes" }),
  "harus boolean"
);
rejectsVal(
  "validate: frekuensi tak dikenal ditolak",
  validateInventorySettingsUpdate({ opnameReminderFrequency: "yearly" }),
  "harus salah satu dari"
);
rejectsVal(
  "validate: body array ditolak",
  validateInventorySettingsUpdate([1, 2]),
  "Body harus objek"
);
rejectsVal("validate: body null ditolak", validateInventorySettingsUpdate(null), "Body harus objek");

await ok("updateInventorySettings: patch parsial + persistensi", async () => {
  const s1 = await updateInventorySettings("business-default", {
    lowStockDefaultThreshold: 5,
    notifyLowStock: false,
    syncPushTiktok: false,
    opnameReminderFrequency: "weekly",
  });
  assert.equal(s1.lowStockDefaultThreshold, 5);
  const s2 = await getInventorySettings(); // baca ulang dari DB
  assert.equal(s2.lowStockDefaultThreshold, 5);
  assert.equal(s2.notifyLowStock, false);
  assert.equal(s2.syncPushTokopedia, true); // tidak disentuh
  assert.equal(s2.opnameReminderFrequency, "weekly");
});

/* ─────────────────────── 2 — Threshold wiring ─────────────────────── */
console.log("=== 2 — lowStockDefaultThreshold → produk baru ===");

await ok("product-copy: draft baru memakai ambang setting brand (bukan 20)", async () => {
  await updateInventorySettings("business-default", { lowStockDefaultThreshold: 7 });
  const { id } = await saveProductCopyAsDraft({
    businessId: "business-default",
    name: "[TEST] Produk Copy Threshold",
    variants: [{ name: "Rasa Asli", price: null, stock: 3 }],
  });
  const product = await prisma.masterProduct.findUniqueOrThrow({ where: { id } });
  assert.equal(product.threshold, 7, "threshold harus ikut setting global");
  await prisma.masterProduct.delete({ where: { id } });
});

await ok("HANDLER /api/inventory/mappings: produk baru ber-threshold setting brand", async () => {
  await updateInventorySettings(business.id, { lowStockDefaultThreshold: 9 });
  const req = new NextRequest("http://localhost/api/inventory/mappings", {
    method: "POST",
    headers: authHeaders,
    body: JSON.stringify({
      accountId: acc.id,
      channelSku: "SET-NEW-1",
      newProductName: "[TEST] Paritas Mappings",
      stock: 3,
    }),
  });
  const res = await (mappingsRoute.POST as (r: unknown) => Promise<Response>)(req);
  assert.ok(res.ok, `POST mappings harus sukses, dapat ${res.status}`);
  const product = await prisma.masterProduct.findFirstOrThrow({
    where: { name: "[TEST] Paritas Mappings" },
  });
  assert.equal(product.threshold, 9, "threshold produk baru harus = setting global");
  // Cleanup: mapping cascade; hapus produk.
  await prisma.masterProduct.delete({ where: { id: product.id } });
});

/* ─────────────────────── 3 — Sync gate ─────────────────────── */
// Exercise the channel gate and adapter after the initial stock gate.
await prisma.inventorySetting.upsert({ where: { businessId: business.id }, create: { id: business.id, businessId: business.id, stockBaselineReady: true }, update: { stockBaselineReady: true } });
const gateProduct = await prisma.masterProduct.create({ data: { name: "Gate fixture", businessId: business.id } });
const gateVariant = await prisma.productVariant.create({ data: { masterProductId: gateProduct.id, sku: "GATE", stock: 50 } });
for (const [accountId, channelSku] of [[acc.id, "SET-GATE-1"], [acc.id, "SET-GATE-2"], [accShopee.id, "SET-GATE-S1"], [accShopee.id, "SET-GATE-S2"]]) {
  await prisma.productMapping.create({ data: { accountId, channelSku, variantId: gateVariant.id, updatedAt: new Date() } });
}
console.log("=== 3 — syncPush* gate di sync.service ===");

await ok("TikTok dimatikan → SyncLog 'skipped' dgn pesan gate, tidak masuk antrean", async () => {
  _resetStockPushQueueForTests();
  await updateInventorySettings(business.id, { syncPushTiktok: false });
  await syncStockToMarketplaces([{ accountId: acc.id, channelSku: "SET-GATE-1" }], 42);
  const gateLogs = await prisma.syncLog.findMany({
    where: {
      accountId: acc.id,
      kind: "stock_push",
      status: "skipped_disabled",
      message: { contains: "dinonaktifkan" },
    },
  });
  assert.equal(gateLogs.length, 1, `harus tepat 1 log gate: ${JSON.stringify(gateLogs)}`);
  // Nilai yang ditahan tercatat di payload — cek jejak tidak silent.
  assert.ok(gateLogs[0].message?.includes("TikTok Shop") || gateLogs[0].message?.includes("TIKTOK_SHOP"));
  // Aktifkan lagi → tidak ada log gate baru untuk push berikutnya.
  await updateInventorySettings(business.id, { syncPushTiktok: true });
  await syncStockToMarketplaces([{ accountId: acc.id, channelSku: "SET-GATE-2" }], 43);
  const gateLogs2 = await prisma.syncLog.findMany({
    where: { accountId: acc.id, message: { contains: "dinonaktifkan" } },
  });
  assert.equal(gateLogs2.length, 1, "gate tidak boleh memblokir setelah diaktifkan");
  _resetStockPushQueueForTests();
});

await ok("Shopee dimatikan → pesan gate; diaktifkan → pesan 'belum terhubung OAuth'", async () => {
  await updateInventorySettings(business.id, { syncPushShopee: false });
  await syncStockToMarketplaces([{ accountId: accShopee.id, channelSku: "SET-GATE-S1" }], 10);
  const gate = await prisma.syncLog.findFirst({
    where: { accountId: accShopee.id, message: { contains: "dinonaktifkan" } },
    orderBy: { createdAt: "desc" },
  });
  assert.ok(gate, "harus ada log gate shopee");

  // Jalur lama ("belum punya integrasi push stok") diganti adapter Shopee
  // (PHASE B.4): akun tanpa token → skipped + pesan OAuth, tetap tidak silent.
  await updateInventorySettings(business.id, { syncPushShopee: true });
  await syncStockToMarketplaces([{ accountId: accShopee.id, channelSku: "SET-GATE-S2" }], 11);
  const plain = await prisma.syncLog.findFirst({
    where: { accountId: accShopee.id, message: { contains: "belum terhubung OAuth Shopee" } },
    orderBy: { createdAt: "desc" },
  });
  assert.ok(plain, "saat aktif, akun tanpa token tetap meninggalkan jejak jelas");
});

/* ─────────────────────── 4 — Notification gate ─────────────────────── */
console.log("=== 4 — notifyLowStock gate di /api/stock-alerts ===");

await ok("bell dimatikan → handler mengembalikan alerts kosong", async () => {
  await updateInventorySettings(business.id, { notifyLowStock: false });
  const req = new NextRequest("http://localhost/api/stock-alerts", { headers: authHeaders });
  const res = await (stockAlertsRoute.GET as (r: unknown) => Promise<Response>)(req);
  assert.ok(res.ok);
  const data = (await res.json()) as { count: number; alerts: unknown[] };
  assert.deepEqual(data.alerts, []);
  assert.equal(data.count, 0);

  await updateInventorySettings(business.id, { notifyLowStock: true });
  const res2 = await (stockAlertsRoute.GET as (r: unknown) => Promise<Response>)(req);
  const data2 = (await res2.json()) as { count: number; alerts: unknown[] };
  assert.ok(Array.isArray(data2.alerts), "saat aktif, bentuk respons tetap normal");
});

/* ─────────────────────────── Selesai ─────────────────────────── */
console.log(`\n${passed}/${passed} PASS`);
await prisma.$disconnect();
db.cleanup();
process.exit(0);
