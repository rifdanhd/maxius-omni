import { prisma } from "@/lib/db/prisma";
import { shopeeProductStatus } from "@/lib/services/shopee-product-status";
import { logStockPush } from "@/lib/services/sync-log.util";
import { applyMarketplaceCover } from "@/lib/services/gallery.service";
import type { SyncPushItemResult } from "@/lib/services/sync.service";
import {
  assertAccountActive,
  resolveShopeeCreds,
} from "@/lib/services/app-credential.service";
import { stockPushDisabledReason } from "@/lib/services/stock-push.policy";
import { getCachedInventorySettings } from "@/lib/services/inventory-settings.service";
import { safeStockPushMessage } from "@/lib/services/stock-push-error";
import { shopeeRawWithModels } from "@/lib/services/shopee-raw";
import { variantAttributesFromRaw } from "@/lib/services/variant-attributes";
import {
  ShopeeApiError,
  getItemBaseInfo,
  getItemList,
  getModelList,
  itemBaseImage,
  readStockInfo,
  refreshAccessToken,
  updatePrice as apiUpdatePrice,
  updateStockBatch as apiUpdateStockBatch,
  type ShopeeCreds,
} from "@/lib/integrations/shopee";

export const SHOPEE_ADAPTER_ERROR = "Shopee adapter belum diimplementasikan";

type PushParams = {
  accountId: string;
  accountLabel: string;
  channelSku: string;
  newStock: number;
};

export async function loadShopeeAccount(accountId: string) {
  return prisma.platformAccount.findUnique({
    where: { id: accountId },
    include: { appCredential: true },
  });
}

function credsOf(account: NonNullable<Awaited<ReturnType<typeof loadShopeeAccount>>>): ShopeeCreds {
  return resolveShopeeCreds(account.appCredential);
}

/** Dipakai juga oleh marketplace-shopee-import.service (pull listing → master). */
export async function withRefreshedToken<T>(
  account: NonNullable<Awaited<ReturnType<typeof loadShopeeAccount>>>,
  fn: (accessToken: string, shopId: string, creds: ShopeeCreds) => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  const fresh = await loadShopeeAccount(account.id);
  if (!fresh || fresh.platform !== "SHOPEE") {
    throw new Error(`Akun Shopee "${account.label}" tidak ditemukan.`);
  }
  if (fresh.businessId !== account.businessId || fresh.externalShopId !== account.externalShopId) {
    throw new Error("Identitas atau bisnis akun Shopee berubah. Pilih ulang akun sebelum melanjutkan.");
  }
  assertAccountActive(fresh);
  const creds = { ...credsOf(fresh), signal };
  const shopId = fresh.externalShopId;
  if (!fresh.accessToken || !shopId) {
    throw new Error(
      `"${account.label}" belum punya access token / shop_id — hubungkan ulang via OAuth Shopee.`
    );
  }
  try {
    return await fn(fresh.accessToken, shopId, creds);
  } catch (e) {
    const authLike = e instanceof ShopeeApiError && /^(error_auth|invalid_access_token|invalid_acceess_token|error_token)/i.test(e.error);
    if (!authLike || !fresh.refreshToken) throw e;
    const r = await refreshAccessToken(fresh.refreshToken, shopId, creds);
    await prisma.platformAccount.update({
      where: { id: account.id },
      data: {
        accessToken: r.accessToken,
        refreshToken: r.refreshToken,
        tokenExpiresAt: new Date(Date.now() + r.expireIn * 1000),
      },
    });
    return fn(r.accessToken, shopId, creds);
  }
}

