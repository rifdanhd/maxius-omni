import { prisma } from "@/lib/db/prisma";
import { withAuth, type AuthenticatedRequest } from "@/lib/utils/api";
import { assertResearchDatabase, RESEARCH_MODE, RESEARCH_ADMIN_ID, RESEARCH_BUSINESS_ID } from "@/lib/research/config";
import { scenarios, type Evidence, type ScenarioId } from "@/lib/research/scenarios";
import { runResearchScenario } from "@/lib/research/run";
import { adjustStockManually } from "@/lib/services/central-stock.service";
import { randomUUID } from "node:crypto";
import { createDemoOrder, transitionDemoOrder, setDemoSafetyStock, adjustDemoStock, type DemoOrderEvent } from "@/lib/research/order-lifecycle";
import { drainStockOutbox } from "@/lib/services/stock-outbox.service";
import { processDueSyncJobs } from "@/lib/services/sync-job.service";
import { effectiveStock } from "@/lib/services/stock-level.policy";

async function allowed(req: AuthenticatedRequest) {
  if (!RESEARCH_MODE || req.businessId !== RESEARCH_BUSINESS_ID || req.user.id !== RESEARCH_ADMIN_ID || req.user.role !== "admin") return false;
  assertResearchDatabase();
  const b = await prisma.business.findUnique({ where: { id: req.businessId } });
  if (b?.isDemo !== true) return false;
  return (await prisma.platformAccount.count({where:{businessId:req.businessId,OR:[{accessToken:{not:null}},{refreshToken:{not:null}},{appCredentialId:{not:null}}]}})) === 0;
}
const deny = () => Response.json({ error: "Akses khusus Admin Demo." }, { status: 403 });
export const GET = withAuth(async req => {
  if (!await allowed(req)) return deny();
  const businessId = req.businessId;
  const [variants, accounts, mappings, orders, ledger, jobs, logs] = await Promise.all([
    prisma.productVariant.findMany({ where: { masterProduct: { businessId, id: { startsWith: "research-product-" } } }, include: { masterProduct: { select: { name: true, threshold: true } } }, orderBy: { sku: "asc" } }),
    prisma.platformAccount.findMany({ where: { businessId }, select: { id: true, platform: true, label: true } }),
    prisma.productMapping.findMany({ where: { account: { businessId }, OR: [{ variantId: null }, { variantId: { startsWith: "research-product-" } }] }, select: { id: true, variantId: true, accountId: true, sellerSku: true, channelSku: true, platformStock: true, variantAttributes: true, platformTitle: true, updatedAt: true } }),
    prisma.order.findMany({ where: { account: { businessId } }, select: { id: true, orderNo: true, status: true, accountId: true, items: { select: { qty: true, channelSku: true, variantId: true, variant: { select: {sku: true} } } }, returnRequest:{select:{status:true,returnItem:{select:{id:true,qty:true,restockedAt:true,restockLedgerId:true}}}} }, orderBy: { createdAt: "desc" }, take: 150 }),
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
  if (body.action === "order_create") {
    const qty = Number(body.qty), count = Number(body.count);
    if (!Number.isSafeInteger(qty) || qty<1 || qty>10000 || ![1,2,5,10].includes(count) || typeof body.requestId!=="string" || !/^[0-9a-f-]{36}$/.test(body.requestId)) return error("Jumlah atau identitas permintaan tidak valid.");
    const variantId=String(body.variantId), accountId=String(body.accountId), alternate=body.alternateAccountId ? String(body.alternateAccountId) : accountId;
    const variant=await prisma.productVariant.findFirst({where:{id:variantId,masterProduct:{businessId:req.businessId,id:{startsWith:"research-product-"}}}});
    const valid=await prisma.productMapping.count({where:{variantId,accountId:{in:[accountId,alternate]},account:{businessId:req.businessId}}});
    if(!variant||valid<1||!await prisma.productMapping.findFirst({where:{variantId,accountId:alternate,account:{businessId:req.businessId}}})||!await prisma.productMapping.findFirst({where:{variantId,accountId,account:{businessId:req.businessId}}}))return error("SKU atau akun tidak terpetakan.");
    const settled=await Promise.allSettled(Array.from({length:count},(_,i)=>createDemoOrder({requestId:body.requestId+"-"+i,accountId:i%2?alternate:accountId,variantId,qty,userId:req.user.id})));
    const results=settled.flatMap(r=>r.status==="fulfilled"?[r.value]:[]);
    const accepted=results.filter(r=>r.applied).length,rejected=results.filter(r=>r.status==="ALLOCATION_REJECTED").length,duplicates=results.filter(r=>r.duplicate).length;
    return Response.json({message:"Pesanan: "+accepted+" dialokasikan, "+rejected+" ditolak lokal, "+duplicates+" duplikat, "+(count-results.length)+" gagal teknis.",results});
  }
  if (body.action === "order_event") {
    if(!["REPLAY","SHIP","CANCEL","RETURN_REQUEST","RETURN_RECEIVE"].includes(body.event)||typeof body.orderId!=="string")return error("Peristiwa tidak valid.");
    if(body.event==="RETURN_RECEIVE"&&body.confirm!==true)return error("Konfirmasi barang diterima dan layak jual diperlukan.");
    try { const result=await transitionDemoOrder(body.orderId,body.event as DemoOrderEvent,req.user.id); return Response.json({message:result.duplicate?"Notifikasi duplikat: saldo tidak berubah.":"Status "+result.status+"; stok "+result.before.stock+" → "+result.after.stock+"; version "+result.before.version+" → "+result.after.version+".",result}); } catch(e) { const message=e instanceof Error?e.message:""; return error(["Pesanan demo tidak ditemukan.","Hanya pesanan demo satu SKU yang didukung.","Keputusan alokasi tidak tersedia.","Pesanan tidak mempunyai alokasi yang sah.","Status pesanan tidak memungkinkan pengiriman.","Pesanan yang sudah dikirim tidak boleh dibatalkan untuk memulihkan stok.","Retur hanya untuk pesanan yang sudah dikirim.","Ajukan retur sebelum mengonfirmasi penerimaan barang."].includes(message)?message:"Peristiwa gagal diproses; periksa status pesanan dan log lokal."); }
  }
  if(body.action==="safety_stock"){
    if(typeof body.requestId!=="string"||!/^[0-9a-f-]{36}$/.test(body.requestId)||typeof body.note!=="string"||!body.note.trim()||body.note.length>250)return error("Alasan atau identitas tidak valid.");
    const variant=await prisma.productVariant.findFirst({where:{id:String(body.variantId),masterProduct:{businessId:req.businessId,id:{startsWith:"research-product-"}}}});
    if(!variant)return error("Varian tidak valid.");
    try { await setDemoSafetyStock(variant.id,Number(body.value),req.user.id,body.requestId,body.note);return Response.json({message:"Stok pengaman diperbarui tanpa mengubah jumlah fisik."}); }catch{return error("Pengaturan stok pengaman tidak valid atau gagal.");}
  }
  if(body.action==="sync_mock") {
    const variant=await prisma.productVariant.findFirst({where:{id:String(body.variantId),masterProduct:{businessId:req.businessId,id:{startsWith:"research-product-"}}}});
    if(!variant)return error("Varian tidak valid.");
    const dispatched=await drainStockOutbox(100,req.businessId,variant.id);
    const result=await processDueSyncJobs({businessId:req.businessId,variantId:variant.id,pusher:async job=>{
      const stock=await prisma.productVariant.findUniqueOrThrow({where:{id:variant.id}});
      const updated=await prisma.productMapping.updateMany({where:{accountId:job.accountId,channelSku:job.channelSku,variantId:variant.id,account:{businessId:req.businessId}},data:{platformStock:effectiveStock(stock.stock,stock.safetyStock)}});
      return updated.count===1?{success:true}:{success:false,error:"Mapping mock berubah atau tidak tersedia."};
    }});
    return Response.json({message:"Worker mock diproses; "+dispatched+" event outbox diambil. Bukan pengiriman API asli.",result});
  }
  if(body.action==="demo_labels") {
    const names=["Maxspeed Indonesia","Raxen Indonesia","Kaos Kaki Sport","Elite Sock"];
    for(const platform of ["SHOPEE","TIKTOK_SHOP"])for(let i=0;i<names.length;i++)await prisma.platformAccount.updateMany({where:{id:"research-"+platform+"-"+i,businessId:req.businessId},data:{label:(platform==="TIKTOK_SHOP"&&i===1?"Raxen.id":names[i])+" (Simulasi)"}});
    return Response.json({message:"Nama delapan akun demo diselaraskan."});
  }
  if (body.action === "mapping") {
    const mapping = await prisma.productMapping.findFirst({ where: { id: String(body.mappingId), account: { businessId: req.businessId }, OR: [{ variantId: null }, { variantId: { startsWith: "research-product-" } }] } });
    const variant = await prisma.productVariant.findFirst({ where: { id: String(body.variantId), masterProduct: { businessId: req.businessId, id: { startsWith: "research-product-" } } } });
    if (!mapping || !variant) return error("Mapping atau varian tidak valid.");
    await prisma.productMapping.update({ where: { id: mapping.id }, data: { variantId: variant.id, origin: "manual" } });
    return Response.json({ ok: true });
  }
  if (body.action === "adjust") {
    const qty = Number(body.qty);
    if (typeof body.variantId !== "string" || !Number.isSafeInteger(qty) || qty < 1 || qty > 10000 || !["IN","OUT"].includes(body.direction) || typeof body.expectedVersion !== "number" || !Number.isSafeInteger(body.expectedVersion) || body.expectedVersion < 0) return error("Input atau versi penyesuaian tidak valid.");
    if (typeof body.requestId !== "string" || !/^[0-9a-f-]{36}$/.test(body.requestId)) return error("Request ID tidak valid.");
    if (typeof body.note !== "string" || !body.note.trim() || body.note.length > 250) return error("Alasan penyesuaian wajib diisi (maksimum 250 karakter).");
    try {
      const result = await adjustDemoStock({variantId:body.variantId,qty,direction:body.direction,note:body.note,requestId:body.requestId,expectedVersion:body.expectedVersion,userId:req.user.id});
      return Response.json(result,{status:result.ok?200:result.code==="VERSION_CONFLICT"||result.code==="REQUEST_MISMATCH"?409:400});
    } catch (e) {
      if (e instanceof Error && e.message === "Varian demo tidak ditemukan.") return error(e.message);
      return Response.json({error:"Penyesuaian gagal diproses; periksa log lokal sebelum mencoba kembali."},{status:500});
    }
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
