import { prisma } from "@/lib/db/prisma";
import { withAuth, type AuthenticatedRequest } from "@/lib/utils/api";
import { assertResearchDatabase, RESEARCH_MODE, RESEARCH_ADMIN_ID, RESEARCH_BUSINESS_ID } from "@/lib/research/config";
import { scenarios, type Evidence, type ScenarioId } from "@/lib/research/scenarios";
import { runResearchScenario } from "@/lib/research/run";
import { recordManualStockMovement, adjustStockManually } from "@/lib/services/central-stock.service";
import { randomUUID } from "node:crypto";

async function allowed(req: AuthenticatedRequest) {
  if (!RESEARCH_MODE || req.businessId !== RESEARCH_BUSINESS_ID || req.user.id !== RESEARCH_ADMIN_ID || req.user.role !== "admin") return false;
  assertResearchDatabase();
  const b = await prisma.business.findUnique({ where: { id: req.businessId } });
  return b?.isDemo === true;
}
const deny = () => Response.json({ error: "Akses khusus Admin Demo." }, { status: 403 });
export const GET = withAuth(async req => {
  if (!await allowed(req)) return deny();
  const businessId = req.businessId;
  const [variants, accounts, mappings, orders, ledger, jobs, logs] = await Promise.all([
    prisma.productVariant.findMany({ where: { masterProduct: { businessId, id: { startsWith: "research-product-" } } }, include: { masterProduct: { select: { name: true } } }, orderBy: { sku: "asc" } }),
    prisma.platformAccount.findMany({ where: { businessId }, select: { id: true, platform: true, label: true } }),
    prisma.productMapping.findMany({ where: { account: { businessId }, OR: [{ variantId: null }, { variantId: { startsWith: "research-product-" } }] }, select: { id: true, variantId: true, accountId: true, sellerSku: true, channelSku: true, platformStock: true, variantAttributes: true, platformTitle: true } }),
    prisma.order.findMany({ where: { account: { businessId } }, select: { id: true, orderNo: true, status: true, accountId: true, items: { select: { qty: true, channelSku: true } } }, orderBy: { createdAt: "desc" }, take: 150 }),
    prisma.stockLedger.findMany({ where: { variant: { masterProduct: { businessId } } }, orderBy: { createdAt: "desc" }, take: 200 }),
    prisma.syncJob.findMany({ where: { account: { businessId } }, orderBy: { updatedAt: "desc" }, take: 200 }),
    prisma.syncLog.findMany({ where: { account: { businessId }, kind: "RESEARCH_RUN" }, orderBy: { createdAt: "desc" } })
  ]);
  const runs: Evidence[] = logs.flatMap(l => { try { return [JSON.parse(l.payload ?? "") as Evidence]; } catch { return []; } });
  return Response.json({ variants, accounts, mappings, orders, ledger, jobs, runs });
});
export const POST = withAuth(async req => {
  if (!await allowed(req)) return deny();
  const body = await req.json();
  const error = (message: string) => Response.json({ error: message }, { status: 400 });
  if (body.action === "run") {
    if (!scenarios.some(([id]) => id === body.scenario)) return error("Skenario tidak valid.");
    return Response.json(await runResearchScenario(body.scenario as ScenarioId, req.user.id, body.count === 10 ? 10 : 5, body.platform === "TIKTOK_SHOP" ? "TIKTOK_SHOP" : "SHOPEE"));
  }
  if (body.action === "mapping") {
    const mapping = await prisma.productMapping.findFirst({ where: { id: String(body.mappingId), account: { businessId: req.businessId }, OR: [{ variantId: null }, { variantId: { startsWith: "research-product-" } }] } });
    const variant = await prisma.productVariant.findFirst({ where: { id: String(body.variantId), masterProduct: { businessId: req.businessId, id: { startsWith: "research-product-" } } } });
    if (!mapping || !variant) return error("Mapping atau varian tidak valid.");
    await prisma.productMapping.update({ where: { id: mapping.id }, data: { variantId: variant.id, origin: "manual" } });
    return Response.json({ ok: true });
  }
  if (body.action === "adjust") {
    const variant = await prisma.productVariant.findFirst({ where: { id: String(body.variantId), masterProduct: { businessId: req.businessId, id: { startsWith: "research-product-" } } } });
    const qty = Number(body.qty);
    if (!variant || !Number.isSafeInteger(qty) || qty < 1 || qty > 10000 || !["IN", "OUT"].includes(body.direction)) return error("Input penyesuaian tidak valid.");
    if (body.direction === "OUT" && variant.stock - variant.safetyStock < qty) return error("Stok tersedia tidak mencukupi.");
    if (typeof body.requestId !== "string" || !/^[0-9a-f-]{36}$/.test(body.requestId)) return error("Request ID tidak valid.");
    const r = await recordManualStockMovement({ variantId: variant.id, direction: body.direction, qty, reasonLabel: "Penyesuaian demo", requestId: body.requestId, userId: req.user.id });
    return Response.json(r, { status: r.ok ? 200 : 400 });
  }
  if (body.action === "reset") {
    if (body.confirm !== true) return error("Konfirmasi reset diperlukan.");
    // Reset contoh observasi saja; fixture pengujian dan bukti tetap utuh.
    const variantId = "research-product-0-M";
    const v = await prisma.productVariant.findFirst({ where: { id: variantId, masterProduct: { businessId: req.businessId } } });
    if (!v) return error("Dataset belum disiapkan.");
    const r = await adjustStockManually({ variantId, newStock: 240, adjustedByUserId: req.user.id, note: "Reset contoh observasi demo " + randomUUID() });
    if (!r.ok) return error("Reset gagal.");
    for (const [platform, stock] of [["SHOPEE",999],["TIKTOK_SHOP",8888]] as const) await prisma.productMapping.updateMany({ where: { variantId, accountId: "research-" + platform + "-0", account: { businessId: req.businessId } }, data: { platformStock: stock } });
    return Response.json({ ok: true });
  }
  if (body.action === "reconcile") {
    // Mock readback: tidak ada jaringan marketplace; hanya snapshot akun sintetis.
    const v = await prisma.productVariant.findFirst({ where: { id: String(body.variantId), masterProduct: { businessId: req.businessId, id: { startsWith: "research-product-" } } } });
    if (!v) return error("Varian tidak valid.");
    await prisma.productMapping.updateMany({ where: { variantId: v.id, account: { businessId: req.businessId } }, data: { platformStock: Math.max(0, v.stock - v.safetyStock) } });
    return Response.json({ ok: true });
  }
  return error("Aksi tidak dikenal.");
});
