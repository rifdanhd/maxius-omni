import { withAuth } from "@/lib/utils/api";
import { prisma } from "@/lib/db/prisma";
import { lockSellerSkus } from "@/lib/services/master-sku.service";
import { z } from "zod";

const schema = z.object({
  productId: z.string().min(1).max(200),
  changes: z.array(z.object({
    id: z.string().min(1).max(200),
    old: z.string().max(512),
    sku: z.string().max(200).regex(/^[A-Za-z0-9]+(?:[._-][A-Za-z0-9]+)*$/),
  }).strict()).min(1).max(200),
}).strict();

class Conflict extends Error {}
const fail = (error: string, status: number) => Response.json({ error }, { status });

export const POST = withAuth(async req => {
  const businessId = req.businessId;
  if (!businessId || !["owner", "admin"].includes(req.user.role)) return fail("Akses pemilik atau admin diperlukan.", 403);
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("Periksa SKU dan jumlah varian.", 400);
  const { productId, changes } = parsed.data;
  const codes = changes.map(c => c.sku.toUpperCase());
  const ids = changes.map(c => c.id);
  if (new Set(ids).size !== ids.length || new Set(codes).size !== codes.length) return fail("SKU atau varian ganda.", 409);
  try {
    await prisma.$transaction(async tx => {
      const old = changes.map(c => c.old);
      await lockSellerSkus(tx, businessId, [...old, ...codes, ...changes.map(c => c.sku), ...old.map(s => s.toUpperCase())]);
      const scope = { masterProductId: productId, isArchived: false, masterProduct: { businessId, isActive: true, type: "single" } };
      const rows = await tx.productVariant.findMany({ where: { ...scope, id: { in: ids } }, select: { id: true, sku: true, version: true } });
      const duplicate = await tx.productVariant.findFirst({ where: { masterProduct: { businessId }, sku: { in: codes, mode: "insensitive" } }, select: { sku: true } });
      if (duplicate) throw new Conflict("SKU sudah digunakan dalam katalog. Periksa kembali kode baru.");
      const keys = await tx.masterSkuKey.findMany({ where: { businessId, sellerSku: { in: [...old,...codes], mode: "insensitive" } }, select: { sellerSku: true, variantId: true } });
      const mapped = await tx.productMapping.findMany({ where: { account: { businessId }, sellerSku: { in: [...old,...codes], mode: "insensitive" } }, select: { sellerSku: true, variantId: true } });
      for (const c of changes) {
        const row = rows.find(r => r.id === c.id && r.sku === c.old);
        if (!row) throw new Conflict("Varian berubah. Muat ulang katalog.");
        const relevant = [c.old.toUpperCase(), c.sku.toUpperCase()];
        if ([...keys,...mapped].some(k => k.sellerSku && relevant.includes(k.sellerSku.toUpperCase()) && k.variantId !== c.id))
          throw new Conflict("Kode terkait dengan listing lain atau belum dipetakan. Periksa Hubungkan Produk.");
        if (mapped.some(m => m.sellerSku === c.old) && !keys.some(k => k.sellerSku === c.old && k.variantId === c.id))
          throw new Conflict("Kode lama masih menjadi acuan toko tanpa kunci pemetaan. Periksa Hubungkan Produk.");
        const result = await tx.productVariant.updateMany({ where: { ...scope, id: c.id, version: row.version, sku: c.old }, data: { sku: c.sku, version: { increment: 1 } } });
        if (result.count !== 1) throw new Conflict("Data berubah. Muat ulang katalog.");
      }
    }, { timeout: 30000 });
    return Response.json({ updated: changes.length });
  } catch (e) {
    return fail(e instanceof Conflict ? e.message : "Transaksi gagal. Muat ulang katalog dan periksa kembali.", 409);
  }
});
