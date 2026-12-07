export function shopeeProductStatus(status: string | null, raw?: string | null): string | null {
  let parent: unknown;
  try { parent = raw ? JSON.parse(raw).item_status : undefined; } catch {}
  const value = (typeof parent === "string" ? parent : status)?.toUpperCase();
  if (!value) return null;
  if (["MODEL_NORMAL", "ACTIVE"].includes(value)) return "NORMAL";
  if (["UNLIST", "MODEL_UNAVAILABLE"].includes(value)) return "UNLISTED";
  if (["SELLER_DELETE", "SHOPEE_DELETE", "MODEL_DELETE"].includes(value)) return "DELETED";
  return value;
}
