import { positiveQuantity } from "@/lib/security/input";
import crypto from "crypto";
import { prisma } from "@/lib/db/prisma";
import { STOCK_REASONS, pushVariantStockToOthers } from "@/lib/services/central-stock.service";

/**
 * recordSale({ accountId, channelSku, qty })
 *
 * Logika inti sinkronisasi stok:
 *  1. Validasi input
 *  2. Cari varian produk via mapping SKU
 *  3. Kurangi stok di DB (atomik)
 *  4. Catat log penjualan
 *  5. Kirim update stok ke marketplace lain di background
 */
export async function recordSale({
  accountId,
  channelSku,
  qty,
  requestId,
}: {
  accountId: string;
  channelSku: string;
  qty: number | string;
  requestId?: string;
}) {
  const quantity = positiveQuantity.parse(qty);

  if (!channelSku) throw new Error("SKU wajib diisi.");
  if (!quantity || quantity <= 0) throw new Error("Jumlah tidak valid.");

  const account = await prisma.platformAccount.findUnique({
    where: { id: accountId },
  });
  if (!account) throw new Error("Akun tidak ditemukan.");

  const mapping = await prisma.productMapping.findUnique({
    where: { accountId_channelSku: { accountId, channelSku } },
    include: { variant: { include: { masterProduct: true } } },
  });

  if (!mapping) {
    throw new Error(
      `SKU "${channelSku}" belum di-mapping ke varian manapun untuk akun ini.`
    );
  }

  const variant = mapping.variant;
  if (!variant) {
    throw new Error(
      `SKU "${channelSku}" belum di-mapping ke varian untuk akun ini — penjualan tidak dapat mengurangi stok pusat.`
    );
  }
  const product = variant.masterProduct;

  if (product.businessId !== account.businessId) throw new Error("Mapping produk berbeda bisnis.");
  if (requestId !== undefined && (typeof requestId !== "string" || !requestId.trim() || requestId.length > 128))
    throw new Error("ID transaksi tidak valid.");
  const saleId = requestId ? "sale:" + crypto.createHash("sha256").update(JSON.stringify([accountId, requestId])).digest("hex") : crypto.randomUUID();
  const result = await prisma.$transaction(async (tx) => {
    if (requestId) {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${saleId}, 0))`;
      const existing = await tx.salesLog.findUnique({ where: { id: saleId } });
      if (existing) {
        if (existing.variantId !== variant.id || existing.qty !== quantity || existing.channelSku !== channelSku)
          throw new Error("ID transaksi sudah digunakan untuk penjualan berbeda.");
        return { variant: await tx.productVariant.findUniqueOrThrow({ where: { id: variant.id } }), entry: existing, already: true };
      }
    }
    // ANTI-OVERSELL (TUGAS 1): pengurangan memakai SATU statement atomik
    // "UPDATE ... WHERE stock >= qty" — bukan baca-validasi-lalu-tulis.
    // Dua penjualan bersamaan utk varian sama: hanya satu yang lolos bila stok
    // cuma cukup untuk satu; yang lain gagal jelas (tidak pernah minus).
    const deduct = await tx.productVariant.updateMany({
      where: { id: variant.id, stock: { gte: quantity } },
      data: { stock: { decrement: quantity } },
    });
    if (deduct.count === 0) {
      // Baca stok terkini sekali lagi HANYA untuk pesan (bukan validasi).
      const now = await tx.productVariant.findUnique({
        where: { id: variant.id },
        select: { stock: true },
      });
      throw new Error(
        `Stok tidak cukup. Sisa stok "${product.name}" (varian "${variant.sku}") tinggal ${now?.stock ?? 0}.`
      );
    }
    const updatedVariant = await tx.productVariant.findUniqueOrThrow({
      where: { id: variant.id },
    });

    const isCritical = updatedVariant.stock <= product.threshold;

    const allMappings = await tx.productMapping.findMany({
      where: { variantId: variant.id },
    });
    const otherListings = allMappings.length - 1;

    const entry = await tx.salesLog.create({
      data: {
        id: saleId,
        variantId: variant.id,
        accountId: account.id,
        channelSku,
        qty: quantity,
        stockAfter: updatedVariant.stock,
        critical: isCritical,
        text: `${quantity} pcs "${product.name}" (SKU ${channelSku}) terjual di ${account.label} — stok pusat jadi ${updatedVariant.stock}, target sinkronisasi ${otherListings} listing lain.`,
      },
    });

    // Audit trail: semua perubahan stok (termasuk penjualan manual/simulasi)
    // wajib tercatat di StockLedger.
    await tx.stockLedger.create({
      data: {
        id: crypto.randomUUID(),
        variantId: variant.id,
        changeQty: -quantity,
        reason: STOCK_REASONS.SALE,
        referenceId: entry.id,
        note: `Penjualan ${quantity} pcs (SKU ${channelSku}) di ${account.label}`,
        stockAfter: updatedVariant.stock,
        accountId: account.id,
      },
    });

    return { variant: updatedVariant, entry, already: false };
  });
  if (result.already) return result;

  // Sinkronisasi ke marketplace lain (background, non-blocking) — stok yang
  // didorong adalah stok efektif setelah buffer safety.
  pushVariantStockToOthers(variant.id, account.id).catch((err) =>
    console.error("[Sync] Unexpected error:", err)
  );

  return result;
}
