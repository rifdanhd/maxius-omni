import { Prisma } from "@prisma/client";
import crypto from "crypto";
import { prisma } from "@/lib/db/prisma";
import { enqueueSyncJobs, processDueSyncJobs } from "@/lib/services/sync-job.service";
import {
  buildDeductPlan,
  insufficientStockMessage,
  isDeduplicationFailure,
  type DeductPlanEntry,
} from "@/lib/services/stock-guard.policy";
import { effectiveStock } from "@/lib/services/stock-level.policy";

export {
  effectiveStock,
  resolveMinStock,
  isLowStock,
  stockLevel,
} from "@/lib/services/stock-level.policy";
export type { StockLevel } from "@/lib/services/stock-level.policy";

/**
 * Central stock (stok gudang bersama).
 *
 * Barang fisik direpresentasikan oleh ProductVariant (sku_master); listing di
 * tiap toko/platform dihubungkan lewat ProductMapping (sku_mapping) yang bisa
 * di-repoint (ubah variantId) kapan saja tanpa migrasi data. ProductVariant.
 * stock adalah satu-satunya sumber kebenaran stok — tidak ada stok paralel.
 * Setiap perubahan dicatat di StockLedger (audit trail).
 */

export const STOCK_REASONS = {
  ORDER: "ORDER",
  ORDER_CANCELLED: "ORDER_CANCELLED",
  ORDER_REFUNDED: "ORDER_REFUNDED",
  SALE: "SALE",
  // Barang masuk (restock fisik). Dipakai endpoint /api/inventory/stock-in.
  // Data lama yang tercatat MANUAL_ADJUSTMENT dibiarkan historis.
  STOCK_IN: "STOCK_IN",
  INITIAL_STOCK: "INITIAL_STOCK",
  STOCK_OUT: "STOCK_OUT",
  MANUAL_ADJUSTMENT: "MANUAL_ADJUSTMENT",
  SYNC_CORRECTION: "SYNC_CORRECTION",
  STOCK_OPNAME: "STOCK_OPNAME",
  INIT: "INIT",
  // Perubahan buffer cadangan (tidak menyentuh stok fisik maupun angka tayang
  // secara langsung — angka tayang berubah lewat push effectiveStock).
  // changeQty selalu 0, stockAfter = stok fisik saat perubahan.
  SAFETY_STOCK_CHANGE: "SAFETY_STOCK_CHANGE",
  // Barang retur diterima kembali di gudang (konfirmasi manual admin dari
  // halaman Kelola Pengembalian). referenceId = ReturnItem.id.
  RETURN_RESTOCK: "RETURN_RESTOCK",
} as const;
export type StockReason = (typeof STOCK_REASONS)[keyof typeof STOCK_REASONS];

export type ManualStockMovement = {
  variantId: string;
  direction: "IN" | "OUT";
  qty: number;
  reasonLabel: string;
  note?: string | null;
  requestId: string;
  userId?: string | null;
};

/**
 * Gerakan stok fisik manual dengan kunci permintaan untuk retry aman.
 * Baris varian dikunci sebelum cek ledger dan mutasi, sehingga dua request
 * bersamaan tidak dapat membuat stok keluar menjadi negatif atau mencatat
 * requestId yang sama dua kali.
 */