export async function pushStockToShopee(params: PushParams): Promise<SyncPushItemResult> {
  const done = (
    success: boolean,
    skipped: boolean,
    error?: string
  ): SyncPushItemResult => ({
    accountId: params.accountId,
    channelSku: params.channelSku,
    success,
    skipped,
    ...(error ? { error } : {}),
  });
  const account = await loadShopeeAccount(params.accountId);
  if (!account || account.platform !== "SHOPEE") {
    const error = `Akun ${params.accountId} bukan akun Shopee.`;
    await logStockPush(params.accountId, params.channelSku, params.newStock, "skipped", error, error);
    return done(false, true, error);
  }
  if (!account.accessToken || !account.externalShopId) {
    const error =
      `"${account.label}" belum terhubung OAuth Shopee (token/shop_id kosong). ` +
      `Buka Tambahkan Marketplace → Shopee untuk menghubungkan toko.`;
    await logStockPush(account.id, params.channelSku, params.newStock, "skipped", error, error);
    return done(false, true, error);
  }
  const disabled = stockPushDisabledReason(account, await getCachedInventorySettings(account.businessId));
  if (disabled) {
    await logStockPush(account.id, params.channelSku, params.newStock, "skipped_disabled", disabled);
    return { ...done(true, true, disabled), outcome: "disabled" };
  }
  try {
    const r = await withRefreshedToken(account, async (token, shopId, creds) => {
      const result = await apiUpdateStockBatch(token, shopId, [
        { channelSku: params.channelSku, quantity: params.newStock },
      ], creds);
      const auth = result.failed.find((failure) => failure.error instanceof ShopeeApiError && /^(error_auth|invalid_access_token|invalid_acceess_token|error_token)/i.test(failure.error.error));
      if (auth) throw auth.error;
      return result;
    });
    const failed = r.failed[0];
    if (failed) {
      const msg = safeStockPushMessage(failed.error, [account.accessToken, account.refreshToken, account.appCredential?.clientSecret]);
      await logStockPush(account.id, params.channelSku, params.newStock, "error",
        `SKU "${params.channelSku}" (${account.label}).`, msg);
      return done(false, false, msg);
    }
    await logStockPush(account.id, params.channelSku, params.newStock, "success",
      `Stok ${params.newStock} → SKU "${params.channelSku}" (${account.label}).`);
    return done(true, false);
  } catch (err) {
    const msg = safeStockPushMessage(err, [account.accessToken, account.refreshToken, account.appCredential?.clientSecret]);
    const authLike = err instanceof ShopeeApiError && /error_auth/i.test(err.error);
    await logStockPush(account.id, params.channelSku, params.newStock,
      authLike ? "skipped" : "error",
      `SKU "${params.channelSku}" (${account.label}).`, msg);
    return done(false, authLike, msg);
  }
}

