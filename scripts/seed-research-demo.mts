import bcrypt from "bcryptjs";
import { assertResearchDatabase, RESEARCH_ADMIN_ID, RESEARCH_BUSINESS_ID } from "@/lib/research/config";
assertResearchDatabase();
const { prisma } = await import("@/lib/db/prisma");
const password = process.env.RESEARCH_ADMIN_PASSWORD;
if (!password || password.length < 16) throw new Error("RESEARCH_ADMIN_PASSWORD minimal 16 karakter.");
try {
  if (await prisma.business.count({ where: { isDemo: false, account: { some: {} } } })) throw new Error("Database berisi akun non-demo.");
  const hash = await bcrypt.hash(password, 12);
  await prisma.$transaction(async tx => {
    await tx.business.upsert({ where: { id: RESEARCH_BUSINESS_ID }, create: { id: RESEARCH_BUSINESS_ID, name: "Maxius — Demo Penelitian Maxspeed", isDemo: true }, update: {} });
    const business = await tx.business.findUniqueOrThrow({ where: { id: RESEARCH_BUSINESS_ID } });
    if (!business.isDemo) throw new Error("Business bukan demo.");
    await tx.user.upsert({ where: { id: RESEARCH_ADMIN_ID }, create: { id: RESEARCH_ADMIN_ID, username: "admin-demo", passwordHash: hash }, update: { passwordHash: hash, tokenVersion: { increment: 1 } } });
    await tx.userBusiness.upsert({ where: { userId_businessId: { userId: RESEARCH_ADMIN_ID, businessId: RESEARCH_BUSINESS_ID } }, create: { userId: RESEARCH_ADMIN_ID, businessId: RESEARCH_BUSINESS_ID, role: "admin" }, update: { role: "admin" } });
    await tx.inventorySetting.upsert({ where: { businessId: RESEARCH_BUSINESS_ID }, create: { id: "research-inventory", businessId: RESEARCH_BUSINESS_ID, stockBaselineReady: true, stockPushEnabled: false }, update: { stockPushEnabled: false } });
    const names = ["Maxspeed Indonesia", "Raxen Indonesia", "Kaos Kaki Sport", "Elite Sock"];
    for (const platform of ["SHOPEE", "TIKTOK_SHOP"]) for (let i = 0; i < names.length; i++) {
      const id = "research-" + platform + "-" + i;
      await tx.platformAccount.upsert({ where: { id }, create: { id, platform, label: (platform === "TIKTOK_SHOP" && i === 1 ? "Raxen.id" : names[i]) + " (Simulasi)", businessId: RESEARCH_BUSINESS_ID, stockPushEnabled: false }, update: { label: (platform === "TIKTOK_SHOP" && i === 1 ? "Raxen.id" : names[i]) + " (Simulasi)" } });
    }
    for (const [i, color] of ["BLUE", "BLACK", "WHITE"].entries()) {
      const id = "research-product-" + i;
      await tx.masterProduct.upsert({ where: { id }, create: { id, name: "Kaos Kaki Sport " + color, category: "Kaos Kaki", businessId: RESEARCH_BUSINESS_ID }, update: {} });
      for (const size of ["M", "L"]) {
        const variantId = id + "-" + size;
        const sku = "MAX-KK-" + color + "-" + size;
        const stock = i === 0 && size === "M" ? 240 : 60;
        await tx.productVariant.upsert({ where: { id: variantId }, create: { id: variantId, sku, name: color + ", " + size, stock, safetyStock: i===0 && size==="M" ? 0 : 5, masterProductId: id }, update: {} });
        for (const [j, platform] of ["SHOPEE", "TIKTOK_SHOP"].entries()) for (let k = 0; k < 4; k++) {
          const accountId = "research-" + platform + "-" + k;
          const productId = String(100000 + i * 100 + k);
          const modelId = String(200000 + i * 100 + k * 10 + (size === "M" ? 1 : 2));
          const channelSku = platform === "SHOPEE" ? productId + ":" + modelId : modelId;
          const initial = i === 0 && size === "M" && k === 0 ? (j === 0 ? 999 : 8888) : stock;
          await tx.productMapping.upsert({ where: { accountId_channelSku: { accountId, channelSku } }, create: { accountId, channelSku, sellerSku: j === 0 ? null : sku, platformSkuId: modelId, platformProductId: productId, variantId: k === 3 && i === 2 ? null : variantId, variantAttributes: color + ", " + size, platformStock: initial, platformTitle: "Kaos Kaki Sport " + color, updatedAt: new Date() }, update: {} });
        }
      }
    }
  });
  console.log("Dataset sintetis penelitian berhasil disiapkan. Admin: admin-demo");
} finally { await prisma.$disconnect(); }