export async function recordManualStockMovement(
  params: ManualStockMovement
): Promise<{
  ok: boolean;
  already?: boolean;
  reason?: string;
  changeQty?: number;
  stockAfter?: number;
}> {
  if (!Number.isInteger(params.qty) || params.qty <= 0) {
    return { ok: false, reason: "Jumlah harus berupa angka bulat lebih dari 0." };
  }

  const ledgerReason =
    params.direction === "IN" ? STOCK_REASONS.STOCK_IN : STOCK_REASONS.STOCK_OUT;
  const referenceId = `manual:${params.requestId}`;
  let changed = false;

  const result = await prisma.$transaction(async (tx) => {
    const [variant] = await tx.$queryRaw<{ id: string; sku: string; stock: number }[]>`
      SELECT "id", "sku", "stock" FROM "ProductVariant"
      WHERE "id" = ${params.variantId} FOR UPDATE
    `;
    if (!variant) return { ok: false, reason: "Varian tidak ditemukan." };

    const previous = await tx.stockLedger.findFirst({
      where: {
        variantId: params.variantId,
        referenceId,
        reason: { in: [STOCK_REASONS.STOCK_IN, STOCK_REASONS.STOCK_OUT] },
      },
      select: { changeQty: true, stockAfter: true },
    });
    if (previous) {
      return {
        ok: true,
        already: true,
        changeQty: previous.changeQty,
        stockAfter: previous.stockAfter,
      };
    }

    if (params.direction === "OUT" && variant.stock < params.qty) {
      return {
        ok: false,
        reason: `Stok fisik ${variant.sku} hanya ${variant.stock}; jumlah keluar ${params.qty}.`,
      };
    }

    const changeQty = params.direction === "IN" ? params.qty : -params.qty;
    const stockAfter = variant.stock + changeQty;
    await tx.productVariant.update({
      where: { id: variant.id },
      data:
        changeQty > 0
          ? { stock: { increment: changeQty } }
          : { stock: { decrement: Math.abs(changeQty) } },
    });
    await tx.stockLedger.create({
      data: {
        id: crypto.randomUUID(),
        variantId: variant.id,
        changeQty,
        reason: ledgerReason,
        referenceId,
        note: params.note?.trim()
          ? `${params.reasonLabel.trim()} — ${params.note.trim()}`
          : params.reasonLabel.trim(),
        stockAfter,
        accountId: null,
        userId: params.userId ?? null,
      },
    });
    changed = true;
    return { ok: true, changeQty, stockAfter };
  });

  if (changed) {
    pushVariantStockToOthers(params.variantId, null).catch((error) =>
      console.error(`[CentralStock] push error varian ${params.variantId}:`, error)
    );
  }
  return result;
}

// Both states stop deductions. Only cancellation releases stock automatically.
export const CANCEL_STATUSES = new Set<string>(["CANCELLED", "REFUNDED"]);
export const ACTIVE_ORDER_STOCK_STATUSES = ["AWAITING_SHIPMENT", "AWAITING_COLLECTION", "PARTIALLY_SHIPPING", "IN_TRANSIT"];

export function cancelReasonForStatus(status: string): StockReason | null {
  return status === "CANCELLED" ? STOCK_REASONS.ORDER_CANCELLED : null;
}

// Preserve immutable ORDER entries. Later deductions use a deterministic
// cumulative suffix, protected by the same Order lock and ledger uniqueness.
function deltaPrefix(orderId: string) {
  return "delta:" + crypto.createHash("sha256").update(orderId).digest("hex") + ":";
}

export async function orderDebits(tx: Prisma.TransactionClient, orderId: string) {
  const rows = await tx.stockLedger.groupBy({
    by: ["variantId"], where: { reason: STOCK_REASONS.ORDER,
      OR: [{ referenceId: orderId }, { referenceId: { startsWith: deltaPrefix(orderId) } }] },
    _sum: { changeQty: true }, orderBy: { variantId: "asc" },
  });
  return new Map(rows.map(row => [row.variantId, -(row._sum.changeQty ?? 0)] as const));
}

/**
 * Debit ORDER suatu pesanan, dipetakan ke varian yang saat ini ditunjuk
 * mapping listing item tersebut. Setelah split, OrderItem lama masih menunjuk
 * varian sumber yang diarsipkan sedangkan ProductMapping listing sudah pindah
 * ke varian hasil split; pembatalan/retur harus mengembalikan stok ke varian
 * hasil split yang benar, bukan ke varian arsip.
 */
