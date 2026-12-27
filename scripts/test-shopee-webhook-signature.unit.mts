/**
 * [TEST] UNIT — verifikasi signature webhook Shopee (P0-03).
 *
 * Kasus:
 *  T1 signature positif (base `<url>|<rawBody>`) diterima.
 *  T2 signature positif (base hanya rawBody) diterima.
 *  T3 body diubah (tamper) → ditolak.
 *  T4 kunci salah → ditolak.
 *  T5 authorization header kosong → ditolak.
 *  T6 format signature tidak valid → ditolak.
 *  T7 WEBHOOK_URL candidate dengan host/proto proxy (http/https, www, trailing slash) cocok.
 *
 * Jalankan: npx tsx scripts/test-shopee-webhook-signature.unit.mts
 */
import assert from "node:assert";
import crypto from "node:crypto";
import {
  getShopInfo,
  verifyPushSignature,
  isPushSignatureFormatValid,
  pushUrlVariants,
  shopeePushUrlCandidates,
} from "@/lib/integrations/shopee";

const PARTNER_KEY = "partner_key_test_1234567890";
const RAW = JSON.stringify({ code: 3, shop_id: 1001, data: { order_sn: "SHP-001", order_status: "SHIPPED" } });
const WEBHOOK_URL = "https://maxius.id/api/webhooks/shopee";

function hmac(base: string): string {
  return crypto.createHmac("sha256", PARTNER_KEY).update(base).digest("hex");
}

let passed = 0;
function ok(name: string, fn: () => void) { fn(); passed += 1; console.log(`  ✓ ${name}`); }

await ok("T1 signature positif (url|rawBody) diterima", () => {
  const sig = hmac(`${WEBHOOK_URL}|${RAW}`);
  assert.equal(verifyPushSignature(RAW, `sha256=${sig}`, [WEBHOOK_URL], { partnerId: "123", partnerKey: PARTNER_KEY }), true);
});

await ok("T2 signature positif (hanya rawBody) diterima", () => {
  const sig = hmac(RAW);
  assert.equal(verifyPushSignature(RAW, `sha256=${sig}`, undefined, { partnerId: "123", partnerKey: PARTNER_KEY }), true);
});

await ok("T3 body di-tampar → ditolak", () => {
  const sig = hmac(`${WEBHOOK_URL}|${RAW}`);
  assert.equal(verifyPushSignature(RAW.replace("SHIPPED", "CANCELLED"), `sha256=${sig}`, [WEBHOOK_URL], { partnerId: "123", partnerKey: PARTNER_KEY }), false);
});

await ok("T4 kunci salah → ditolak", () => {
  const sig = hmac(`${WEBHOOK_URL}|${RAW}`);
  assert.equal(verifyPushSignature(RAW, `sha256=${sig}`, [WEBHOOK_URL], { partnerId: "123", partnerKey: "wrong_key" }), false);
});

await ok("T5 authorization kosong → ditolak", () => {
  assert.equal(verifyPushSignature(RAW, null, [WEBHOOK_URL], { partnerId: "123", partnerKey: PARTNER_KEY }), false);
});

await ok("T6 format signature tidak valid → ditolak", () => {
  assert.equal(isPushSignatureFormatValid("not-a-hex-signature"), false);
  assert.equal(isPushSignatureFormatValid(null), false);
  assert.equal(isPushSignatureFormatValid(""), false);
});

await ok("T7 WEBHOOK_URL candidate host/proto proxy cocok", () => {
  const sig = hmac(`http://maxius.id/api/webhooks/shopee|${RAW}`);
  // http variant harus cocok meski req.url https
  assert.equal(verifyPushSignature(RAW, `sha256=${sig}`, [WEBHOOK_URL], { partnerId: "123", partnerKey: PARTNER_KEY }), true);
  const variants = pushUrlVariants(WEBHOOK_URL);
  assert.ok(variants.includes(WEBHOOK_URL));
  assert.ok(variants.includes(`${WEBHOOK_URL}/`));
  assert.ok(variants.includes(`http://maxius.id/api/webhooks/shopee`));
});

await ok("T8 shopeePushUrlCandidates menyertakan forwarded host/proto", () => {
  const cands = shopeePushUrlCandidates({ url: WEBHOOK_URL, headers: new Headers({ "x-forwarded-host": "maxius.id", "x-forwarded-proto": "https" }) });
  assert.ok(cands.includes("https://maxius.id/api/webhooks/shopee"));
});

await ok("T9 duplikat signature (bila dikirim ulang) masih diverifikasi ulang — route sisi handleShopeeOrderUpdate yang dedup", () => {
  const sig = hmac(`${WEBHOOK_URL}|${RAW}`);
  assert.equal(verifyPushSignature(RAW, `sha256=${sig}`, [WEBHOOK_URL], { partnerId: "123", partnerKey: PARTNER_KEY }), true);
  assert.equal(verifyPushSignature(RAW, `sha256=${sig}`, [WEBHOOK_URL], { partnerId: "123", partnerKey: PARTNER_KEY }), true);
});

console.log(`\nPASS: ${passed} test (shopee-webhook-signature).`);

// Compatibility regression: get_shop_info can return shop fields at root or under response.
const originalFetch = globalThis.fetch;
try {
  for (const nested of [false, true]) {
    globalThis.fetch = async (input) => {
      assert.equal(new globalThis.URL(String(input)).pathname, "/api/v2/shop/get_shop_info");
      const data = { shop_id: 12345, shop_name: "Fixture Shop" };
      return Response.json(nested ? { response: data } : data);
    };
    const result = await getShopInfo("fixture-token", 12345, { partnerId: "123", partnerKey: PARTNER_KEY });
    assert.equal(result.shopId, "12345");
    assert.equal(result.shopName, "Fixture Shop");
  }
  console.log("PASS get_shop_info root and nested response (mock)");
} finally {
  globalThis.fetch = originalFetch;
}
