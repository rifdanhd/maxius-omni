import crypto from "crypto";
import { prisma as defaultPrisma } from "@/lib/db/prisma";
import { getOrders } from "@/lib/integrations/tiktokShop";
import { reconcileShipmentTracking } from "@/lib/services/shipment-reconcile.service";
import { ingestTrackingForAccount } from "@/lib/services/shipment-tracking.service";
import { encryptPii } from "@/lib/services/crypto.service";
import {
  deductStockForOrder,
  ACTIVE_ORDER_STOCK_STATUSES,
  cancelReasonForStatus,
  CANCEL_STATUSES,
  restoreStockForCanceledOrder,
} from "@/lib/services/central-stock.service";
import { logOrphanSku } from "@/lib/services/sync-log.util";
import { withAccountPullLock } from "@/lib/services/account-pull-lock.service";
import { initialOrderSyncDays } from "@/lib/services/order-sync-range.policy";

type PrismaLike = typeof defaultPrisma;

type LineItemRaw = {
  id?: string;
  product_id?: string;
  seller_sku?: string;
  sku_id?: string;
  sku_image?: string;
  sale_price?: string | number;
  original_price?: string | number;
  sku_name?: string;
  product_name?: string;
  package_id?: string;
  display_status?: string;
};

type RecipientAddressRaw = {
  name?: string;
  phone_number?: string;
  full_address?: string;
};

export type OrderRaw = {
  id?: string;
  status?: string;
  buyer_nickname?: string;
  buyer_email?: string;
  buyer_message?: string;
  payment_method_name?: string;
  is_cod?: boolean;
  create_time?: number;
  paid_time?: number;
  update_time?: number;
  shipping_due_time?: number;
  rts_sla_time?: number;
  tts_sla_time?: number;
  recommended_shipping_time?: number;
  recipient_address?: RecipientAddressRaw | null;
  line_items?: LineItemRaw[];
  packages?: Array<Record<string, unknown>>;
  payment?: Record<string, string | number> | null;
};