export async function orderDebitsForCurrentVariants(
  tx: Prisma.TransactionClient,
  orderId: string,
  accountId: string | null
) {
  const debits = await orderDebits(tx, orderId);
  if (debits.size === 0 || !accountId) return debits;
  const items = await tx.orderItem.findMany({
    where: { orderId, variantId: { not: null } },
    select: { channelSku: true, variantId: true, qty: true },
    orderBy: { id: "asc" },
  });
  if (items.length === 0) return debits;
  const mappings = await tx.productMapping.findMany({
    where: { accountId, channelSku: { in: [...new Set(items.map((item) => item.channelSku))] } },
    select: { channelSku: true, variantId: true },
  });
  const currentVariant = new Map(mappings.map((mapping) => [mapping.channelSku, mapping.variantId]));
  const remaining = new Map(debits);
  const remapped = new Map<string, number>();
  const add = (variantId: string, qty: number) => {
    if (qty > 0) remapped.set(variantId, (remapped.get(variantId) ?? 0) + qty);
  };
  for (const item of items) {
    const originalVariantId = item.variantId;
    if (!originalVariantId || item.qty <= 0) continue;
    const available = remaining.get(originalVariantId) ?? 0;
    if (available <= 0) continue;
    const moved = Math.min(available, item.qty);
    remaining.set(originalVariantId, available - moved);
    add(currentVariant.get(item.channelSku) ?? originalVariantId, moved);
  }
  for (const [variantId, qty] of remaining) add(variantId, qty);
  return remapped;
}

export async function returnedUnits(tx: Prisma.TransactionClient, orderId: string, variantId: string) {
  const result = await tx.returnItem.aggregate({
    where: { variantId, returnRequest: { orderId }, restockedAt: { not: null } },
    _sum: { qty: true },
  });
  return result._sum.qty ?? 0;
}

/**
 * lowStockSql — render SQL dari isLowStock() (stock-level.policy) untuk
 * $queryRaw: tersedia <= COALESCE(minStock, threshold produk).
 * Alias tabel tidak bisa di-bind sebagai parameter → divalidasi whitelist
 * identifier sebelum diinterpolasi. Kalau definisi isLowStock berubah,
 * fragmen ini WAJIB ikut berubah.
 */
const SQL_IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function lowStockSql(variantAlias = "pv", productAlias = "mp"): Prisma.Sql {
  if (!SQL_IDENT.test(variantAlias) || !SQL_IDENT.test(productAlias)) {
    throw new Error("lowStockSql: alias tabel tidak valid");
  }
  return Prisma.raw(
    `(${variantAlias}.stock - ${variantAlias}."safetyStock") <= ` +
      `COALESCE(${variantAlias}."minStock", ${productAlias}.threshold)`
  );
}

/**
 * pushVariantStockToOthers — setelah stok varian berubah, dorong angka stok
 * baru (setelah buffer safety) ke listing yang ter-mapping ke varian ini.
 * excludeAccountId = akun asal pemicu (dilewati); null = dorong ke SEMUA listing
 * (penyesuaian manual global). Paralel (Promise.allSettled di
 * syncStockToMarketplaces), gagal di satu toko tidak membatalkan yang lain;
 * hasilnya dicatat di SyncLog utk retry.
 *
 * PHASE A: sebelum dispatch, catat 1 SyncJob PENDING per target (coalesce ke
 * nilai terbaru). SyncJob = state machine yang bisa di-query ulang untuk
 * retry backoff; SyncLog tetap append-only history. Enqueue tidak pernah
 * melempar — mutasi central sudah commit dan tidak boleh gagal karenanya.
 * Worker mengklaim job dan menunggu hasil API aktual sebelum SUCCESS; tidak ada
 * jalur pengiriman kedua di luar klaim durable job.
 */
export async function pushVariantStockToOthers(
  variantId: string,
  excludeAccountId: string | null
): Promise<void> {
  const variant = await prisma.productVariant.findUnique({
    where: { id: variantId },
    select: {
      stock: true,
      safetyStock: true,
      masterProduct: { select: { businessId: true } },
      productMapping: { select: { accountId: true, channelSku: true, account: { select: { businessId: true } } } },
    },
  });
  if (!variant) return;

  const targets = variant.productMapping.filter((mapping) => mapping.account.businessId === variant.masterProduct.businessId && mapping.accountId !== excludeAccountId);
  if (targets.length === 0) return;

  const newStock = effectiveStock(variant.stock, variant.safetyStock);
  await enqueueSyncJobs(variantId, targets, newStock);
  await processDueSyncJobs({ businessId: variant.masterProduct.businessId, variantId });
}

