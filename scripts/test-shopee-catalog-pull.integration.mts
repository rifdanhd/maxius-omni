/**
 * [TEST] INTEGRASI — pull katalog Shopee (P1-05/P1-08).
 *
 * Memastikan pull menemukan produk baru per toko, menyimpan harga & stok
 * channel, normalisasi status, dan TIDAK membuat/mengubah stok gudang,
 * ledger, outbox, atau job push (isolasi pull vs impor).
 *
 * API Shopee DI-MOCK lewat globalThis.fetch — tanpa jaringan.
 *
 * Jalankan: STOCK_PUSH_ENABLED=true POSTGRES_ADMIN_URL=... npx tsx scripts/test-shopee-catalog-pull.integration.mts
 */
import assert from "node:assert/strict";
import { setupTestDb } from "@/scripts/lib/test-db";

if (!process.env.POSTGRES_ADMIN_URL) {
  throw new Error("POSTGRES_ADMIN_URL wajib menunjuk PostgreSQL pengujian terisolasi.");
}
process.env.JWT_SECRET = 'local-shopee-catalog-test-secret-20261206';
process.env.PII_ENC_KEY = 'ab'.repeat(32);
process.env.SHOPEE_PARTNER_ID = '999888';
process.env.SHOPEE_PARTNER_KEY = 'fixture';
process.env.APP_ORIGIN = 'http://localhost:3100';

const db = setupTestDb('catalog_pull');
const { prisma } = await import('@/lib/db/prisma');
const { pullShopeeCatalog } = await import('@/lib/services/shopee-catalog-pull.service');
const { listShopeeProducts } = await import('@/lib/services/marketplace-shopee.service');
const { shopeeProductStatus } = await import('@/lib/services/shopee-product-status');

let calls = 0;
const realFetch = globalThis.fetch;
let paginate = false;
let incomplete = false;
let fail = false;
globalThis.fetch = async (input, init) => {
  init?.signal?.throwIfAborted();
  const url = new URL(String(input));
  assert.ok(url.hostname.endsWith('shopeemobile.com'));
  calls++;
  let response: Record<string, unknown>;
  if (url.pathname.endsWith('get_item_list')) {
    response = { item: [{ item_id: 101 }], has_next_page: paginate, next_offset: 5 };
  } else if (url.pathname.endsWith('get_item_base_info')) {
    response = { item_list: incomplete ? [] : [{ item_id: 101, item_name: 'Kaos kaki', item_status: 'NORMAL', has_model: true,
      image: { image_url_list: ['https://example.com/sock.jpg'] } }] };
  } else if (url.pathname.endsWith('get_model_list')) {
    if (fail) return new Response(JSON.stringify({ error: 'error_server', message: 'fixture', request_id: 'fixture' }), { status: 500 });
    response = { model: [
      { model_id: 11, model_sku: 'SAME-SKU', model_status: 'MODEL_NORMAL', stock_info: [{ stock: 8 }], price_info: [{ current_price: 12000 }] },
      { model_id: 12, model_sku: 'SAME-SKU', model_status: 'MODEL_NORMAL' },
    ] };
  } else throw new Error('Unexpected ' + url.pathname);
  return new Response(JSON.stringify({ response }), { status: 200 });
};

let passed = 0;
const check = async (name: string, fn: () => unknown) => { await fn(); console.log('PASS ' + name); passed++; };