function toNumber(v: string | number | undefined): number | null {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function toDate(epochSec: number | undefined): Date | null {
  if (!epochSec) return null;
  const ms = epochSec * 1000;
  // Sandbox TikTok mengirim sentinel "tanpa nilai" (max uint64 → tahun ~58657).
  // Jangan simpan politan invalid; capaian tahun antara 2000–2100 saja yang sah.
  if (ms <= 0 || ms > new Date("2100-01-01T00:00:00Z").getTime()) return null;
  try {
    return new Date(ms);
  } catch {
    return null;
  }
}

/**
 * resolveVariantId — hubungkan channelSku ke varian via ProductMapping akun
 * ini. Null bila belum di-mapping (SKU boleh kosong; line item tetap
 * disimpan dengan identifier eksternal). Dipakai juga oleh ingest Shopee.
 */
export async function resolveVariantId(
  prisma: PrismaLike,
  accountId: string,
  channelSku: string,
  aliases: string[] = []
): Promise<string | null> {
  if (!channelSku) return null;
  // Channel IDs are scoped to the store. A shared seller label alone
  // must not redirect an unknown color to a different listing.
  const keys = [...new Set([channelSku, ...aliases].filter(Boolean))];
  const matches = await prisma.productMapping.findMany({
    where: { accountId, channelSku: { in: keys } },
    select: { channelSku: true, variantId: true },
  });
  const exact = matches.find(m => m.channelSku === channelSku);
  if (exact && !exact.variantId) return null;
  // Preserve explicit legacy mappings keyed by seller SKU, including conflict detection.
  const variants = new Set(matches.flatMap(m => m.variantId ? [m.variantId] : []));
  if (variants.size > 1) throw new Error(`Mapping SKU "${channelSku}" bertentangan dengan Seller SKU. Periksa mapping toko ini.`);
  return exact?.variantId ?? [...variants][0] ?? null;
}

/** Persiapkan field PII dari recipient_address: nama polos, HP & alamat terenkripsi. */
function parseRecipient(recipient?: RecipientAddressRaw | null) {
  const name = recipient?.name?.trim() || null;
  const phone = encryptPii(recipient?.phone_number?.trim() || null);
  const address = encryptPii(recipient?.full_address?.trim() || null);
  return { recipientName: name, recipientPhone: phone, recipientAddress: address };
}

/** Sinkronkan paket pengiriman (carrier/resi/status) — idempotent per externalId. */
async function syncShipments(
  db: { shipment: typeof defaultPrisma.shipment },
  orderId: string,
  accountId: string,
  packagesRaw: Array<Record<string, unknown>> | undefined
) {
  for (const pkg of packagesRaw ?? []) {
    const externalId = pkg.id !== undefined ? String(pkg.id) : "";
    if (!externalId) continue;

    // Nilai dari payload order search — bisa saja masih kosong (resi TikTok
    // di-assign async, baru muncul di GetPackageDetail belakangan).
    const payloadCarrier =
      (pkg.shipping_provider_name as string) ||
      (pkg.shipping_provider as string) ||
      null;
    const payloadTrackingNo = (pkg.tracking_number as string) ?? null;
    const payloadStatus = (pkg.package_status as string) ?? "PACKAGED";
    const payloadShippedAt = toDate(pkg.create_time as number | undefined);

    // MERGE, bukan timpa-mentah: data pickup (resi/kurir/status) yang sudah
    // terisi di DB tidak boleh ditimpa null/stale oleh payload order search
    // yang belum memuat tracking (mis. order sudah di-ship via aplikasi lalu
    // di-sync ulang). Status hanya boleh maju, tidak turun dari
    // AWAITING_COLLECTION kembali ke PACKAGED.
    const existing = await db.shipment.findUnique({
      where: { accountId_orderId_externalId: { accountId, orderId, externalId } },
      select: { carrier: true, trackingNo: true, status: true, shippedAt: true },
    });

    const carrier = payloadCarrier ?? existing?.carrier ?? null;
    const trackingNo = payloadTrackingNo ?? existing?.trackingNo ?? null;
    const status =
      existing && payloadStatus === "PACKAGED" && existing.status !== "PACKAGED"
        ? existing.status
        : payloadStatus;
    const shippedAt = payloadShippedAt ?? existing?.shippedAt ?? null;

    await db.shipment.upsert({
      where: {
        accountId_orderId_externalId: { accountId, orderId, externalId },
      },
      create: {
        externalId,
        orderId,
        accountId,
        carrier,
        trackingNo,
        status,
        shippedAt,
      },
      update: { carrier, trackingNo, status, shippedAt },
    });
  }
}

function shipmentPayloadFromOrder(raw: OrderRaw): Array<Record<string, unknown>> {
  if (raw.packages?.length) return raw.packages;
  const packageIds = [...new Set((raw.line_items ?? []).map((item) => item.package_id).filter((id): id is string => typeof id === "string" && id.trim().length > 0))];
  return packageIds.map((id) => ({ id, package_status: "PACKAGED" }));
}

/** Hasil akumulasi sync order TikTok (dipakai inner & background SyncRun). */
export type TikTokOrderSyncResult = {
  fetched: number;
  created: number;
  skipped: number;
  errors: string[];
  reconciled: number;
  reconcileScan: number;
  trackingEvents: number;
};

/**
 * syncOrdersTikTok — tarik order dari TikTok API lalu simpan idempotent.
 * Dedupe by (accountId, externalOrderId) via PlatformOrderMapping; order yang
 * sudah ada di-skip (tidak duplikat). Disimpan per-order + per-line-item,
 * line item memakai identifier eksternal (product_id / sku_id) langsung.
 * opts.since → watermark update_time_ge (auto-sync); tanpa itu = 30 hari terakhir.
 */
export async function syncOrdersTikTok(
  accountId: string,
  prisma: PrismaLike = defaultPrisma,
  opts?: { since?: Date }
) {
  // A3 — anti double-pull per akun (klik sync dobel / retry paralel).
  return withAccountPullLock(accountId, () => syncOrdersTikTokInner(accountId, prisma, opts));
}

async function syncOrdersTikTokInner(
  accountId: string,
  prisma: PrismaLike,
  opts?: { since?: Date }
) {
  const account = await prisma.platformAccount.findUnique({
    where: { id: accountId },
  });
  if (!account) throw new Error("Akun tidak ditemukan.");
  if (!account.accessToken) throw new Error("Akun belum punya access token.");
  if (!account.shopCipher) throw new Error("Akun belum punya shop_cipher.");

  // Tarik halaman orders/search. Default API hanya 20 order/panggilan dan
  // tanpa loop, order baru di halaman berikutnya tidak pernah ketarik
  // (insiden: "0 baru, 20 sudah ada" padahal webhook menerima order baru).
  // opts.since → watermark update_time_ge (overlap 10 menit); awal = 30 hari.
  const sinceSec = opts?.since ? Math.floor(opts.since.getTime() / 1000) - 600 : null;
  const nowSec = Math.floor(Date.now() / 1000);
  const orders: OrderRaw[] = [];
  const MAX_ORDER_PAGES = 50;
  let pageToken: string | undefined;
  for (let page = 0; page < MAX_ORDER_PAGES; page++) {
    const res = await getOrders(account.accessToken, account.shopCipher, {
      pageToken,
      ...(sinceSec !== null
        ? { updateTimeGe: sinceSec }
        : { createTimeGe: nowSec - initialOrderSyncDays(account.externalShopId) * 86400, createTimeLt: nowSec }),
    });
    orders.push(...(res.orders as OrderRaw[]));
    if (res.orders.length === 0 || !res.nextPageToken) break;
    pageToken = res.nextPageToken;
  }

  const result: TikTokOrderSyncResult = {
    fetched: orders.length,
    created: 0,
    skipped: 0,
    errors: [],
    reconciled: 0,
    reconcileScan: 0,
    trackingEvents: 0,
  };
  await ingestTikTokOrdersPage(prisma, accountId, orders, result, { importOnly: !opts?.since });
  await postTikTokOrderSync(prisma, accountId, result);
  return result;
}

/**
 * ingestTikTokOrdersPage — ingest satu batch halaman orders/search: refresh
 * order existing + create order baru (idempotent by PlatformOrderMapping) +
 * penanda orphan SKU per halaman. Dipakai syncOrdersTikTok & background SyncRun.
 */
export async function ingestTikTokOrdersPage(
  prisma: PrismaLike,
  accountId: string,
  orders: OrderRaw[],
  result: TikTokOrderSyncResult,
  options?: { importOnly?: boolean }
): Promise<void> {
  // Akumulasi orphan SKU (channelSku → qty) utk penanda pasif SyncLog
  // kind=orphan_sku — di-flush setelah loop order, idempotent per marker.
  const orphanQty = new Map<string, number>();

  for (const raw of orders as OrderRaw[]) {
    const externalOrderId = raw.id;
    if (!externalOrderId) continue;

    const existing = await prisma.platformOrderMapping.findUnique({
      where: {
        accountId_externalOrderId: { accountId, externalOrderId },
      },
    });
    if (existing) {
      // Order sudah pernah disinkronkan: segarkan seluruh field ringan + SLA +
      // paket pengiriman supaya data tampilan selalu terbaru (SLA adalah yang
      // menentukan alert "Segera Kirim").
      try {
        const recipient = parseRecipient(raw.recipient_address);
        await prisma.order.update({
          where: { id: existing.orderId },
          data: {
            status: raw.status ?? existing.rawStatus,
            buyerName: raw.buyer_nickname || recipient.recipientName || raw.buyer_email || null,
            buyerEmail: raw.buyer_email ?? null,
            buyerNote: raw.buyer_message?.trim() || null,
            paymentMethodName: raw.payment_method_name ?? null,
            isCod: raw.is_cod ?? null,
            paymentJson: raw.payment ? JSON.stringify(raw.payment) : null,
            ...recipient,
            shippingDueTime: toDate(raw.shipping_due_time),
            rtsSlaTime: toDate(raw.rts_sla_time),
            ttsSlaTime: toDate(raw.tts_sla_time),
            recommendedShippingTime: toDate(raw.recommended_shipping_time),
          },
        });
        await syncShipments(prisma, existing.orderId, accountId, shipmentPayloadFromOrder(raw));
        for (const li of raw.line_items ?? []) {
          const keys = [li.sku_id, li.seller_sku].filter((key): key is string => Boolean(key));
          const channelSku = keys[0] || li.product_id || "";
          if (!channelSku) continue;
          const variantId = await resolveVariantId(prisma, accountId, channelSku, keys.slice(1));
          const items = await prisma.orderItem.findMany({
            where: { orderId: existing.orderId, channelSku: { in: keys.length ? keys : [channelSku] } },
            select: { id: true, variantId: true },
          });
          for (const item of items) {
            await prisma.orderItem.update({
              where: { id: item.id },
              data: {
                productName: li.product_name ?? null,
                skuName: li.sku_name ?? null,
                price: toNumber(li.sale_price),
                ...(!item.variantId && variantId ? { variantId } : {}),
              },
            });
          }
        }
        // Central stock: order yang "lahir" atau refresh ke AWAITING_SHIPMENT
        // ikut memotong stok gudang. Idempoten via StockLedger (reason ORDER).
        if (!options?.importOnly && raw.status && ACTIVE_ORDER_STOCK_STATUSES.includes(raw.status)) {
          try {
            const effect = await deductStockForOrder(existing.orderId);
            if (!effect.ok) result.errors.push(`${externalOrderId}: ${effect.reason ?? "potong stok gagal"}`);
          } catch (e) {
            result.errors.push(
              `${externalOrderId}: potong stok gagal (${e instanceof Error ? e.message : String(e)})`
            );
          }
        }
        // Central stock: order yang refresh ke status batal me-restore stok yang
        // tadi dipotong. Idempoten & aman (skip bila tidak pernah dipotong).
        if (!options?.importOnly && raw.status && CANCEL_STATUSES.has(raw.status)) {
          const reason = cancelReasonForStatus(raw.status);
          if (reason) {
            try {
              await restoreStockForCanceledOrder(existing.orderId, reason);
            } catch (e) {
              result.errors.push(
                `${externalOrderId}: restore stok gagal (${e instanceof Error ? e.message : String(e)})`
              );
            }
          }
        }
      } catch (e) {
        result.errors.push(`${externalOrderId}: refresh gagal (${e instanceof Error ? e.message : String(e)})`);
      }
      result.skipped += 1;
      continue;
    }

    const payment = raw.payment ?? null;
    const recipient = parseRecipient(raw.recipient_address);
    const lineItems = (raw.line_items ?? []).map((li) => ({
      channelSku: li.sku_id || li.seller_sku || li.product_id || "",
      productId: li.product_id ?? null,
      imageUrl: li.sku_image ?? null,
      productName: li.product_name ?? null,
      skuName: li.sku_name ?? null,
      qty: 1,
      price: toNumber(li.sale_price),
      variantId: null as string | null,
    }));

    // Resolusi variantId per line item (idempotent lookup).
    for (const [index, item] of lineItems.entries()) {
      if (!item.channelSku) continue;
      const sellerSku = raw.line_items?.[index]?.seller_sku;
      item.variantId = await resolveVariantId(prisma, accountId, item.channelSku, sellerSku ? [sellerSku] : []);
      if (!item.variantId) {
        orphanQty.set(item.channelSku, (orphanQty.get(item.channelSku) ?? 0) + item.qty);
      }
    }

    try {
      let createdOrderId: string | null = null;
      await prisma.$transaction(async (tx) => {
        const order = await tx.order.create({
          data: {
            id: crypto.randomUUID(),
            orderNo: externalOrderId,
            status: raw.status ?? "UNKNOWN",
            buyerName: raw.buyer_nickname || recipient.recipientName || raw.buyer_email || null,
            buyerEmail: raw.buyer_email ?? null,
            buyerNote: raw.buyer_message?.trim() || null,
            paymentMethodName: raw.payment_method_name ?? null,
            isCod: raw.is_cod ?? null,
            paymentJson: payment ? JSON.stringify(payment) : null,
            ...recipient,
            amount: toNumber(payment?.total_amount),
            currency: payment?.currency as string | undefined ?? null,
            createTime: toDate(raw.create_time),
            importOnly: options?.importOnly ?? false,
            paidTime: toDate(raw.paid_time),
            shippingDueTime: toDate(raw.shipping_due_time),
            rtsSlaTime: toDate(raw.rts_sla_time),
            ttsSlaTime: toDate(raw.tts_sla_time),
            recommendedShippingTime: toDate(raw.recommended_shipping_time),
            accountId,
            items: {
              create: lineItems.map((item) => ({
                id: crypto.randomUUID(),
                channelSku: item.channelSku,
                productId: item.productId,
                imageUrl: item.imageUrl,
                productName: item.productName,
                skuName: item.skuName,
                qty: item.qty,
                price: item.price,
                variantId: item.variantId,
              })),
            },
          },
        });
        createdOrderId = order.id;
        await tx.platformOrderMapping.create({
          data: {
            id: crypto.randomUUID(),
            externalOrderId,
            rawStatus: raw.status ?? "UNKNOWN",
            orderId: order.id,
            accountId,
          },
        });
        await syncShipments(tx, order.id, accountId, shipmentPayloadFromOrder(raw));
      });

      // Backfill gambar produk master dari gambar line item platform
      // (hanya diisi bila produk induk belum punya gambar).
      try {
        for (const item of lineItems) {
          if (!item.variantId || !item.imageUrl) continue;
          const product = await prisma.masterProduct.findFirst({
            where: { productVariant: { some: { id: item.variantId } } },
            select: { id: true, imageUrl: true },
          });
          if (product && !product.imageUrl) {
            await prisma.masterProduct.update({
              where: { id: product.id },
              data: { imageUrl: item.imageUrl },
            });
          }
        }
      } catch (e) {
        result.errors.push(
          `${externalOrderId}: backfill gambar gagal (${e instanceof Error ? e.message : String(e)})`
        );
      }

      result.created += 1;
      // Central stock: order baru yang langsung AWAITING_SHIPMENT (dibayar)
      // memotong stok gudang bersama. Idempoten via StockLedger.
      if (createdOrderId && (raw.status ?? "") === "AWAITING_SHIPMENT") {
        try {
          const effect = await deductStockForOrder(createdOrderId);
          if (!effect.ok) result.errors.push(`${externalOrderId}: ${effect.reason ?? "potong stok gagal"}`);
        } catch (e) {
          result.errors.push(
            `${externalOrderId}: potong stok gagal (${e instanceof Error ? e.message : String(e)})`
          );
        }
      }
    } catch (e) {
      result.errors.push(`${externalOrderId}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // Penanda pasif orphan SKU: detect & tag saja (keputusan owner — mapping
  // tetap manual via panel halaman Mapping. Tidak pernah gagalkan sync.
  for (const [sku, qty] of orphanQty) {
    await logOrphanSku(accountId, sku, qty);
  }
}

/**
 * postTikTokOrderSync — pasca-ingest: backfill resi (reconcile) + ingest
 * tracking + tulis SyncLog order_sync. Dipakai syncOrdersTikTok & background
 * SyncRun (dipanggil SATU KALI di akhir run, bukan per halaman).
 */
export async function postTikTokOrderSync(
  prisma: PrismaLike,
  accountId: string,
  result: TikTokOrderSyncResult
): Promise<void> {
  // Backfill resi & kurir untuk shipment yang tetap kosong setelah sync —
  // TikTok meng-assign nomor resi secara ASYNC (bisa muncul belakangan).
  try {
    const reconcile = await reconcileShipmentTracking(accountId);
    result.reconciled = reconcile.updated;
    result.reconcileScan = reconcile.scanned;
    result.errors.push(...reconcile.errors.map((e) => `reconcile: ${e}`));
  } catch (e) {
    result.errors.push(`reconcile: ${e instanceof Error ? e.message : String(e)}`);
  }

  // Ingest timeline tracking (ShipmentTrackingEvent) untuk semua order
  // non-final. Idempotent — re-run tidak menduplikasi event. Error tidak
  // menggagalkan sync order (tracking = data tambahan, bukan jalan kritis).
  try {
    const tracking = await ingestTrackingForAccount(accountId);
    result.trackingEvents = tracking.eventsInserted;
    result.errors.push(...tracking.errors.map((e) => `tracking: ${e}`));
  } catch (e) {
    result.errors.push(`tracking: ${e instanceof Error ? e.message : String(e)}`);
  }

  // Riwayat sync TikTok (sebelumnya tidak ada log sama sekali — hanya Shopee).
  try {
    await prisma.syncLog.create({
      data: {
        direction: "in",
        kind: "order_sync",
        status: result.errors.length > 0 ? "error" : "success",
        message: `${result.fetched} ditarik, ${result.created} baru, ${result.skipped} sudah ada`,
        payload: JSON.stringify({
          fetched: result.fetched,
          created: result.created,
          skipped: result.skipped,
          errors: result.errors,
        }),
        accountId,
      },
    });
  } catch (e) {
    console.warn("[OrderSync] gagal menulis SyncLog order_sync:", e instanceof Error ? e.message : String(e));
  }
}
