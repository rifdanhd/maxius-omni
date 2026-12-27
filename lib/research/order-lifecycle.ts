import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { assertResearchDatabase, RESEARCH_BUSINESS_ID } from "./config";
import { STOCK_REASONS } from "@/lib/services/central-stock.service";

// This service is deliberately scoped to the research business and the local
// database guard. No provider clients or production dispatch are used.
export type DemoOrderEvent = "REPLAY" | "SHIP" | "CANCEL" | "RETURN_REQUEST" | "RETURN_RECEIVE";
type OrderInput = { requestId: string; accountId: string; variantId: string; qty: number; userId: string };
type Snapshot = { stock: number; safetyStock: number; version: number; sku: string };
type Tx = Prisma.TransactionClient;

async function snapshot(tx: Tx, variantId: string): Promise<Snapshot> {
  const v = await tx.productVariant.findFirst({ where: { id: variantId, masterProduct: { businessId: RESEARCH_BUSINESS_ID } }, select: { stock: true, safetyStock: true, version: true, sku: true } });
  if (!v) throw new Error("Varian demo tidak ditemukan.");
  return v;
}

// Ledger trigger creates the durable outbox in the same transaction.
// The version trigger increments on a stock change; assert it instead of
// incrementing twice or merely assuming OCC succeeded.
async function move(tx: Tx, variantId: string, delta: number, reason: string, referenceId: string, accountId: string | null, userId: string, note: string, orderId?: string) {
  if (orderId && reason === STOCK_REASONS.ORDER) await tx.$queryRaw`SELECT set_config('maxius.stock_order_id', ${orderId}, true)`;
  if (orderId && reason === STOCK_REASONS.ORDER_CANCELLED) await tx.$queryRaw`SELECT set_config('maxius.restore_order_id', ${orderId}, true)`;
  for (let attempt = 0; attempt < 4; attempt++) {
    const before = await snapshot(tx, variantId);
    if (delta < 0 && before.stock - before.safetyStock < -delta) return { applied: false as const, before, after: before, attempts: attempt + 1 };
    const updated = await tx.productVariant.updateMany({
      where: { id: variantId, version: before.version, safetyStock: before.safetyStock, ...(delta < 0 ? { stock: { gte: -delta + before.safetyStock } } : {}) },
      data: { stock: { increment: delta } },
    });
    if (!updated.count) continue;
    const after = await snapshot(tx, variantId);
    if (after.stock !== before.stock + delta || after.version !== before.version + 1) throw new Error("Invarian saldo/version tidak terpenuhi; transaksi dibatalkan.");
    const ledger = await tx.stockLedger.create({ data: { id: randomUUID(), variantId, changeQty: delta, reason, referenceId, stockAfter: after.stock, accountId, userId, note } });
    return { applied: true as const, before, after, ledgerId: ledger.id, attempts: attempt + 1 };
  }
  throw new Error("Konflik versi: empat percobaan OCC tidak berhasil.");
}

export async function createDemoOrder(input: OrderInput) {
  assertResearchDatabase();
  const { requestId, accountId, variantId, qty, userId } = input;
  if (!/^[a-f0-9-]{36}(?:-\d{1,2})?$/.test(requestId) || !Number.isSafeInteger(qty) || qty < 1 || qty > 10000) throw new Error("Identitas atau jumlah pesanan tidak valid.");
  const id = "research-manual-" + requestId;
  try {
    return await prisma.$transaction(async tx => {
      const mapping = await tx.productMapping.findFirst({ where: { variantId, accountId, account: { businessId: RESEARCH_BUSINESS_ID }, variant: { masterProduct: { businessId: RESEARCH_BUSINESS_ID } } }, select: { channelSku: true } });
      if (!mapping) throw new Error("SKU belum dipetakan ke akun demo yang dipilih.");
      await tx.order.create({ data: { id, orderNo: "DEMO-" + requestId, status: "AWAITING_SHIPMENT", accountId, items: { create: { id: id + "-item", variantId, channelSku: mapping.channelSku, qty } } } });
      const result = await move(tx, variantId, -qty, STOCK_REASONS.ORDER, id, accountId, userId, "Alokasi pesanan demo", id);
      const status = result.applied ? "AWAITING_SHIPMENT" : "ALLOCATION_REJECTED";
      if (!result.applied) await tx.order.update({ where: { id }, data: { status } });
      return { orderId: id, status, duplicate: false, ...result };
    }, { timeout: 20000 });
  } catch (error) {
    // Duplicate stable order IDs cause the entire competing transaction to
    // roll back. Treat only identical input as a legitimate replay.
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
    const order = await prisma.order.findFirst({ where: { id, account: { businessId: RESEARCH_BUSINESS_ID } }, include: { items: true } });
    if (!order || order.accountId !== accountId || order.items.length !== 1 || order.items[0].variantId !== variantId || order.items[0].qty !== qty) throw new Error("Identitas pesanan telah digunakan dengan masukan berbeda.");
    const current = await snapshot(prisma, variantId);
    return { orderId: id, status: order.status, duplicate: true, applied: false as const, before: current, after: current, attempts: 0 };
  }
}