export async function pushPriceToShopee(params: {
  accountId: string;
  accountLabel: string;
  channelSku: string;
  price: number;
}): Promise<void> {
  const message = (status: string, msg: string, err?: string) =>
    prisma.syncLog.create({
      data: {
        direction: "out",
        kind: "price_push",
        status,
        message: msg,
        errorMessage: err,
        payload: JSON.stringify({ channelSku: params.channelSku, price: params.price }),
        accountId: params.accountId,
      },
    }).catch((e) => console.warn("[Shopee] gagal menulis SyncLog (price):", e));
  const account = await loadShopeeAccount(params.accountId);
  if (!account || account.platform !== "SHOPEE") {
    await message("skipped", `Akun ${params.accountId} bukan akun Shopee.`);
    return;
  }
  if (!account.accessToken || !account.externalShopId) {
    await message("skipped", `"${account.label}" belum terhubung OAuth Shopee.`);
    return;
  }
  try {
    await withRefreshedToken(account, (token, shopId, creds) =>
      apiUpdatePrice(token, shopId, params.channelSku, params.price, creds)
    );
    await message("success", `Harga ${params.price} → SKU "${params.channelSku}" (${account.label}).`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await message("error", `SKU "${params.channelSku}" (${account.label}).`, msg);
  }
}

function catalogImage(raw: string | null): string | null {
  try {
    const data = raw ? JSON.parse(raw) : null;
    const image = data?.catalog_image_url ?? itemBaseImage(data ?? {});
    return typeof image === "string" && /^https?:\/\//.test(image) ? image : null;
  } catch { return null; }
}

export async function getShopeeAccounts(businessId: string) {
  const accounts = await prisma.platformAccount.findMany({
    where: { platform: "SHOPEE", businessId },
    select: { id: true, label: true, externalShopId: true, updatedAt: true, accessToken: true, isFrozen: true },
    orderBy: { label: "asc" },
  });
  return accounts.map(({ accessToken, isFrozen, ...account }) => ({
    ...account, isConnected: Boolean(accessToken && account.externalShopId && !isFrozen),
  }));
}

export type ShopeeListingRow = {
  key: string;
  accountId: string;
  accountLabel: string;
  variantId: string | null;
  platformProductId: string | null;
  platformTitle: string | null;
  status: string | null;
  channelSku: string | null;
  /** SKU penjual (model_sku) seluruh varian listing; kosong bila Shopee tidak mengirimnya. */
  sellerSkus: string[];
  variantCount: number;
  stockTotal: number;
  imageUrl: string | null;
  lastSyncedAt: Date | null;
  mappingStatus: "connected" | "unlinked" | "failed";
};

export async function listShopeeProducts(opts: {
  businessId: string;
  search?: string;
  accountIds?: string[];
  page?: number;
  pageSize?: number;
  sort?: string;
  tab?: string;
  mapping?: string;
}): Promise<{
  rows: ShopeeListingRow[];
  total: number;
  page: number;
  pageSize: number;
  counts: Record<string, number>;
  lastSyncedAt: Date | null;
  syncProductCount: number;
}> {
  const { businessId, search, accountIds, page = 1, pageSize = 20, sort, tab = "all", mapping } = opts;
  const where: Record<string, unknown> = {
    account: {
      platform: "SHOPEE",
      businessId,
      ...(accountIds?.length ? { id: { in: accountIds } } : {}),
    },
  };
  const mappings = await prisma.productMapping.findMany({
    where: where as never,
    include: {
      account: { select: { id: true, label: true } },
      variant: { select: { id: true, stock: true, masterProduct: { select: { imageUrl: true } } } },
    },
    orderBy: { updatedAt: "desc" },
  });
  const jobs = await prisma.syncJob.findMany({
    where: { account: { platform: "SHOPEE", businessId, ...(accountIds?.length ? { id: { in: accountIds } } : {}) } },
    distinct: ["accountId", "channelSku", "variantId"],
    orderBy: { updatedAt: "desc" },
    select: { accountId: true, channelSku: true, variantId: true, status: true, lastError: true },
  });
  const failed = new Set(jobs.filter((job) => job.status === "FAILED" || (job.status === "PENDING" && job.lastError))
    .map((job) => JSON.stringify([job.accountId, job.channelSku, job.variantId])));

  // Kelompokkan per (akun, item) — 1 produk Shopee bisa punya banyak
  // model/SKU; tampilkan 1 baris per produk (konsisten dengan Seller Center
  // & halaman TikTok), stok = akumulasi semua varian.
  type Group = {
    key: string;
    accountId: string;
    accountLabel: string;
    variantId: string | null;
    allMapped: boolean;
    platformProductId: string | null;
    platformTitle: string | null;
    status: string | null;
    channelSkus: string[];
    sellerSkus: string[];
    stockTotal: number;
    imageUrl: string | null;
    lastSyncedAt: Date | null;
    failed: boolean;
  };
  const groups = new Map<string, Group>();
  for (const m of mappings) {
    const gk = `${m.account.id}|${m.platformProductId ?? m.channelSku}`;
    const stock = m.platformStock ?? m.variant?.stock ?? 0;
    const g = groups.get(gk);
    if (!g) {
      groups.set(gk, {
        key: gk,
        accountId: m.account.id,
        accountLabel: m.account.label,
        variantId: m.variantId,
        allMapped: m.variantId != null,
        platformProductId: m.platformProductId,
        platformTitle: m.platformTitle,
        status: shopeeProductStatus(m.platformStatus, m.platformStatusRaw),
        channelSkus: [m.channelSku],
        sellerSkus: m.sellerSku ? [m.sellerSku] : [],
        stockTotal: stock,
        imageUrl: m.imageUrl ?? catalogImage(m.platformStatusRaw) ?? m.variant?.masterProduct?.imageUrl ?? null,
        lastSyncedAt: m.lastSyncedAt,
        failed: failed.has(JSON.stringify([m.accountId, m.channelSku, m.variantId])),
      });
      continue;
    }
    if (!g.imageUrl && m.variant?.masterProduct?.imageUrl) g.imageUrl = m.variant.masterProduct.imageUrl;
    if (!g.platformTitle && m.platformTitle) g.platformTitle = m.platformTitle;
    if (!g.status && m.platformStatus) g.status = shopeeProductStatus(m.platformStatus, m.platformStatusRaw);
    if (m.variantId == null) g.allMapped = false;
    else if (!g.variantId) g.variantId = m.variantId;
    if (!g.channelSkus.includes(m.channelSku)) g.channelSkus.push(m.channelSku);
    if (m.sellerSku && !g.sellerSkus.includes(m.sellerSku)) g.sellerSkus.push(m.sellerSku);
    g.stockTotal += stock;
    if (failed.has(JSON.stringify([m.accountId, m.channelSku, m.variantId]))) g.failed = true;
    if (m.lastSyncedAt && (!g.lastSyncedAt || m.lastSyncedAt > g.lastSyncedAt)) {
      g.lastSyncedAt = m.lastSyncedAt;
    }
  }

  let all = [...groups.values()];
  const syncProductCount = all.length;
  const lastSyncedAt = all.reduce<Date | null>((latest, group) =>
    group.lastSyncedAt && (!latest || group.lastSyncedAt > latest) ? group.lastSyncedAt : latest, null);
  const mappingState = (group: Group): ShopeeListingRow["mappingStatus"] => group.failed ? "failed" : group.allMapped ? "connected" : "unlinked";
  if (search) {
    const query = search.toLocaleLowerCase("id-ID");
    all = all.filter((group) => group.platformTitle?.toLocaleLowerCase("id-ID").includes(query)
      || group.channelSkus.some((sku) => sku.toLocaleLowerCase("id-ID").includes(query))
      || group.sellerSkus.some((sku) => sku.toLocaleLowerCase("id-ID").includes(query)));
  }
  if (mapping && mapping !== "all") all = all.filter((group) => mappingState(group) === mapping);

  // Tab status (paritas dgn halaman TikTok) — counts dari basis sebelum tab
  // dipilih supaya badge tidak saling menghilangkan.
  const st = (g: { status: string | null }) => (g.status ?? "").toUpperCase();
  const counts: Record<string, number> = {
    all: all.length,
    active: all.filter((g) => st(g) === "NORMAL").length,
    out: all.filter((g) => g.stockTotal === 0).length,
    unlisted: all.filter((g) => st(g) === "UNLISTED").length,
    deleted: all.filter((g) => st(g) === "DELETED").length,
  };
  if (tab === "active") all = all.filter((g) => st(g) === "NORMAL");
  else if (tab === "out") all = all.filter((g) => g.stockTotal === 0);
  else if (tab === "unlisted") all = all.filter((g) => st(g) === "UNLISTED");
  else if (tab === "deleted") all = all.filter((g) => st(g) === "DELETED");

  // Sort — sebelumnya UI mengirim `sort` tapi backend selalu updatedAt desc.
  const cmpStr = (a: string, b: string) => a.localeCompare(b, "id", { sensitivity: "base" });
  const byTitle = (g: (typeof all)[number]) => g.platformTitle ?? g.channelSkus[0] ?? "";
  const bySku = (g: (typeof all)[number]) => g.sellerSkus[0] ?? g.channelSkus[0] ?? "";
  const byUpdated = (g: (typeof all)[number]) => g.lastSyncedAt?.getTime() ?? 0;
  switch (sort) {
    case "name_asc":
      all.sort((a, b) => cmpStr(byTitle(a), byTitle(b)));
      break;
    case "name_desc":
      all.sort((a, b) => cmpStr(byTitle(b), byTitle(a)));
      break;
    case "sku_asc":
      all.sort((a, b) => cmpStr(bySku(a), bySku(b)));
      break;
    case "sku_desc":
      all.sort((a, b) => cmpStr(bySku(b), bySku(a)));
      break;
    case "stock_asc":
      all.sort((a, b) => a.stockTotal - b.stockTotal);
      break;
    case "stock_desc":
      all.sort((a, b) => b.stockTotal - a.stockTotal);
      break;
    case "updated_desc":
      all.sort((a, b) => byUpdated(b) - byUpdated(a));
      break;
    case "updated_asc":
      all.sort((a, b) => byUpdated(a) - byUpdated(b));
      break;
    case "account_asc":
    case "account_desc":
      all.sort((a, b) => cmpStr(a.accountLabel, b.accountLabel) * (sort === "account_asc" ? 1 : -1));
      break;
    case "mapping_asc":
    case "mapping_desc":
      {
        const labels = { connected: "Terhubung", unlinked: "Belum terhubung", failed: "Gagal sinkron" };
        all.sort((a, b) => cmpStr(labels[mappingState(a)], labels[mappingState(b)]) * (sort === "mapping_asc" ? 1 : -1));
      }
      break;
    default:
      break; // default = updatedAt desc dari query
  }

  const rows: ShopeeListingRow[] = all
    .slice((page - 1) * pageSize, (page - 1) * pageSize + pageSize)
    .map((g) => ({
      key: g.key,
      accountId: g.accountId,
      accountLabel: g.accountLabel,
      variantId: g.allMapped ? g.variantId : null,
      platformProductId: g.platformProductId,
      platformTitle: g.platformTitle,
      status: g.status,
      channelSku: g.channelSkus.length === 1 ? g.channelSkus[0] : null,
      sellerSkus: g.sellerSkus,
      variantCount: g.channelSkus.length,
      stockTotal: g.stockTotal,
      imageUrl: g.imageUrl,
      lastSyncedAt: g.lastSyncedAt,
      mappingStatus: mappingState(g),
    }));
  return { rows, total: all.length, page, pageSize, counts, lastSyncedAt, syncProductCount };
}

/**
 * backfillMasterImages — tulis gambar listing ke MasterProduct.imageUrl +
 * baris ProductImage (cover) HANYA untuk produk yang masih kosong
 * (tidak menimpa pilihan manual di Kelola Gambar). Dipakai import & sync
 * listing Shopee.
 */
export async function backfillMasterImages(imageByVariant: Map<string, string>): Promise<void> {
  if (imageByVariant.size === 0) return;
  const variants = await prisma.productVariant.findMany({
    where: { id: { in: [...imageByVariant.keys()] } },
    select: { id: true, masterProductId: true },
  });
  const done = new Set<string>();
  for (const v of variants) {
    const image = imageByVariant.get(v.id);
    if (!image || done.has(v.masterProductId)) continue;
    done.add(v.masterProductId);
    await applyMarketplaceCover(v.masterProductId, image);
  }
}

export type ShopeeSyncSelection = {
  accountIds?: string[];
  products?: Array<{ accountId: string; productId: string }>;
  signal?: AbortSignal;
};

export type ShopeeSyncCursor = { accountId: string; afterProductId: string | null };

export async function syncShopeeListingsBatch(businessId: string, selection: ShopeeSyncSelection, cursor?: ShopeeSyncCursor) {
  const accounts = await prisma.platformAccount.findMany({
    where: { businessId, platform: "SHOPEE", ...(selection.products
      ? { id: { in: selection.products.map((product) => product.accountId) } }
      : selection.accountIds ? { id: { in: selection.accountIds } } : {}) },
    select: { id: true, label: true }, orderBy: { id: "asc" },
  });
  const mappings = await prisma.productMapping.findMany({ where: { accountId: { in: accounts.map((account) => account.id) } },
    select: { accountId: true, platformProductId: true, channelSku: true } });
  const targets = accounts.map((account) => ({ ...account, products: [...new Set(mappings
    .filter((mapping) => mapping.accountId === account.id)
    .map((mapping) => mapping.platformProductId ?? mapping.channelSku.split(":")[0])
    .filter((id) => /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id)))
    .filter((id) => !selection.products || selection.products.some((product) => product.accountId === account.id && product.productId === id)))].sort((a, b) => Number(a) - Number(b)) }));
  const totalProducts = targets.reduce((sum, account) => sum + account.products.length, 0);
  const index = cursor ? targets.findIndex((account) => account.id === cursor.accountId) : 0;
  if (cursor && (index < 0 || (cursor.afterProductId && !targets[index].products.includes(cursor.afterProductId)))) {
    return { ok: false as const, error: "Daftar produk atau toko berubah. Mulai ulang pembaruan data." };
  }
  const account = targets[index];
  if (!account) return { ok: true as const, accounts: [], totalProducts, processed: 0, nextCursor: null };
  const nextAccount = targets[index + 1];
  const offset = cursor?.afterProductId ? account.products.indexOf(cursor.afterProductId) + 1 : 0;
  const productId = account.products[offset];
  const nextCursor: ShopeeSyncCursor | null = offset + 1 < account.products.length
    ? { accountId: account.id, afterProductId: productId }
    : nextAccount ? { accountId: nextAccount.id, afterProductId: null } : null;
  if (!productId) return { ok: true as const, accounts: [{ accountId: account.id, label: account.label, items: 0, models: 0, matched: 0 }],
    totalProducts, processed: 0, nextCursor };
  const signal = AbortSignal.timeout(40_000);
  const results = await syncShopeeListings(businessId, account.id, { products: [{ accountId: account.id, productId }], signal });
  return { ok: true as const, accounts: results, totalProducts, processed: results.some((result) => result.error) ? 0 : 1, nextCursor };
}

