export const SHOPEE_ITEM_STATUSES = [
  "NORMAL",
  "UNLIST",
  "BANNED",
  "REVIEWING",
  "SELLER_DELETE",
  "SHOPEE_DELETE",
] as const;

export type ShopeeItemStatus = (typeof SHOPEE_ITEM_STATUSES)[number];

const INACTIVE_STATUSES = new Set<string>([
  "UNLIST",
  "UNLISTED",
  "BANNED",
  "REVIEWING",
  "SELLER_DELETE",
  "SHOPEE_DELETE",
  "DELETED",
  "MODEL_UNAVAILABLE",
  "MODEL_DELETE",
  "UNMATCHED",
]);

export function normalizeShopeeItemStatus(status?: string | null): string {
  return (status ?? "").trim().toUpperCase();
}

export function isShopeeInactiveStatus(status?: string | null, raw?: string | null): boolean {
  let parent: unknown;
  try {
    parent = raw ? JSON.parse(raw).item_status : undefined;
  } catch {}
  const value = normalizeShopeeItemStatus(
    (typeof parent === "string" && parent.trim() ? parent : status) ?? ""
  );
  if (!value) return false;
  return INACTIVE_STATUSES.has(value);
}

export function shopeeProductStatus(status: string | null, raw?: string | null): string | null {
  let parent: unknown;
  try { parent = raw ? JSON.parse(raw).item_status : undefined; } catch {}
  const value = (typeof parent === "string" ? parent : status)?.toUpperCase();
  if (!value) return null;
  if (["MODEL_NORMAL", "ACTIVE"].includes(value)) return "NORMAL";
  if (["UNLIST", "MODEL_UNAVAILABLE"].includes(value)) return "UNLISTED";
  if (["SELLER_DELETE", "SHOPEE_DELETE", "MODEL_DELETE"].includes(value)) return "DELETED";
  if (value === "NORMAL") return "NORMAL";
  return value;
}
