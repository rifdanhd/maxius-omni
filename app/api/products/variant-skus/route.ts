import { snapshot, splitSchema, splitSku } from "@/lib/services/sku-split.service";
import { withAuth } from "@/lib/utils/api";
import { prisma } from "@/lib/db/prisma";
import { getSkuGroupingPreview, skuChangeSchema, SkuGroupingConflict, updateCentralVariantSkus } from "@/lib/services/central-sku-color.service";

const fail = (error: string, status: number) => Response.json({ error }, { status });

export const GET = withAuth(async req => {
  const productId = new URL(req.url).searchParams.get("productId");
  if (!productId || productId.length > 200) return fail("Produk tidak valid.", 400);
  if (!req.businessId) return fail("Bisnis tidak ditemukan.", 403);
  const preview = await getSkuGroupingPreview(prisma, req.businessId, productId);
  if (!preview) return fail("Produk tidak ditemukan dalam bisnis ini.", 404);
  return Response.json({ ...preview, snapshot: snapshot(preview) });
});

export const POST = withAuth(async req => {
  const businessId = req.businessId;
  if (!businessId || !["owner", "admin"].includes(req.user.role)) return fail("Akses pemilik atau admin diperlukan.", 403);
  const body = await req.json().catch(() => null);
  if (body?.action === "split") {
    const split = splitSchema.safeParse(body);
    if (!split.success) return fail("Periksa konfirmasi, kode SKU, dan pembagian stok.", 400);
    try { return Response.json(await splitSku(businessId, req.user.id, split.data)); }
    catch (e) { return fail(e instanceof SkuGroupingConflict ? e.message : "Pemisahan dibatalkan. Muat ulang saldo dan coba lagi.", 409); }
  }
  const parsed = skuChangeSchema.safeParse(body);
  if (!parsed.success) return fail("Periksa SKU dan jumlah varian.", 400);
  try {
    const result = await updateCentralVariantSkus(businessId, { id: req.user.id, username: req.user.username }, parsed.data);
    return Response.json(result);
  } catch (e) {
    return fail(e instanceof SkuGroupingConflict ? e.message : "Transaksi gagal. Muat ulang katalog dan periksa kembali.", 409);
  }
});