/**
 * deductStockForOrder — kurangi stok gudang bersama saat order masuk.
 *
 * - Hanya order yg sudah dibayar & menunggu dikirim (AWAITING_SHIPMENT) yg
 *   memotong stok; dipanggil dari webhook order status & sinkronisasi order.
 * - ANTI-OVERSELL (TUGAS 1): TIDAK lagi pola "baca stok → validasi → tulis"
 *   (rawan race: dua order bersamaan sama-sama lolos validasi). Pengurangan
 *   memakai SATU statement atomik per varian:
 *     UPDATE ProductVariant SET stock = stock - qty
 *     WHERE id = ? AND stock >= qty
 *   lalu cek count — count 0 = stok tidak cukup, TIDAK ADA baris berubah,
 *   seluruh transaksi di-throw (rollback semua varian) + SyncLog "skipped"
 *   supaya order DITINJAU MANUAL, bukan silent-fail.
 * - Idempotensi LEVEL DB: create StockLedger dijaga unique
 *   (reason, referenceId, variantId) — dua pemroses bersamaan utk order yang
 *   sama saling gugur (rollback), bukan double-deduct.
 * - Line item yang belum di-mapping (variantId null) otomatis dilewati:
 *   behaviour lama tetap — tidak error/crash.
 * - Setelah dipotong, stok baru di-push ke toko lain (fire-and-forget).
 */
export async function deductStockForOrder(orderId: string): Promise<{
  ok: boolean;
  already?: boolean;
  reason?: string;
  deductions?: Array<{ variantId: string; changeQty: number; stockAfter: number }>;
}> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      orderNo: true,
      status: true,
      importOnly: true,
      accountId: true,
      items: {
        where: { variantId: { not: null } },
        select: { variantId: true, qty: true },
      },
    },
  });
  if (!order) return { ok: false, reason: "order not found" };
  if (order.importOnly) return { ok: true, already: true, reason: "import_only tidak memengaruhi stok" };

  if (order.items.length === 0) {
    // Tidak ada item ter-mapping → tidak ada yang dipotong; bukan error.
    return { ok: true, already: true, reason: "no mapped items" };
  }

  // Rencana pemotongan terurut variantId (konsisten) → bebas deadlock saat
  // dua order multi-varian saling mengunci baris yang sama.
  const plan = buildDeductPlan(
    order.items,
    `Order ${order.orderNo} (${order.status})`,
    order.accountId
  );

  const deductions: Array<{ variantId: string; changeQty: number; stockAfter: number }> = [];

  try {
    await prisma.$transaction(async (tx) => {
      // Satu kunci order untuk deduct dan restore, termasuk mapping terlambat.
      const locked = await tx.$queryRaw<{ status: string }[]>`
        SELECT "status" FROM "Order" WHERE "id" = ${order.id} FOR UPDATE
      `;
      if (!locked.length || CANCEL_STATUSES.has(locked[0].status)) return;
      const restored = await tx.stockLedger.findFirst({
        where: { referenceId: order.id, reason: { in: [STOCK_REASONS.ORDER_CANCELLED, STOCK_REASONS.ORDER_REFUNDED] } },
        select: { id: true },
      });
      if (restored) return;
      const deducted = await orderDebits(tx, order.id);
      const currentItems = await tx.orderItem.findMany({
        where: { orderId, variantId: { not: null } }, select: { variantId: true, qty: true },
      });
      for (const total of buildDeductPlan(currentItems, `Order ${order.orderNo} (${locked[0].status})`, order.accountId)) {
        const prior = deducted.get(total.variantId) ?? 0;
        if (prior >= total.qty) continue;
        const entry = { ...total, qty: total.qty - prior };
        const result = await atomicDeduct(tx, entry, order.id, prior ? deltaPrefix(order.id) + total.qty : order.id);
        if (!result) {
          // Count 0 = stok tidak cukup → lempar supaya SEMUA varian order ini
          // di-rollback (jangan setengah terpotong).
          const sku = await variantSku(tx, entry.variantId);
          throw new InsufficientStockError(
            insufficientStockMessage(sku, await currentStock(tx, entry.variantId), entry.qty)
          );
        }
        deductions.push(result);
      }
    });
  } catch (error) {
    // Duel idempotensi: proses lain lebih dulu memotong order yang sama →
    // anggap sudah diproses (kembalikan already, BUKAN error).
    if (isDeduplicationFailure(error)) return { ok: true, already: true };
    if (error instanceof InsufficientStockError) {
      // JANGAN silent-fail: jejak untuk peninjauan manual (caller juga
      // mencatat SyncLog-nya sendiri).
      try {
        await prisma.syncLog.create({
          data: {
            direction: "in",
            kind: "central_stock_deduct",
            status: "skipped",
            message: `order ${order.orderNo}: ${error.message}`,
            payload: JSON.stringify({ orderId: order.id, deductionsAttempted: plan }),
            accountId: order.accountId,
          },
        });
      } catch (logErr) {
        console.error("[CentralStock] gagal menulis SyncLog insufficient stock:", logErr);
      }
      return { ok: false, reason: error.message };
    }
    throw error;
  }

  // Push stok baru ke listing lain — jangan tunggu (tidak memblokir webhook),
  // dan kegagalan satu toko tidak menggagalkan keseluruhan.
  for (const d of deductions) {
    pushVariantStockToOthers(d.variantId, order.accountId).catch((err) =>
      console.error(`[CentralStock] push error varian ${d.variantId}:`, err)
    );
  }

  return { ok: true, already: deductions.length === 0, deductions };
}

