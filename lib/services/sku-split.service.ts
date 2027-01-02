import { randomUUID, createHash } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { SKU_PART, validateSplit } from "./central-sku-color.policy";
import { lockSellerSkus } from "./master-sku.service";
import { getSkuGroupingPreview, SkuGroupingConflict, type SkuGroupingPreview } from "./central-sku-color.service";

const code = z.string().max(200).regex(SKU_PART);
const qty = z.number().int().nonnegative().max(2147483647);
export const splitSchema = z.object({
  action: z.literal("split"), confirmed: z.literal(true),
  productId: z.string().min(1).max(200), snapshot: z.string().length(64), base: code,
  choices: z.array(z.object({ id: z.string().min(1).max(200), color: code,
    segment: z.enum(["anak", "dewasa"]) }).strict()).min(2).max(3000),
  amounts: z.array(z.object({ sku: code, stock: qty, safety: qty }).strict()).min(2).max(200),
}).strict();

export function snapshot(preview: SkuGroupingPreview) {
  return createHash("sha256").update(JSON.stringify(preview.variants.map(v => [
    v.id, v.version, v.sku, v.stock, v.warehouseStock, v.safetyStock,
    v.mappings.map(m => [m.id, m.channelSku, m.sellerSku, m.variantAttributes, m.store]).sort()
  ]))).digest("hex");
}

function conflict(message: string): never { throw new SkuGroupingConflict(message); }
const stale = "Data berubah. Tutup dialog dan muat ulang produk sebelum mencoba lagi.";

