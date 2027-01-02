import assert from "node:assert/strict";
import { setupTestDb } from "./lib/test-db";
const db = setupTestDb("product_connect");
const { prisma: p } = await import("../lib/db/prisma");
const { listProducts } = await import("../lib/services/product-list.service");
const { connectStoreListings, storeMappingSchema } =
  await import("../lib/services/store-mapping.service");
const businessId = "a";
try {
  await p.business.create({ data: { id: businessId, name: "Demo" } });
  await p.masterProduct.create({
    data: { businessId, id: "master", name: "Kaos" },
  });
  await p.productVariant.createMany({
    data: [
      {
        id: "v",
        sku: "central",
        masterProductId: "master",
        name: "Junior",
        stock: 12,
      },
      {
        id: "old",
        sku: "archived",
        masterProductId: "master",
        stock: 0,
        isArchived: true,
      },
    ],
  });
  for (let i = 0; i < 8; i++) {
    const accountId = "shop" + i;
    await p.platformAccount.create({
      data: {
        id: accountId,
        businessId,
        platform: i < 4 ? "SHOPEE" : "TIKTOK_SHOP",
        label: accountId,
      },
    });
    await p.productMapping.create({
      data: {
        accountId,
        channelSku: "model" + i,
        sellerSku: i < 4 ? "000123" : "MAX-KS",
        variantAttributes: "Merah, XL",
        updatedAt: new Date(),
      },
    });
  }
  const listings = (await p.productMapping.findMany()).map(
    ({ id, variantId, sellerSku, updatedAt }) => ({
      id,
      variantId,
      sellerSku,
      updatedAt: updatedAt.toISOString(),
    }),
  );
  const input = storeMappingSchema.parse({
    acknowledge: true,
    variantId: "v",
    sellerSku: null,
    listings,
  });
  const save = () => connectStoreListings(businessId, "operator", input);
  for (const change of [
    { sellerSku: "wrong" },
    { updatedAt: new Date(0).toISOString() },
  ]) {
    const original = input.listings[7];
    input.listings[7] = { ...original, ...change };
    await assert.rejects(save, /berubah/);
    assert.equal(
      await p.productMapping.count({ where: { variantId: "v" } }),
      0,
    );
    input.listings[7] = original;
  }
  assert.deepEqual(await save(), { updated: 8 });
  assert.equal(
    (await p.productVariant.findUniqueOrThrow({ where: { id: "v" } })).stock,
    12,
  );
  for (const q of ["000123", "merah", "XL", "Junior", "model7"]) {
    const result = await listProducts({ businessId, q });
    assert.equal(result.total, 1, q);
    const [v] = result.products[0].variants as {
      attributes: string[];
      mappings: { variantAttributes: string }[];
    }[];
    assert.deepEqual(v.attributes, ["Merah, XL"]);
    assert.equal(v.mappings.length, 8);
    assert.ok(v.mappings.every((m) => m.variantAttributes === "Merah, XL"));
  }
  assert.equal((await listProducts({ businessId, q: "archived" })).total, 0);
  console.log("PASS product connect");
} finally {
  await p.$disconnect();
  db.cleanup();
}