/** Error internal: stok tidak cukup — memicu rollback penuh transaksi. */
export class InsufficientStockError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InsufficientStockError";
  }
}

/**
 * atomicDeduct — SATU statement atomik:
 * UPDATE ... SET stock = stock - qty WHERE id = ? AND stock >= qty
 * lalu tulis ledger dengan stockAfter yang dibaca SETELAH update sukses
 * (aman: dalam transaksi yang sama, baris sudah kita kunci via update).
 * Return null bila count = 0 (stok tidak cukup / varian hilang).
 */
async function atomicDeduct(
  tx: Prisma.TransactionClient,
  entry: DeductPlanEntry,
  orderId: string,
  referenceId: string
): Promise<{ variantId: string; changeQty: number; stockAfter: number } | null> {
  await tx.$queryRaw`SELECT set_config('maxius.stock_order_id', ${orderId}, true)`;
  const res = await tx.productVariant.updateMany({
    where: { id: entry.variantId, stock: { gte: entry.qty } },
    data: { stock: { decrement: entry.qty } },
  });
  if (res.count === 0) return null;
  const after = await tx.productVariant.findUniqueOrThrow({
    where: { id: entry.variantId },
    select: { stock: true },
  });
   await tx.stockLedger.create({
     data: {
       id: crypto.randomUUID(),
       variantId: entry.variantId,
       changeQty: -entry.qty,
       reason: STOCK_REASONS.ORDER,
       // referenceId WAJIB terisi (order id) — bagian dari kunci idempotency
       // unique (reason, referenceId, variantId).
       referenceId,
       note: entry.note ?? null,
       stockAfter: after.stock,
       accountId: entry.accountId ?? null,
     },
   });
  return { variantId: entry.variantId, changeQty: -entry.qty, stockAfter: after.stock };
}

/** Nama SKU utk pesan error (best-effort — varian bisa saja sudah dihapus). */
async function variantSku(tx: Prisma.TransactionClient, variantId: string): Promise<string> {
  const v = await tx.productVariant.findUnique({ where: { id: variantId }, select: { sku: true } });
  return v?.sku ?? variantId;
}