export async function splitSku(businessId: string, userId: string, input: z.infer<typeof splitSchema>) {
  return prisma.$transaction(async tx => {
    const { productId, amounts, choices, base } = input;
    const codes = amounts.map(a => a.sku);
    const first = await getSkuGroupingPreview(tx, businessId, productId);
    if (!first || first.variants.length !== 1 || snapshot(first) !== input.snapshot) return conflict(stale);
    const source = first.variants[0];
    const seller = source.mappings[0]?.sellerSku;
    if (!seller?.trim() || source.mappings.some(m => m.sellerSku !== seller))
      return conflict("Gunakan pemisahan ini untuk listing dengan satu SKU penjual.");
    await lockSellerSkus(tx, businessId, [productId, seller, source.sku, ...codes, ...codes.map(c => c.toUpperCase())]);
    let groups: Map<string, string[]>;
    try { groups = validateSplit(source, base, choices, amounts); }
    catch (e) { return conflict(e instanceof Error ? e.message : "Periksa pembagian stok."); }

    const variantId = source.id;
    const row = await tx.productVariant.findFirst({
      where: { id: variantId, isArchived: false, masterProductId: productId, masterProduct: { businessId } },
      include: { warehouseStock: { include: { warehouse: true } }, skuKeys: true,
        productMapping: { select: { accountId: true, account: { select: { businessId: true } } } } }
    });
    if (!row || row.productMapping.some(m => m.account.businessId !== businessId) ||
        row.skuKeys.some(k => k.businessId !== businessId)) return conflict(stale);
    await lockSellerSkus(tx, businessId, row.skuKeys.map(k => k.sellerSku));
    const wh = row.warehouseStock[0];
    if (row.warehouseStock.length > 1 || (wh && (wh.warehouse.businessId !== businessId ||
        wh.stock !== row.stock || wh.safetyStock !== row.safetyStock)))
      return conflict("Periksa saldo dan cadangan per gudang. Pemisahan ini hanya untuk satu gudang dengan saldo cocok.");
    const warehouse = wh?.warehouse ?? await tx.inventoryWarehouse.findFirst({ where: { businessId, isDefault: true } });
    if (!warehouse || (!wh && await tx.inventoryWarehouse.count({ where: { businessId } }) !== 1))
      return conflict("Tentukan gudang sumber di inventori dahulu.");
    if (await tx.productVariant.findFirst({ where: {
      masterProduct: { businessId }, sku: { in: codes, mode: "insensitive" }
    } }) || await tx.masterSkuKey.findFirst({ where: { businessId, sellerSku: { in: codes, mode: "insensitive" } } }) ||
      await tx.productMapping.findFirst({ where: { account: { businessId }, sellerSku: { in: codes, mode: "insensitive" } } }))
      return conflict("SKU tujuan sudah dipakai. Periksa kode dasar atau nama warna.");
    const key = await tx.masterSkuKey.findUnique({ where: { businessId_sellerSku: { businessId, sellerSku: seller } } });
    if (key?.variantId && key.variantId !== variantId) return conflict("SKU penjual terhubung ke produk lain.");
    if (await tx.bundleItem.count({ where: { componentVariantId: variantId } }) ||
        await tx.stockOpnameItem.count({ where: { variantId, opname: { finalizedAt: null, cancelledAt: null } } }) ||
        await tx.orderItem.count({ where: { variantId, order: { status: { notIn: ["COMPLETED", "CANCELLED", "CANCELED", "DELIVERED"] } } } }) ||
        await tx.returnItem.count({ where: { variantId, restockedAt: null } }))
      return conflict("Periksa bundel, pesanan, retur atau opname yang masih terkait sebelum memisahkan.");
    // Supersede unsent targets only while the entire brand is held.
    // Serializable isolation aborts a split racing a worker claim.
    const settings = await tx.inventorySetting.findUnique({ where: { businessId } });
    if (await tx.syncJob.count({ where: { variantId, status: { in: ["PROCESSING", "RUNNING", "RETRY"] } } }))
      return conflict("Sinkronisasi stok masih berjalan. Tunggu hingga selesai lalu coba lagi.");
    const queued = await tx.syncJob.count({ where: { variantId, status: "PENDING" } });
    const events = await tx.stockOutbox.count({ where: { businessId, variantId, status: "PENDING" } });
    if (settings?.stockBaselineReady && (queued || events))
      return conflict("Tunggu antrean selesai atau tahan sinkronisasi stok sebelum memisahkan SKU.");
    if (queued) await tx.syncJob.deleteMany({ where: { variantId, status: "PENDING" } });
    if (events) await tx.stockOutbox.updateMany({ where: { businessId, variantId, status: "PENDING" },
      data: { status: "DONE", handledAt: new Date() } });

    const referenceId = randomUUID();
    const warehouseId = warehouse.id;
    const ledger = { referenceId, warehouseId, userId, reason: "SKU_SPLIT" };
    const retired = await tx.productVariant.updateMany({ where: { id: variantId, version: source.version,
      stock: source.stock, isArchived: false }, data: { isArchived: true, stock: 0, safetyStock: 0, version: { increment: 1 } } });
    if (retired.count !== 1) return conflict(stale);
    if (wh) await tx.variantWarehouseStock.update({ where: { variantId_warehouseId: { variantId, warehouseId } },
      data: { stock: 0, safetyStock: 0 } });
    await tx.stockLedger.create({ data: { ...ledger, id: randomUUID(), variantId, changeQty: -row.stock, stockAfter: 0 } });
    // A split reallocates a recorded balance, not a new physical count.
    await tx.inventorySetting.updateMany({ where: { businessId }, data: { stockBaselineReady: false } });
    const destinations = [];
    for (const { sku, stock, safety } of amounts) {
      const ids = groups.get(sku)!;
      const item = choices.find(c => c.id === ids[0])!;
      const target = await tx.productVariant.create({ data: {
        masterProductId: productId, sku, name: item.color + ", " + item.segment,
        stock, safetyStock: safety, price: row.price, priceUpdatedAt: row.priceUpdatedAt,
        minStock: row.minStock, notifyEmail: row.notifyEmail,
      } });
      await tx.variantWarehouseStock.upsert({ where: { variantId_warehouseId: { variantId: target.id, warehouseId } },
        create: { variantId: target.id, warehouseId, stock, safetyStock: safety }, update: { stock, safetyStock: safety } });
      const moved = await tx.productMapping.updateMany({ where: { id: { in: ids }, variantId,
        account: { businessId }, sellerSku: seller }, data: { variantId: target.id, origin: "manual", updatedAt: new Date() } });
      if (moved.count !== ids.length) return conflict(stale);
      destinations.push({ sku, id: target.id, stock, safety, mappings: ids });
      await tx.stockLedger.create({ data: { ...ledger, id: randomUUID(), variantId: target.id, changeQty: stock, stockAfter: stock } });
      // The ledger trigger already queues the new balance. Never enqueue it twice.
      if (!await tx.stockOutbox.count({ where: { businessId, variantId: target.id, status: "PENDING" } }))
        await tx.stockOutbox.create({ data: { id: randomUUID(), eventKey: referenceId + ":" + target.id, businessId, variantId: target.id } });
    }
    // Detach every seller-SKU key bound to the retired variant (including
    // legacy aliases whose seller SKU differs from the listings) so sync or
    // auto-link cannot resurrect the archived source variant.
    const detachedKeys = await tx.masterSkuKey.updateMany({ where: { businessId, variantId }, data: { variantId: null } });
    await tx.masterSkuKey.upsert({ where: { businessId_sellerSku: { businessId, sellerSku: seller } },
      create: { businessId, sellerSku: seller, variantId: null }, update: { variantId: null } });
    await tx.syncLog.create({ data: { id: referenceId, accountId: row.productMapping[0].accountId,
      direction: "internal", kind: "central_sku_split", status: "SUCCESS", message: "Pemisahan SKU " + source.sku,
      payload: JSON.stringify({ userId, variantId, warehouseId, productId, destinations, supersededJobs: queued, supersededEvents: events, detachedKeys: detachedKeys.count }) } });
    return { updated: destinations.length, referenceId };
  }, { isolationLevel: "Serializable", timeout: 30000 });
}
