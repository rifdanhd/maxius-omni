import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createDemoOrder, transitionDemoOrder, setDemoSafetyStock } from "./order-lifecycle";
import { prisma } from "@/lib/db/prisma";
import { assertResearchDatabase, RESEARCH_BUSINESS_ID } from "./config";
import { type Evidence, type ScenarioId, type ResearchMetrics } from "./scenarios";
import { deductStockForOrder, recordManualStockMovement, restoreStockForCanceledOrder, STOCK_REASONS } from "@/lib/services/central-stock.service";
import { processDueSyncJobs, retrySingleSyncJob, type SyncJobPusher } from "@/lib/services/sync-job.service";
import { drainStockOutbox } from "@/lib/services/stock-outbox.service";
import { effectiveStock } from "@/lib/services/stock-level.policy";

function applicationCommit() {
  const configured = process.env.RESEARCH_BUILD_COMMIT ?? process.env.GITHUB_SHA;
  if (configured && /^[a-f0-9]{40}$/.test(configured)) return configured;
  try { const value = execFileSync("git", ["rev-parse","HEAD"], { encoding: "utf8", timeout: 2000, stdio: ["ignore","pipe","ignore"] }).trim(); return /^[a-f0-9]{40}$/.test(value) ? value : "tidak tersedia"; } catch { return "tidak tersedia"; }
}