async function currentStock(tx: Prisma.TransactionClient, variantId: string): Promise<number> {
  const v = await tx.productVariant.findUnique({ where: { id: variantId }, select: { stock: true } });
  return v?.stock ?? 0;
}

/**
 * restoreStockForCanceledOrder — kembalikan stok gudang yang tadi dipotong
 * untuk order yang batal/direfund. Dipanggil dari webhook & sinkronisasi order
 * saat status order masuk ke set pembatalan.
 *
 * - Idempoten: hanya jalan SEKALI per order — kalau sudah ada entry
 *   reason ORDER_CANCELLED/ORDER_REFUNDED utk order ini, di-skip.
 * - Aman: kalau order TIDAK PERNAH memotong stok (entry reason ORDER tidak
 *   ada — mis. order batal sebelum AWAITING_SHIPMENT), tidak ada yang
 *   di-restore dan tidak menambah stok.
 * - Restore memakai jumlah persis dari entry pemotongan per varian, jadi
 *   mengembalikan nilai yang tepat walau order di-edit di tengah jalan.
 */
export async function restoreStockForCanceledOrder(
  orderId: string,
  reason: StockReason
): Promise<{
  ok: boolean;
  already?: boolean;
  reason?: string;
  restores?: Array<{ variantId: string; changeQty: number; stockAfter: number }>;
}> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: { id: true, orderNo: true, status: true, accountId: true, importOnly: true },
  });
  if (!order) return { ok: false, reason: "order not found" };
  if (order.importOnly) return { ok: true, already: true, reason: "import_only tidak memengaruhi stok" };

  if (reason !== STOCK_REASONS.ORDER_CANCELLED) return { ok: true, already: true, reason: "Refund menunggu verifikasi barang kembali." };
  const restores: Array<{ variantId: string; changeQty: number; stockAfter: number }> = [];

  try {
    await prisma.$transaction(async (tx) => {
      const [locked] = await tx.$queryRaw<{status: string}[]>`SELECT "status" FROM "Order" WHERE "id" = ${order.id} FOR UPDATE`;
      if (locked?.status !== "CANCELLED") return;
      const already = await tx.stockLedger.findFirst({
        where: {
          reason: { in: [STOCK_REASONS.ORDER_CANCELLED, STOCK_REASONS.ORDER_REFUNDED] },
          referenceId: order.id,
        },
        select: { id: true },
      });
      if (already) return;
      const deductions = await orderDebitsForCurrentVariants(tx, order.id, order.accountId);
      for (const [variantId, qty] of deductions) {
        const changeQty = qty - await returnedUnits(tx, order.id, variantId);
        if (changeQty <= 0) continue;
        await tx.$queryRaw`SELECT set_config('maxius.restore_order_id', ${order.id}, true)`;
        const { stock: stockAfter } = await tx.productVariant.update({
          where: { id: variantId }, data: { stock: { increment: changeQty } },
          select: { stock: true },
        });
        // Unique (reason, referenceId, variantId) → restore ganda bersamaan
        // saling gugur (rollback), stok tidak bertambah dua kali.
         await tx.stockLedger.create({
           data: {
             id: crypto.randomUUID(),
                          variantId,
             changeQty,
             reason,
             referenceId: order.id,
             note: `Restore order ${order.orderNo} (status ${order.status}, batal)`,
             stockAfter,
             accountId: order.accountId,
           },
         });
        restores.push({ variantId, changeQty, stockAfter });
      }
    });
  } catch (error) {
    if (isDeduplicationFailure(error)) return { ok: true, already: true };
    throw error;
  }

  // Push stok baru ke toko lain — jangan tunggu (tidak memblokir webhook).
  for (const r of restores) {
    pushVariantStockToOthers(r.variantId, order.accountId).catch((err) =>
      console.error(`[CentralStock] push error varian ${r.variantId}:`, err)
    );
  }

  return { ok: true, already: restores.length === 0, restores };
}