export async function syncShopeeListings(businessId: string, accountId?: string, selection?: ShopeeSyncSelection): Promise<
  Array<{ accountId: string; label: string; items: number; models: number; matched: number; error?: string }>
> {
  const accounts = await prisma.platformAccount.findMany({
    where: { platform: "SHOPEE", businessId, ...(accountId ? { id: accountId } : {}),
      ...(selection?.products ? { id: { in: selection.products.map((product) => product.accountId) } }
        : selection?.accountIds ? { id: { in: selection.accountIds } } : {}) },
    include: { appCredential: true },
  });
  const results: Array<{ accountId: string; label: string; items: number; models: number; matched: number; error?: string }> = [];
  for (const account of accounts) {
    if (account.isFrozen || !account.accessToken || !account.externalShopId) {
      results.push({ accountId: account.id, label: account.label, items: 0, models: 0, matched: 0, error: account.isFrozen ? "Toko dibekukan. Hubungi admin." : "Koneksi toko belum lengkap. Hubungkan ulang melalui Pengaturan Toko." });
      continue;
    }
    try {
      const existing = await prisma.productMapping.findMany({
        where: { accountId: account.id },
        select: { id: true, channelSku: true, variantId: true },
      });
      const byChannelSku = new Map(existing.map((m) => [m.channelSku, m.id]));
      const variantByChannelSku = new Map(
        existing.filter((m) => m.variantId != null).map((m) => [m.channelSku, m.variantId as string])
      );
      const imageByVariant = new Map<string, string>();
      const productIds = selection?.products
        ? [...new Set(selection.products.filter((product) => product.accountId === account.id).map((product) => Number(product.productId)))]
        : null;
      let offset = 0;
      let itemCount = 0;
      let modelCount = 0;
      let matched = 0;
      for (let page = 0; page < 200; page++) {
        const { items, hasNextPage, nextOffset } = productIds
          ? { items: productIds.slice(offset, offset + 50).map((item_id) => ({ item_id })),
              hasNextPage: offset + 50 < productIds.length, nextOffset: offset + 50 }
          : await withRefreshedToken(account, (token, shopId, creds) =>
              getItemList(token, shopId, { offset, pageSize: 50 }, creds), selection?.signal);
        if (items.length === 0) break;
        itemCount += items.length;
        const infos = await withRefreshedToken(account, (token, shopId, creds) =>
          getItemBaseInfo(token, shopId, items.map((i) => i.item_id), creds), selection?.signal
        );
        for (const info of infos) {
          const itemId = Number(info.item_id);
          if (productIds && !productIds.includes(itemId)) continue;
          const title = (info.item_name as string | undefined) ?? null;
          const status = (info.item_status as string | undefined) ?? null;
          const itemSku = info.item_sku as string | undefined;
          const { models } = await withRefreshedToken(account, (token, shopId, creds) =>
            getModelList(token, shopId, itemId, creds), selection?.signal
          );
          modelCount += models.length;
          // Simpan daftar model supaya atribut varian (warna/ukuran) bisa
          // dibaca dari payload yang tersimpan.
          const rawWithModels = shopeeRawWithModels(info, models);
          const image = itemBaseImage(info);
          if (image) {
            const imageCandidates =
              models.length === 0
                ? [`${itemId}:0`, itemSku]
                : models.flatMap((mm) => [`${itemId}:${mm.model_id}`, mm.model_sku]);
            for (const c of imageCandidates) {
              if (!c) continue;
              const vid = variantByChannelSku.get(c) ?? variantByChannelSku.get(`${itemId}:${c}`);
              if (vid && !imageByVariant.has(vid)) imageByVariant.set(vid, image);
            }
          }
          const touch = async (
            candidates: Array<string | undefined>,
            extraTitle: string | null,
            extraStatus: string | null,
            stock?: number | null
          ) => {
            selection?.signal?.throwIfAborted();
            for (const c of candidates) {
              if (!c) continue;
              const id = byChannelSku.get(c) ?? byChannelSku.get(`${itemId}:${c}`);
              if (!id) continue;
              await prisma.productMapping.update({
                where: { id },
                data: {
                  platformProductId: String(itemId),
                  platformTitle: extraTitle,
                  platformStatus: extraStatus,
                  platformStatusRaw: rawWithModels,
                  variantAttributes: variantAttributesFromRaw("SHOPEE", rawWithModels, c),
                  ...(image ? { imageUrl: image } : {}),
                  // Refresh snapshot stok Shopee (tampilan "Stok" di halaman
                  // Produk) — parser stock_info_v2; null = tak diketahui →
                  // biarkan, JANGAN menulis 0.
                  ...(stock != null ? { platformStock: stock } : {}),
                  lastSyncedAt: new Date(),
                },
              });
              matched++;
              return true;
            }
            return false;
          };
          if (models.length === 0) {
            await touch([`${itemId}:0`, itemSku], title, status, readStockInfo(info));
          } else {
            for (const m of models) {
              await touch(
                [`${itemId}:${m.model_id}`, m.model_sku],
                title ? `${title} (${m.model_sku ?? m.model_id})` : (m.model_sku ?? null),
                m.model_status ?? status,
                readStockInfo(m) ?? readStockInfo(info)
              );
            }
          }
        }
        if (!hasNextPage || nextOffset <= offset) break;
        offset = nextOffset;
      }
      await backfillMasterImages(imageByVariant);
      results.push({ accountId: account.id, label: account.label, items: itemCount, models: modelCount, matched });
    } catch (e) {
      results.push({
        accountId: account.id,
        label: account.label,
        items: 0,
        models: 0,
        matched: 0,
        error: selection?.signal?.aborted
          ? "Shopee belum merespons dalam 40 detik. Pembaruan dihentikan; coba lanjutkan lagi."
          : safeStockPushMessage(e, [account.accessToken, account.refreshToken, account.appCredential?.clientSecret]),
      });
    }
  }
  return results;
}