export async function runResearchScenario(scenario: ScenarioId, userId: string, count: 5 | 10 = 5, platform = "SHOPEE"): Promise<Evidence> {
  assertResearchDatabase();
  const id = randomUUID(), start = Date.now();
  const initial = scenario === "U04" ? 5 : scenario === "U05" ? count - 1 : scenario === "U08" ? 2 : 240;
  const accountIds = ["research-SHOPEE-0", "research-TIKTOK_SHOP-0"];
  const actualAccount = platform === "TIKTOK_SHOP" ? accountIds[1] : accountIds[0];
  const evidence: Evidence = { id, scenario, status: "NOT_TESTED", kind: "simulasi", input: "", initial, expected: "", actual: "", final: null, durationMs: 0, references: [], timestamp: new Date().toISOString(), commit: applicationCommit(), scope: "database_local_mock" };
  const variantId = "research-run-" + id;
  try {
    {
      await prisma.$transaction(async tx => {
        await tx.masterProduct.create({ data: { id: variantId, name: "Fixture " + scenario + " " + id.slice(0,8), businessId: RESEARCH_BUSINESS_ID, category: "Pengujian" } });
        await tx.productVariant.create({ data: { id: variantId, sku: "TEST-" + id, masterProductId: variantId, stock: initial, version: 1 } });
        for (const [i, accountId] of accountIds.entries()) await tx.productMapping.create({ data: { accountId, channelSku: id + ":" + i, sellerSku: i ? "TEST-" + id : null, platformStock: i ? 8888 : 999, variantId, updatedAt: new Date() } });
      });
      const fresh = () => prisma.productVariant.findUniqueOrThrow({ where: { id: variantId } });
      evidence.initialVersion = (await fresh()).version;
      const createOrder = (qty: number, idx: number, accountId = actualAccount) => createDemoOrder({ requestId: id + "-" + idx, accountId, variantId, qty, userId });
      const makeOrder = async (qty: number, idx: number, status = "AWAITING_SHIPMENT") => {
        const oid = id + "-order-" + idx;
        const accountId = scenario === "U04" || scenario === "U05" ? accountIds[idx % 2] : actualAccount;
        await prisma.order.create({ data: { id: oid, orderNo: oid, status, accountId, updatedAt: new Date(), items: { create: { id: oid + "-item", qty, channelSku: id + ":" + accountIds.indexOf(accountId), variantId } } } });
        evidence.references.push(oid);
        return oid;
      };
      let pass = false;
      const metrics: ResearchMetrics = { ledgerDifference: 0, duplicateMutations: 0, negativeMutations: 0 };
      if (scenario === "U01") {
        const mappings = await prisma.productMapping.findMany({ where: { variantId } });
        evidence.input = "Dua akun, Shopee seller SKU kosong, TikTok SKU internal";
        evidence.expected = "Dua mapping valid ke satu varian dan seller SKU Shopee tetap kosong";
        evidence.actual = JSON.stringify(mappings.map(m => ({ id: m.id, accountId: m.accountId, sellerSku: m.sellerSku, variantId: m.variantId })));
        evidence.references.push(...mappings.map(m => m.id));
        metrics.mappingTested = 2;
        metrics.mappingCorrect = mappings.filter(m => m.variantId === variantId && ((m.accountId === accountIds[0] && m.sellerSku === null) || (m.accountId === accountIds[1] && m.sellerSku === "TEST-" + id))).length;
        pass = mappings.length === 2 && metrics.mappingCorrect === 2;
      } else if (scenario === "U02") {
        evidence.input = "+10 unit, request id unik";
        evidence.expected = "Saldo 250, satu mutasi +10";
        const r = await recordManualStockMovement({ variantId, direction: "IN", qty: 10, reasonLabel: "Barang masuk simulasi", requestId: id, userId });
        evidence.actual = JSON.stringify(r);
        pass = r.ok && (await fresh()).stock === 250;
      } else if (scenario === "U03" || scenario === "U04" || scenario === "U05" || scenario === "U06" || scenario === "U08") {
        const qty = scenario === "U04" ? 4 : scenario === "U08" ? 3 : scenario === "U05" ? 1 : 10;
        const n = scenario === "U04" ? 2 : scenario === "U05" ? count : scenario === "U06" ? 3 : 1;
        const results = await Promise.all(Array.from({length:n},(_,i)=>createOrder(qty,scenario==="U06"?0:i,scenario==="U04"||scenario==="U05"?accountIds[i%2]:actualAccount)));
        evidence.references.push(...new Set(results.map(r=>r.orderId)));
        evidence.input = n + " permintaan × " + qty + " unit; " + (scenario === "U06" ? "order ID sama" : "order ID berbeda");
        const desired = scenario === "U08" ? initial : scenario === "U04" ? 1 : scenario === "U05" ? 0 : initial - qty;
        const expectedMoves = scenario === "U08" ? 0 : scenario === "U05" ? count-1 : 1;
        evidence.expected = "Saldo " + desired + ", version " + (evidence.initialVersion + expectedMoves) + ", alokasi sah " + expectedMoves + ", tanpa mutasi ganda";
        const ledger = await prisma.stockLedger.findMany({ where: { variantId, reason: "ORDER" } });
        const current = await fresh();
        const accepted = results.filter(r=>r.applied).length;
        const rejected = results.filter(r=>r.status==="ALLOCATION_REJECTED").length;
        const duplicates = results.filter(r=>r.duplicate).length;
        evidence.actual = JSON.stringify({ results, accepted, rejected, duplicates, stock:current.stock, version:current.version, mutations:ledger.length });
        pass = current.stock === desired && current.version === evidence.initialVersion + expectedMoves && ledger.reduce((s,l) => s + l.changeQty, 0) === desired - initial && ledger.length === expectedMoves && accepted===expectedMoves && rejected===(scenario==="U06"?0:n-expectedMoves) && duplicates===(scenario==="U06"?n-1:0);
      } else if (scenario === "U07") {
        evidence.input = "Status CANCELLED datang sebelum pemrosesan order";
        evidence.expected = "Saldo tidak berubah";
        const oid = await makeOrder(10, 0, "CANCELLED");
        const restored = await restoreStockForCanceledOrder(oid, STOCK_REASONS.ORDER_CANCELLED);
        const deducted = await deductStockForOrder(oid);
        evidence.actual = JSON.stringify({ restored, deducted });
        pass = (await fresh()).stock === initial && await prisma.stockLedger.count({ where: { variantId } }) === 0;
      } else if (scenario === "U15" || scenario === "U16" || scenario === "U17") {
        const created = await createOrder(10, 0);
        if (!created.applied) throw new Error("Alokasi fixture gagal.");
        evidence.references.push(created.orderId);
        const events = [];
        if (scenario === "U15") {
          evidence.input = "Alokasi 10, dua notifikasi pengiriman";
          evidence.expected = "Saldo 230, hanya satu mutasi keluar, version 2";
          events.push(await transitionDemoOrder(created.orderId,"SHIP",userId),await transitionDemoOrder(created.orderId,"SHIP",userId));
          pass = events.every(e=>e.after.stock===230&&e.after.version===2) && events[1].duplicate;
        } else if (scenario === "U16") {
          evidence.input = "Alokasi 10, dua pembatalan bersamaan, replay alokasi";
          evidence.expected = "Saldo kembali 240, version 3, satu restore";
          events.push(...await Promise.all([transitionDemoOrder(created.orderId,"CANCEL",userId),transitionDemoOrder(created.orderId,"CANCEL",userId)]));
          events.push(await transitionDemoOrder(created.orderId,"REPLAY",userId));
          pass = events.every(e=>e.after.stock===240&&e.after.version===3) && events.filter(e=>!e.duplicate).length===1;
        } else {
          evidence.input = "Alokasi 10, kirim, ajukan retur, verifikasi retur, ulangi verifikasi";
          evidence.expected = "Pengajuan tidak mengubah saldo 230; setelah verifikasi 240, version 3, satu restock";
          events.push(await transitionDemoOrder(created.orderId,"SHIP",userId),await transitionDemoOrder(created.orderId,"RETURN_REQUEST",userId));
          events.push(...await Promise.all([transitionDemoOrder(created.orderId,"RETURN_RECEIVE",userId),transitionDemoOrder(created.orderId,"RETURN_RECEIVE",userId)]));
          pass = events.slice(0,2).every(e=>e.after.stock===230&&e.after.version===2) && events.slice(2).every(e=>e.after.stock===240&&e.after.version===3) && events.slice(2).filter(e=>!e.duplicate).length===1;
        }
        const entries = await prisma.stockLedger.findMany({where:{variantId}});
        pass = pass && entries.filter(l=>l.reason==="ORDER").length===1 && entries.length===(scenario==="U15"?1:2);
        evidence.actual = JSON.stringify({created,events,mutations:entries.map(l=>({reason:l.reason,changeQty:l.changeQty,stockAfter:l.stockAfter}))});
      } else if (scenario === "U18") {
        evidence.input = "Barang masuk +10, pengaman 245, pesanan 6 dan pesanan 5";
        evidence.expected = "Saldo 250 setelah masuk, tersedia 5; pesanan 6 ditolak, pesanan 5 sah, saldo akhir 245; tersedia 0";
        const adjust = await recordManualStockMovement({variantId,direction:"IN",qty:10,reasonLabel:"Barang masuk U18",requestId:id,userId});
        const safety = await setDemoSafetyStock(variantId,245,userId,id+"-safety","Stok pengaman U18");
        const reject = await createOrder(6,0), accept = await createOrder(5,1);
        evidence.references.push(reject.orderId,accept.orderId);
        const result = await fresh();
        pass = adjust.ok && safety.after.stock===250 && safety.after.safetyStock===245 && reject.status==="ALLOCATION_REJECTED" && accept.applied && result.stock===245 && effectiveStock(result.stock,result.safetyStock)===0;
        evidence.actual = JSON.stringify({adjust,safety,reject,accept,stock:result.stock,safetyStock:result.safetyStock,available:effectiveStock(result.stock,result.safetyStock),version:result.version});
      } else {
        evidence.input = "Worker SyncJob + adapter mock database, dua kanal";
        evidence.expected = scenario === "U12" ? "Pengiriman berhasil namun readback tidak cocok" : scenario === "U10" ? "Timeout tercatat, retry pulih" : scenario === "U11" ? "Retry menggunakan stok terbaru" : scenario === "U14" ? "Job PROCESSING usang dipulihkan" : "Mock dikirim dan readback cocok";
        const mappings = await prisma.productMapping.findMany({ where: { variantId } });
        metrics.diffBefore = mappings.reduce((sum,m) => sum + Math.abs((m.platformStock ?? 0) - initial), 0);
        const movement = await recordManualStockMovement({ variantId, direction: "IN", qty: 1, reasonLabel: "Pemicu outbox simulasi", requestId: id + "-outbox", userId });
        if (!movement.ok) throw new Error("Mutasi pemicu gagal");
        let commitObservedAt = Date.now();
        metrics.outboxEvents = await drainStockOutbox(100, RESEARCH_BUSINESS_ID, variantId);
        if (!metrics.outboxEvents) throw new Error("Outbox tidak menghasilkan event");
        const pusher: SyncJobPusher = async job => {
          const v = await fresh();
          if (scenario !== "U12") await prisma.productMapping.update({ where: { accountId_channelSku: { accountId: job.accountId, channelSku: job.channelSku } }, data: { platformStock: effectiveStock(v.stock, v.safetyStock) } });
          return { success: true };
        };
        const opts = { businessId: RESEARCH_BUSINESS_ID, variantId };
        let first: unknown = null;
        if (scenario === "U10" || scenario === "U11") {
          first = await processDueSyncJobs({ ...opts, pusher: async () => { throw new Error("Timeout mock"); } });
          if (scenario === "U11") { const m = await recordManualStockMovement({ variantId, direction: "IN", qty: 10, reasonLabel: "Stok berubah sebelum retry", requestId: id, userId }); if (!m.ok) throw new Error("Mutasi sebelum retry gagal"); commitObservedAt = Date.now(); }
          const jobs = await prisma.syncJob.findMany({ where: { variantId, status: { in: ["PENDING", "FAILED"] } } });
          for (const job of jobs) await retrySingleSyncJob(job.id, { pusher, businessId: RESEARCH_BUSINESS_ID });
        } else {
          if (scenario === "U14") {
            await prisma.syncJob.updateMany({ where: { variantId }, data: { status: "PROCESSING", updatedAt: new Date(Date.now() - 600_000) } });
          }
          first = await processDueSyncJobs({ ...opts, pusher });
        }
        const jobs = await prisma.syncJob.findMany({ where: { variantId } });
        const after = await prisma.productMapping.findMany({ where: { variantId } });
        const target = effectiveStock((await fresh()).stock, (await fresh()).safetyStock);
        const verified = after.filter(m => m.platformStock === target).length;
        const sent = jobs.filter(j => j.status === "SUCCESS").length;
        metrics.diffAfter = after.reduce((sum,m) => sum + Math.abs((m.platformStock ?? 0) - target), 0);
        metrics.validPairs = after.length; metrics.consistentPairs = verified; metrics.sent = sent; metrics.verified = after.filter(m => m.platformStock === target && jobs.some(j => j.accountId === m.accountId && j.channelSku === m.channelSku && j.status === "SUCCESS")).length;
        if (metrics.verified === after.length) metrics.consistencyMs = Date.now() - commitObservedAt;
        if (scenario === "U10" || scenario === "U11") { metrics.recoveryFailed = first && typeof first === "object" && "pendingRetry" in first ? Number(first.pendingRetry) : 0; metrics.recoverySucceeded = Math.min(metrics.recoveryFailed, metrics.verified); }
        evidence.references.push(...jobs.map(j => j.id));
        evidence.actual = JSON.stringify({ first, sent, verified, target, readback: after.map(m => ({ accountId: m.accountId, stock: m.platformStock })), jobs: jobs.map(j => ({ id: j.id, status: j.status, retryCount: j.retryCount })) });
        pass = sent === 2 && (scenario === "U12" ? verified === 0 : verified === 2);
        if (scenario === "U10" || scenario === "U11") pass = pass && Boolean(first && typeof first === "object" && "pendingRetry" in first && Number(first.pendingRetry) === 2);
        if (scenario === "U14") pass = pass && Boolean(first && typeof first === "object" && "requeued" in first && Number(first.requeued) >= 2);
      }
      const final = await fresh();
      evidence.final = final.stock;
      evidence.finalVersion = final.version;
      const ledger = await prisma.stockLedger.findMany({ where: { variantId }, orderBy: { createdAt: "asc" } });
      evidence.references.push(variantId, ...ledger.map(l => l.id));
      evidence.ledger = ledger.map(l=>({id:l.id,reason:l.reason,changeQty:l.changeQty,stockAfter:l.stockAfter,referenceId:l.referenceId,createdAt:l.createdAt.toISOString()}));
      evidence.outboxCount = await prisma.stockOutbox.count({ where:{variantId,businessId:RESEARCH_BUSINESS_ID} });
      metrics.ledgerDifference = Math.abs(initial + ledger.reduce((sum, l) => sum + l.changeQty, 0) - evidence.final);
      metrics.negativeMutations = ledger.filter(l => l.stockAfter < 0).length;
      const eventKeys = ledger.filter(l => l.referenceId !== null).map(l => l.reason + ":" + l.referenceId);
      metrics.duplicateMutations = eventKeys.length - new Set(eventKeys).size;
      evidence.metrics = metrics;
      const reconciled = evidence.outboxCount === ledger.length && metrics.ledgerDifference === 0 && metrics.negativeMutations === 0 && metrics.duplicateMutations === 0;
      evidence.status = pass && reconciled ? (["U06","U07","U11","U14"].includes(scenario) ? "PARTIAL" : "PASS") : "FAIL";
      if (evidence.status === "PARTIAL") evidence.actual += " | Jalur service/mock diuji; webhook HTTP, pusher produksi atau proses worker nyata belum diuji.";
      if (!reconciled) evidence.actual += " | Invarian ledger/outbox tidak cocok.";
      if (scenario === "U13") evidence.actual += " | Pembacaan ulang snapshot mock; readback API marketplace resmi belum diuji."
    }
  } catch (err) {
    evidence.status = "FAIL";
    evidence.actual = err instanceof Error ? err.name + ": operasi gagal (lihat log server)" : "Operasi gagal";
    console.error("[research scenario]", id, err instanceof Error ? err.name : "unknown");
  } finally {
    evidence.durationMs = Date.now() - start;
    await prisma.syncLog.create({ data: { id, accountId: accountIds[0], direction: "in", kind: "RESEARCH_RUN", status: evidence.status, message: scenario, payload: JSON.stringify(evidence) } });
  }
  return evidence;
}