/**
 * adjustStockAbsoluteInTx — inti penyesuaian stok absolut (angka mutlak),
 * dijalankan DALAM transaksi milik pemanggil.
 *
 * Dipakai bersama oleh:
 * - adjustStockManually (API adjust manual) — transaksi dibuat di sini
 * - finalizeStockOpname (stok opname) — transaksi dibuat pemanggil supaya
 *   seluruh koreksi multi-varian all-or-nothing
 *
 * Stok dibaca DI DALAM transaksi (bukan sebelum) — sesudahnya update+ledger
 * atomik: angka stockAfter dijamin nyata, tidak ada jendela antara baca-tulis.
 * Unique ledger (reason, referenceId, variantId) menjadikan koreksi dgn
 * referenceId terisi idempoten (dua finalisasi opname bersamaan saling gugur).
 */
export async function adjustStockAbsoluteInTx(
  tx: Prisma.TransactionClient,
  params: {
    variantId: string;
    newStock: number;
    snapshotStock?: number;
    reason: StockReason;
    referenceId?: string | null;
    note?: string | null;
    userId?: string | null;
  }
): Promise<{ ok: boolean; reason?: string; changeQty?: number; stockAfter?: number }> {
  let newStock = params.newStock;
  if (!Number.isInteger(newStock) || newStock < 0) {
    return { ok: false, reason: "newStock harus angka bulat >= 0" };
  }

  const [variant] = await tx.$queryRaw<{ id: string; stock: number; sku: string }[]>`
    SELECT "id", "stock", "sku" FROM "ProductVariant"
    WHERE "id" = ${params.variantId} FOR UPDATE
  `;
  if (!variant) return { ok: false, reason: "variant not found" };

  if (params.snapshotStock !== undefined) {
    if (!Number.isInteger(params.snapshotStock) || params.snapshotStock < 0) return { ok: false, reason: "invalid snapshot" };
    newStock = variant.stock + params.newStock - params.snapshotStock;
    if (newStock < 0) return { ok: false, reason: "Pergerakan stok setelah snapshot membuat koreksi negatif; hitung ulang." };
  }

  const changeQty = newStock - variant.stock;
  if (changeQty === 0) {
    return { ok: true, changeQty: 0, stockAfter: variant.stock };
  }

  await tx.productVariant.update({
    where: { id: variant.id },
    data: { stock: newStock },
  });
   await tx.stockLedger.create({
     data: {
       id: crypto.randomUUID(),
       variantId: variant.id,
       changeQty,
       reason: params.reason,
       referenceId: params.referenceId ?? null,
       note: params.note?.trim() || `Sesuaikan stok ${variant.sku}`,
       stockAfter: newStock,
       accountId: null,
       userId: params.userId ?? null,
     },
   });
  return { ok: true, changeQty, stockAfter: newStock };
}

export type AdjustStockManuallyParams = {
  variantId: string;
  note?: string | null;
  adjustedByUserId?: string | null;
  reason?: StockReason;
} & (
  | { newStock: number; increment?: never }
  | { increment: number; newStock?: never }
);

/**
 * adjustStockManually — penyesuaian stok manual oleh admin (koreksi selisih,
 * stok opname, dll). Dua mode EKSKLUSIF (discriminated union — TypeScript
 * menolak kedua kunci sekaligus, jadi tidak ada ambiguitas):
 *
 * - Mode ABSOLUT ({ newStock }): menetapkan angka mutlak, bukan delta.
 *   Selisih (newStock − stok saat ini) dicatat di StockLedger beserta siapa
 *   yang melakukan (userId) & catatan. changeQty = 0 tidak menulis baris
 *   ledger (tidak ada perubahan nyata). Dipakai penyesuaian manual UI &
 *   skenario opname/ledger lama — PERILAKU MODE INI TIDAK BERUBAH.
 * - Mode INCREMENT ({ increment }): tambah stok relatif +qty secara ATOMIK
 *   (SATU statement `stock = stock + qty` + ledger dalam satu transaksi —
 *   pola yang sama dengan restoreStockForCanceledOrder, TANPA read-then-write
 *   di luar transaksi). Dipakai endpoint /api/inventory/stock-in agar dua
 *   admin yang input bersamaan tidak saling menimpa (Temuan #2 PHASE A
 *   fix-up, Opsi B). Satu pemanggilan = tepat SATU baris ledger.
 *
 * - reason opsional: "MANUAL_ADJUSTMENT" (default, koreksi) atau "STOCK_IN"
 *   (barang masuk via /api/inventory/stock-in). Jalur mutasi TETAP SATU
 *   fungsi ini — hanya label audit yang beda.
 * - Stok baru di-push ke SEMUA listing yang ter-mapping (bukan mengecualikan
 *   akun), karena ini perubahan stok fisik global.
 */
