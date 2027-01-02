import assert from "node:assert/strict";
import { setupTestDb } from "./lib/test-db";
const db = setupTestDb("sku_split");
const { prisma: p } = await import("../lib/db/prisma");
const { splitSku, snapshot } = await import("../lib/services/sku-split.service");
const { getSkuGroupingPreview } = await import("../lib/services/central-sku-color.service");
const { findMasterSku } = await import("../lib/services/master-sku.service");
const { suggestListing } = await import("../lib/services/central-sku-color.policy");
const businessId = "split-biz", productId = "split-prod", variantId = "shared", sellerSku = "MAX-KS";
try {
  await p.business.create({ data: { id: businessId, name: "Split" } });
  await p.user.create({ data: { id: "actor", username: "tester", passwordHash: "fixture" } });
  await p.inventoryWarehouse.create({ data: { id: "wh", businessId, name: "Utama", isDefault: true } });
  await p.masterProduct.create({ data: { businessId, id: productId, name: "Kaos Kaki", productVariant: {
    create: { id: variantId, sku: sellerSku, stock: 5716, safetyStock: 4 }
  } } });
  await p.variantWarehouseStock.upsert({ where: { variantId_warehouseId: { variantId, warehouseId: "wh" } },
    create: { variantId, warehouseId: "wh", stock: 5716, safetyStock: 4 }, update: { stock: 5716, safetyStock: 4 } });
  await p.masterSkuKey.create({ data: { businessId, sellerSku, variantId } });
  for (let i=0;i<4;i++) await p.platformAccount.create({ data: { businessId, id: "a"+i, platform: "SHOPEE", stockPushEnabled: false, label: "Toko "+i, externalShopId: "990"+i } });
  const labels = ["Turkis, Anak", "Turkis, Dewasa", "Biru Muda, Anak", "Biru Muda, Dewasa"];
  await p.productMapping.createMany({ data: Array.from({length:108},(_,i)=>({
    id: "m"+i, accountId: "a"+(i%4), channelSku: "channel"+i, variantId, sellerSku,
    variantAttributes: labels[Math.floor(i/4)%4], updatedAt: new Date()
  })) });
  const preview = (await getSkuGroupingPreview(p,businessId,productId))!;
  const choices = preview.variants[0].mappings.map(m=>{
    const c = suggestListing(m);
    assert.notEqual(c.segment,"unknown");
    return {...c, segment: c.segment as "anak"|"dewasa"};
  });
  const amounts = ["turkis-anak","turkis","biru-muda-anak","biru-muda"].map(s=>({sku:sellerSku+"-"+s, stock:1429, safety:1}));
  const data = {action:"split" as const,confirmed:true as const,productId,base:sellerSku,choices,amounts,snapshot:snapshot(preview)};
  const save = (input: typeof data) => splitSku(businessId,"actor",input);
  await assert.rejects(splitSku("foreign","actor",data));
  await assert.rejects(save({...data,choices:choices.slice(1)}));
  await assert.rejects(save({...data,amounts:amounts.map(a=>({...a, stock:5716}))}));
  await assert.rejects(save({...data,snapshot:"bad"}));
  await assert.rejects(splitSku(businessId,"missing-user",data));
  assert.equal(await p.productVariant.count({where:{masterProductId:productId}}),1);
  assert.equal(await p.productMapping.count({where:{variantId}}),108);
  await p.inventorySetting.create({ data: { id: businessId, businessId, stockBaselineReady: false } });
  await p.syncJob.create({ data: { variantId, accountId: "a0", channelSku: "channel4", newSellable: 5712 } });
  const results = await Promise.allSettled([save(data),save(data)]);
  if (!results.some(r=>r.status==="fulfilled")) throw (results[0] as PromiseRejectedResult).reason;
  assert.equal(results.filter(r=>r.status==="fulfilled").length,1);
  const rows = await p.productVariant.findMany({where:{masterProductId:productId,isArchived:false},include:{warehouseStock:true,productMapping:true}});
  assert.equal(await p.syncJob.count({where:{variantId,status:"PENDING"}}),0);
  assert.equal(rows.length,4);
  assert.equal(rows.reduce((n,r)=>n+r.stock,0),5716);
  assert.equal(rows.reduce((n,r)=>n+r.warehouseStock[0].stock,0),5716);
  assert.equal(rows.reduce((n,r)=>n+r.safetyStock,0),4);
  assert.equal(rows.flatMap(r=>r.productMapping).length,108);
  for (const r of rows) {
    assert.equal(new Set(r.productMapping.map(m=>m.accountId)).size,4);
    for (const m of r.productMapping) {
      assert.equal(m.sellerSku,sellerSku);
      assert.equal(r.sku,amounts[labels.indexOf(m.variantAttributes!)].sku);
    }
  }
  assert.equal((await p.$transaction(tx=>findMasterSku(tx,businessId,sellerSku))).ambiguous,true);
  const events = await p.stockOutbox.findMany({where:{businessId,status:"PENDING",variantId:{in:rows.map(r=>r.id)}}});
  assert.deepEqual(events.map(e=>e.variantId).sort(),rows.map(r=>r.id).sort());
  assert.equal(await p.productMapping.count({where:{variantId}}),0);
  assert.equal((await p.stockLedger.aggregate({where:{reason:"SKU_SPLIT"},_sum:{changeQty:true}}))._sum.changeQty,0);
  const { drainStockOutbox } = await import("../lib/services/stock-outbox.service");
  await drainStockOutbox(100,businessId);
  assert.equal(await p.syncJob.count({where:{variantId:{in:rows.map(r=>r.id)},newSellable:1428}}),108);
  const { deductStockForOrder } = await import("../lib/services/central-stock.service");
  const selected = await p.productMapping.findUniqueOrThrow({where:{accountId_channelSku:{accountId:"a0",channelSku:"channel4"}}});
  await p.order.create({data:{id:"sale",orderNo:"demo",status:"AWAITING_SHIPMENT",accountId:"a0",updatedAt:new Date(),
    items:{create:{id:"line",channelSku:selected.channelSku,variantId:selected.variantId,qty:2}}}});
  assert.equal((await deductStockForOrder("sale")).ok,true);
  assert.equal((await deductStockForOrder("sale")).already,true);
  for (const r of rows) {
    const current = await p.productVariant.findUniqueOrThrow({where:{id:r.id},include:{warehouseStock:true}});
    const after = r.sku==="MAX-KS-turkis"?1427:1429;
    assert.equal(current.stock,after);
    assert.equal(current.warehouseStock[0].stock,after);
  }
  console.log("PASS penjualan 2 Turkis Dewasa, varian lain tetap, order ulang idempoten");
  console.log("PASS 108 listing, 4 toko, total 5716, rollback, konkurensi & SKU bersama");
} finally { await p.$disconnect(); db.cleanup(); }