export async function transitionDemoOrder(orderId: string, event: DemoOrderEvent, userId: string) {
  assertResearchDatabase();
  return prisma.$transaction(async tx => {
    // Lock the order state first; ship, cancellation and return cannot race
    // each other into an invalid transition or refund an unallocated order.
    const locks = await tx.$queryRaw<{ id: string }[]>`SELECT o."id" FROM "Order" o JOIN "PlatformAccount" a ON a."id"=o."accountId" WHERE o."id"=${orderId} AND a."businessId"=${RESEARCH_BUSINESS_ID} FOR UPDATE OF o`;
    if (locks.length !== 1) throw new Error("Pesanan demo tidak ditemukan.");
    const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: true } });
    if (order.items.length !== 1 || !order.items[0].variantId || order.importOnly) throw new Error("Hanya pesanan demo satu SKU yang didukung.");
    const item = order.items[0];
    const variantId = item.variantId!;
    let before = await snapshot(tx, variantId);
    const allocated = await tx.stockLedger.findUnique({ where: { reason_referenceId_variantId: { reason: STOCK_REASONS.ORDER, referenceId: order.id, variantId } } });
    let status = order.status;
    let duplicate = false;
    let ledgerId: string | undefined;
    if (event === "REPLAY") {
      // A replay of the allocation notification is safe only for a known
      // decision. Neither shipped nor canceled orders are allocated again.
      if (!allocated && status !== "ALLOCATION_REJECTED") throw new Error("Keputusan alokasi tidak tersedia.");
      duplicate = true;
    } else if (!allocated) {
      throw new Error("Pesanan tidak mempunyai alokasi yang sah.");
    } else if (event === "SHIP") {
      if (["IN_TRANSIT", "RETURN_REQUESTED", "RETURNED"].includes(status)) duplicate = true;
      else if (status === "AWAITING_SHIPMENT") status = "IN_TRANSIT";
      else throw new Error("Status pesanan tidak memungkinkan pengiriman.");
    } else if (event === "CANCEL") {
      if (status === "CANCELLED") duplicate = true;
      else if (status === "AWAITING_SHIPMENT") {
        const movement = await move(tx, variantId, -allocated.changeQty, STOCK_REASONS.ORDER_CANCELLED, order.id, order.accountId, userId, "Pembatalan sah sebelum pengiriman", order.id);
        if (!movement.applied) throw new Error("Pengembalian alokasi gagal.");
        ledgerId = movement.ledgerId;
        before = movement.before;
        status = "CANCELLED";
      } else throw new Error("Pesanan yang sudah dikirim tidak boleh dibatalkan untuk memulihkan stok.");
    } else if (event === "RETURN_REQUEST") {
      if (["RETURN_REQUESTED", "RETURNED"].includes(status)) duplicate = true;
      else if (status === "IN_TRANSIT") {
        await tx.returnRequest.create({ data: { id: "research-return-" + order.id, accountId: order.accountId, externalReturnId: "research-return-" + order.id, orderId: order.id, status: "REQUESTED", rawStatus: "REQUESTED", returnItem: { create: { id: "research-return-item-" + order.id, channelSku: item.channelSku, qty: item.qty, variantId } } } });
        status = "RETURN_REQUESTED";
      } else throw new Error("Retur hanya untuk pesanan yang sudah dikirim.");
    } else if (event === "RETURN_RECEIVE") {
      if (status === "RETURNED") duplicate = true;
      else if (status === "RETURN_REQUESTED") {
        const ret = await tx.returnRequest.findUniqueOrThrow({ where: { id: "research-return-" + order.id }, include: { returnItem: true } });
        const returned = ret.returnItem[0];
        if (ret.returnItem.length !== 1 || !returned || returned.restockedAt || returned.qty !== item.qty || returned.variantId !== variantId) throw new Error("Data retur tidak valid.");
        const movement = await move(tx, variantId, returned.qty, STOCK_REASONS.RETURN_RESTOCK, returned.id, order.accountId, userId, "Retur demo diterima dan terverifikasi layak jual");
        if (!movement.applied) throw new Error("Restock retur gagal.");
        ledgerId = movement.ledgerId;
        before = movement.before;
        await tx.returnItem.update({ where: { id: returned.id }, data: { restockedAt: new Date(), restockLedgerId: ledgerId } });
        await tx.returnRequest.update({ where: { id: ret.id }, data: { status: "VERIFIED_RECEIVED", rawStatus: "VERIFIED_RECEIVED", statusChangedAt: new Date() } });
        status = "RETURNED";
      } else throw new Error("Ajukan retur sebelum mengonfirmasi penerimaan barang.");
    }
    if (status !== order.status) await tx.order.update({ where: { id: order.id }, data: { status } });
    const after = await snapshot(tx, variantId);
    return { orderId, event, status, duplicate, before, after, ledgerId };
  }, { timeout: 20000 });
}

