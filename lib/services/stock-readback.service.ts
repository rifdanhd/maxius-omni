import { randomUUID } from "node:crypto";
import type { PlatformAccount, ProductMapping } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { getItemBaseInfo, getModelList } from "@/lib/integrations/shopee";
import { searchTikTokInventory } from "@/lib/integrations/tiktokShop";
import { withRefreshedTiktokToken } from "./tiktok-token.service";
import { withRefreshedToken } from "./marketplace-shopee.service";

const KIND = "stock_readback";
const PREFIX = "stock-readback:";
type Listing = ProductMapping & {
  account: PlatformAccount & { appCredential: import("@prisma/client").AppCredential | null };
};

function stock(value: unknown): number | null {
  const n = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= 2147483647 ? n : null;
}

// Seller stock can include reservations. Only the available figure is comparable.
function available(raw: unknown) {
  const row = raw as { stock_info_v2?: { summary_info?: { total_available_stock?: unknown } } };
  return stock(row?.stock_info_v2?.summary_info?.total_available_stock);
}

async function observe(m: Listing): Promise<number | null> {
  const a = m.account;
  if (a.isFrozen || !a.accessToken) return null;
  if (a.platform === "TIKTOK_SHOP") {
    const { platformSkuId: sku, platformProductId: product } = m;
    if (!sku || !product || !a.shopCipher) return null;
    const snapshots = await withRefreshedTiktokToken(a, (token, creds) =>
      searchTikTokInventory(token, a.shopCipher!, [sku], creds),
    );
    const hits = snapshots.filter((s) => s.skuId === sku && s.productId === product);
    return hits.length === 1 ? stock(hits[0].availableQuantity) : null;
  }
  if (a.platform !== "SHOPEE") return null;
  const ids = /^(\d+):(\d+)$/.exec(m.channelSku);
  if (
    !ids ||
    (m.platformProductId && m.platformProductId !== ids[1]) ||
    (m.platformSkuId && m.platformSkuId !== ids[2])
  )
    return null;
  const item = Number(ids[1]),
    model = Number(ids[2]);
  if (!Number.isSafeInteger(item) || item <= 0 || !Number.isSafeInteger(model)) return null;
  return withRefreshedToken(a, async (token, shop, creds) => {
    if (model === 0) {
      const items = await getItemBaseInfo(token, shop, [item], creds);
      const hits = items.filter((r) => String(r.item_id) === ids[1] && r.has_model === false);
      return hits.length === 1 ? available(hits[0]) : null;
    }
    const { models } = await getModelList(token, shop, item, creds);
    const hits = models.filter((r) => String(r.model_id) === ids[2]);
    return hits.length === 1 ? available(hits[0]) : null;
  });
}

// One replaceable verification per listing, independent of the immutable push history.
// Never retry a write in response to an unavailable read or an observed difference.
export async function verifyStockPushes(now = new Date(), limit = 20) {
  const before = (seconds: number) => new Date(now.getTime() - seconds * 1000);
  const due = await prisma.syncLog.findMany({
    where: {
      kind: KIND,
      handledAt: null,
      OR: [
        { status: "pending", createdAt: { lte: before(15) } },
        { status: "retry1", createdAt: { lte: before(60) } },
        { status: "retry2", createdAt: { lte: before(180) } },
        { status: "checking", createdAt: { lte: before(300) } },
      ],
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: limit,
  });
  const totals = { matched: 0, different: 0, unreadable: 0, retry: 0, stale: 0 };
  for (const job of due) {
    const lease = randomUUID();
    const claimed = await prisma.syncLog.updateMany({
      where: {
        id: job.id,
        status: job.status,
        createdAt: job.createdAt,
        payload: job.payload,
        handledBy: job.handledBy,
      },
      data: { status: "checking", createdAt: now, handledBy: lease },
    });
    if (!claimed.count) continue;
    const owner = { id: job.id, status: "checking", handledBy: lease };
    const task = parseTask(job.payload);
    const m =
      task &&
      (await prisma.productMapping.findFirst({
        where: {
          id: job.id.slice(PREFIX.length),
          accountId: job.accountId,
          channelSku: task.channelSku,
          variantId: task.variantId,
          lastStockPushStatus: "SUCCESS",
          lastStockPushAt: new Date(task.sentAt),
          platformProductId: task.product,
          platformSkuId: task.sku,
        },
        include: {
          account: { include: { appCredential: true } },
          variant: { select: { masterProduct: { select: { businessId: true } } } },
        },
      }));
    if (!m || !task || m.variant?.masterProduct.businessId !== m.account.businessId) {
      await prisma.syncLog.updateMany({
        where: owner,
        data: { status: "stale", handledAt: now, handledBy: null },
      });
      totals.stale++;
      continue;
    }
    const observed = await observe(m).catch(() => null);
    const retry = observed !== task.expected && task.attempt < 2;
    const outcome = observed === null ? "unreadable" : observed === task.expected ? "matched" : "different";
    const finished = new Date(Math.max(now.getTime(), Date.now()));
    const saved = await prisma.$transaction(async (tx) => {
      // Lock mapping before log, in the same order as logStockPush.
      await tx.$queryRaw`SELECT id FROM "ProductMapping" WHERE id = ${m.id} FOR UPDATE`;
      const current = await tx.productMapping.findUnique({ where: { id: m.id } });
      if (
        !current ||
        current.accountId !== m.accountId ||
        current.channelSku !== m.channelSku ||
        current.variantId !== m.variantId ||
        current.lastStockPushStatus !== "SUCCESS" ||
        current.lastStockPushAt?.getTime() !== task.sentAt ||
        current.platformProductId !== m.platformProductId ||
        current.platformSkuId !== m.platformSkuId ||
        current.lastSyncedAt?.getTime() !== m.lastSyncedAt?.getTime() ||
        current.platformStock !== m.platformStock
      ) {
        await tx.syncLog.updateMany({
          where: owner,
          data: { status: "stale", handledAt: finished, handledBy: null },
        });
        return false;
      }
      const done = await tx.syncLog.updateMany({
        where: owner,
        data: {
          status: retry ? "retry" + (task.attempt + 1) : outcome,
          createdAt: finished,
          handledAt: retry ? null : finished,
          handledBy: null,
          message: "Target " + task.expected + " · terbaca " + (observed ?? "belum tersedia"),
          payload: JSON.stringify({ ...task, attempt: task.attempt + 1, observed }),
        },
      });
      if (!done.count) return false;
      if (observed !== null)
        await tx.productMapping.update({
          where: { id: m.id },
          data: { platformStock: observed, lastSyncedAt: finished },
        });
      return true;
    });
    totals[!saved ? "stale" : retry ? "retry" : outcome]++;
  }
  return totals;
}

function parseTask(payload: string | null) {
  try {
    const t = JSON.parse(payload ?? "null") as {
      channelSku: string;
      variantId: string;
      expected: number;
      sentAt: number;
      attempt: number;
      product: string | null;
      sku: string | null;
    };
    if (
      !t?.variantId ||
      !t.channelSku ||
      stock(t.expected) === null ||
      !Number.isFinite(new Date(t.sentAt).getTime()) ||
      !Number.isInteger(t.attempt)
    )
      return null;
    return t;
  } catch {
    return null;
  }
}