try {
  const business = await prisma.business.create({ data: { name: 'Fixture' } });
  const other = await prisma.business.create({ data: { name: 'Other' } });
  const a = await prisma.platformAccount.create({ data: { businessId: business.id, platform: 'SHOPEE', label: 'A', externalShopId: '1001', accessToken: 'fixture' } });
  const b = await prisma.platformAccount.create({ data: { businessId: business.id, platform: 'SHOPEE', label: 'B', externalShopId: '1002', accessToken: 'fixture' } });
  const foreign = await prisma.platformAccount.create({ data: { businessId: other.id, platform: 'SHOPEE', label: 'Foreign', externalShopId: '1003', accessToken: 'fixture' } });
  const master = await prisma.masterProduct.create({ data: { name: 'Pusat', businessId: business.id } });
  const variant = await prisma.productVariant.create({ data: { masterProductId: master.id, sku: 'SAME-SKU', stock: 77 } });
  const legacy = await prisma.productMapping.create({ data: { accountId: a.id, channelSku: 'SAME-SKU', platformProductId: '101', platformSkuId: '11', variantId: variant.id, updatedAt: new Date() } });
  const central = async () => ({
    masters: await prisma.masterProduct.count(),
    variants: await prisma.productVariant.findMany({ select: { id: true, stock: true } }),
    ledger: await prisma.stockLedger.count(),
    jobs: await prisma.syncJob.count(),
    outbox: await prisma.stockOutbox.count(),
  });
  const before = await central();

  await check('empty shop discovers products without creating warehouse stock', async () => {
    const r = await pullShopeeCatalog(business.id, b.id, { statusIndex: 0, offset: 0 });
    assert.equal(r?.items, 1);
    assert.equal(r?.variants, 2);
    const maps = await prisma.productMapping.findMany({ where: { accountId: b.id } });
    assert.equal(maps.length, 2);
    assert.ok(maps.every((m) => m.variantId === null));
    assert.equal(maps.find((m) => m.platformSkuId === '11')?.platformStock, 8);
    assert.equal(maps.find((m) => m.platformSkuId === '12')?.platformStock, null);
    assert.equal(maps.find((m) => m.platformSkuId === '11')?.price, 12000);
    assert.ok(maps.find((m) => m.platformSkuId === '11')?.priceUpdatedAt);
    assert.deepEqual(await central(), before);
  });

  await check('repeated and concurrent pulls are idempotent', async () => {
    await Promise.all([pullShopeeCatalog(business.id, b.id, { statusIndex: 0, offset: 0 }), pullShopeeCatalog(business.id, b.id, { statusIndex: 0, offset: 0 })]);
    assert.equal(await prisma.productMapping.count({ where: { accountId: b.id } }), 2);
    assert.deepEqual(await central(), before);
  });

  await check('existing legacy mapping preserved; price snapshot stored per channel', async () => {
    await pullShopeeCatalog(business.id, a.id, { statusIndex: 0, offset: 0 });
    assert.equal((await prisma.productMapping.findUniqueOrThrow({ where: { id: legacy.id } })).variantId, variant.id);
    assert.equal(await prisma.productMapping.count({ where: { accountId: a.id } }), 2);
    assert.deepEqual(await central(), before);
  });

  await check('product list shows image and active status on unlinked snapshots', async () => {
    const list = await listShopeeProducts({ businessId: business.id, accountIds: [b.id], tab: 'active' });
    assert.equal(list.total, 1);
    assert.equal(list.rows[0].imageUrl, 'https://example.com/sock.jpg');
    assert.equal(list.rows[0].mappingStatus, 'unlinked');
  });

  await check('legacy model status normalized; parent status takes precedence', async () => {
    assert.equal(shopeeProductStatus('MODEL_NORMAL'), 'NORMAL');
    assert.equal(shopeeProductStatus('MODEL_NORMAL', JSON.stringify({ item_status: 'BANNED' })), 'BANNED');
    assert.equal(shopeeProductStatus('UNLIST'), 'UNLISTED');
    assert.equal(shopeeProductStatus('SELLER_DELETE'), 'DELETED');
    await prisma.productMapping.updateMany({ where: { accountId: b.id }, data: { platformStatus: 'MODEL_NORMAL', platformStatusRaw: null } });
    assert.equal((await listShopeeProducts({ businessId: business.id, accountIds: [b.id], tab: 'active' })).total, 1);
  });

  await check('foreign business rejected before upstream calls', async () => {
    const n = calls;
    assert.equal(await pullShopeeCatalog(business.id, foreign.id, { statusIndex: 0, offset: 0 }), null);
    assert.equal(calls, n);
  });

  await check('failed and incomplete upstream responses never report completion', async () => {
    fail = true; await assert.rejects(() => pullShopeeCatalog(business.id, b.id, { statusIndex: 0, offset: 0 })); fail = false;
    incomplete = true; await assert.rejects(() => pullShopeeCatalog(business.id, b.id, { statusIndex: 0, offset: 0 })); incomplete = false;
  });

  await check('pagination advances across all statuses', async () => {
    paginate = true;
    assert.deepEqual((await pullShopeeCatalog(business.id, b.id, { statusIndex: 0, offset: 0 }))?.nextCursor, { statusIndex: 0, offset: 5 });
    paginate = false;
    assert.deepEqual((await pullShopeeCatalog(business.id, b.id, { statusIndex: 0, offset: 5 }))?.nextCursor, { statusIndex: 1, offset: 0 });
    assert.equal((await pullShopeeCatalog(business.id, b.id, { statusIndex: 5, offset: 0 }))?.nextCursor, null);
  });

  assert.deepEqual(await central(), before);
  console.log(`ALL ${passed} CHECKS PASSED; central inventory unchanged`);
} finally {
  globalThis.fetch = realFetch;
  await prisma.$disconnect();
  db.cleanup();
}