export async function adjustStockManually(
  params: AdjustStockManuallyParams
): Promise<{
  ok: boolean;
  reason?: string;
  changeQty?: number;
  stockAfter?: number;
}> {
  const ledgerReason =
    params.reason === STOCK_REASONS.STOCK_IN
      ? STOCK_REASONS.STOCK_IN
      : STOCK_REASONS.MANUAL_ADJUSTMENT;

  if (params.increment !== undefined) {
    return adjustStockIncrement({ ...params, increment: params.increment }, ledgerReason);
  }

  const result = await prisma.$transaction((tx) =>
    adjustStockAbsoluteInTx(tx, {
      variantId: params.variantId,
      newStock: params.newStock,
      reason: ledgerReason,
      referenceId: null,
      note: params.note ?? null,
      userId: params.adjustedByUserId ?? null,
    })
  );

  // Penyesuaian manual = perubahan fisik global → push ke semua listing.
  if (result.ok && (result.changeQty ?? 0) !== 0) {
    pushVariantStockToOthers(params.variantId, null).catch((err) =>
      console.error(`[CentralStock] push error varian ${params.variantId}:`, err)
    );
  }
  return result;
}

/**
 * adjustStockIncrement — inti mode INCREMENT (Opsi B Temuan #2).
 *
 * Atomik penuh: UPDATE increment SATU statement, lalu baca stockAfter
 * SETELAH update dalam transaksi yang sama (bukan sebelum) + tulis SATU
 * baris ledger. Tidak ada jendela baca-tulis antar-request: N increment
 * bersamaan selalu terakumulasi semua (stock = stock + q1 + ... + qN).
 */
async function adjustStockIncrement(
  params: {
    variantId: string;
    increment: number;
    note?: string | null;
    adjustedByUserId?: string | null;
  },
  ledgerReason: StockReason
): Promise<{ ok: boolean; reason?: string; changeQty?: number; stockAfter?: number }> {
  const qty = params.increment;
  if (!Number.isInteger(qty) || qty <= 0) {
    return { ok: false, reason: "increment harus bilangan bulat > 0 (jumlah barang masuk)" };
  }

  let stockAfter: number;
  try {
    stockAfter = await prisma.$transaction(async (tx) => {
      await tx.productVariant.update({
        where: { id: params.variantId },
        data: { stock: { increment: qty } },
      });
      const after = await tx.productVariant.findUniqueOrThrow({
        where: { id: params.variantId },
        select: { stock: true, sku: true },
      });
       await tx.stockLedger.create({
         data: {
           id: crypto.randomUUID(),
                      variantId: params.variantId,
           changeQty: qty,
           reason: ledgerReason,
           referenceId: null,
           note: params.note?.trim() || `Barang masuk +${qty} pcs (${after.sku})`,
           stockAfter: after.stock,
           accountId: null,
           userId: params.adjustedByUserId ?? null,
         },
       });
      return after.stock;
    });
  } catch {
    return { ok: false, reason: "variant not found" };
  }

  // Perubahan fisik global → push ke semua listing (selalu changeQty > 0).
  pushVariantStockToOthers(params.variantId, null).catch((err) =>
    console.error(`[CentralStock] push error varian ${params.variantId}:`, err)
  );
  return { ok: true, changeQty: qty, stockAfter };
}