export async function setDemoSafetyStock(variantId: string, value: number, userId: string, referenceId: string, note: string) {
  assertResearchDatabase();
  if (!Number.isSafeInteger(value) || value < 0 || value > 1000000 || !note.trim()) throw new Error("Stok pengaman atau alasan tidak valid.");
  return prisma.$transaction(async tx => {
    const locked = await tx.$queryRaw<{id:string}[]>`SELECT v."id" FROM "ProductVariant" v JOIN "MasterProduct" p ON p."id"=v."masterProductId" WHERE v."id"=${variantId} AND p."businessId"=${RESEARCH_BUSINESS_ID} FOR UPDATE OF v`;
    if (!locked.length) throw new Error("Varian demo tidak ditemukan.");
    const before = await snapshot(tx, variantId);
    const prior = await tx.stockLedger.findUnique({ where: { reason_referenceId_variantId: { reason: STOCK_REASONS.SAFETY_STOCK_CHANGE, referenceId, variantId } } });
    if (prior) return { before, after: before, duplicate: true };
    if (value > before.stock) throw new Error("Stok pengaman tidak boleh melebihi saldo saat ini.");
    await tx.productVariant.update({ where: { id: variantId }, data: { safetyStock: value } });
    const after = await snapshot(tx, variantId);
    await tx.stockLedger.create({ data: { id: randomUUID(), variantId, changeQty: 0, stockAfter: after.stock, reason: STOCK_REASONS.SAFETY_STOCK_CHANGE, referenceId, userId, note: note.trim() + " (" + before.safetyStock + " → " + value + ")" } });
    return { before, after, duplicate: false };
  });
}

/** Manual adjustment from a reviewed snapshot. Never silently retries a stale form. */
export async function adjustDemoStock(input: { variantId: string; qty: number; direction: "IN" | "OUT"; note: string; requestId: string; expectedVersion: number; userId: string }) {
  assertResearchDatabase();
  const { variantId, qty, direction, requestId, expectedVersion, userId } = input;
  const note = input.note.trim();
  if (!Number.isSafeInteger(qty) || qty < 1 || qty > 10000 || !["IN","OUT"].includes(direction) || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0 || !note || note.length > 250 || !/^[0-9a-f-]{36}$/.test(requestId)) throw new Error("Input penyesuaian tidak valid.");
  const delta = direction === "IN" ? qty : -qty;
  const referenceId = "manual:" + requestId;
  const reason = direction === "IN" ? STOCK_REASONS.STOCK_IN : STOCK_REASONS.STOCK_OUT;
  const ledgerNote = "Penyesuaian demo — " + note;
  return prisma.$transaction(async tx => {
    // Serialize duplicate submissions across both movement directions.
    const locked = await tx.$queryRaw<{id:string}[]>`SELECT v."id" FROM "ProductVariant" v JOIN "MasterProduct" p ON p."id"=v."masterProductId" WHERE v."id"=${variantId} AND p."businessId"=${RESEARCH_BUSINESS_ID} AND p."id" LIKE 'research-product-%' FOR UPDATE OF v`;
    if (locked.length !== 1) throw new Error("Varian demo tidak ditemukan.");
    const before = await snapshot(tx, variantId);
    const prior = await tx.stockLedger.findFirst({where:{variantId,referenceId,reason:{in:[STOCK_REASONS.STOCK_IN,STOCK_REASONS.STOCK_OUT]}}});
    if (prior) {
      if (prior.changeQty !== delta || prior.note !== ledgerNote || prior.userId !== userId) return { ok:false as const, code:"REQUEST_MISMATCH", error:"Identitas permintaan telah digunakan dengan masukan berbeda." };
      return { ok:true as const, duplicate:true, before, after:before, ledgerId:prior.id, referenceId, note, sku:before.sku };
    }
    if (before.version !== expectedVersion) return { ok:false as const, code:"VERSION_CONFLICT", error:"Konflik versi: saldo telah berubah. Periksa saldo terbaru, lalu konfirmasi kembali." };
    if (delta < 0 && before.stock - before.safetyStock < qty) return { ok:false as const, code:"INSUFFICIENT_STOCK", error:"Stok tersedia tidak mencukupi." };
    const movement = await move(tx,variantId,delta,reason,referenceId,null,userId,ledgerNote);
    if (!movement.applied) return { ok:false as const, code:"INSUFFICIENT_STOCK", error:"Stok tersedia tidak mencukupi." };
    return { ok:true as const, duplicate:false, before:movement.before, after:movement.after, ledgerId:movement.ledgerId, referenceId, note, sku:before.sku };
  },{timeout:20000});
}
