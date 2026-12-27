import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { assertResearchDatabase, RESEARCH_ADMIN_ID, RESEARCH_BUSINESS_ID } from "@/lib/research/config";
import type { Evidence } from "@/lib/research/scenarios";
assertResearchDatabase();
const { prisma } = await import("@/lib/db/prisma");
const { runResearchScenario } = await import("@/lib/research/run");
const { scenarios, criticalScenarios } = await import("@/lib/research/scenarios");
const evidence: Evidence[] = [];
try {
  assert.equal(await prisma.platformAccount.count({ where: { businessId: RESEARCH_BUSINESS_ID } }), 8);
  assert.equal(await prisma.platformAccount.count({ where: { businessId: RESEARCH_BUSINESS_ID, OR: [{ accessToken: { not: null } }, { refreshToken: { not: null } }, { appCredentialId: { not: null } }] } }), 0);
  let failures = 0;
  for (const [id] of scenarios) {
    const repetitions = criticalScenarios.includes(id) ? 10 : 1;
    for (let i=0;i<repetitions;i++) {
      const r = await runResearchScenario(id, RESEARCH_ADMIN_ID);
      evidence.push(r);
      console.log(id, i+1, r.status, r.durationMs, r.id);
      if (r.status === "FAIL" || r.status === "NOT_TESTED") failures++;
      if(id==="U04") { assert.equal(r.initial,5); assert.equal(r.final,1); assert.equal(r.initialVersion,1); assert.equal(r.finalVersion,2); assert.equal(r.ledger?.length,1); assert.equal(r.ledger?.[0].changeQty,-4); }
      if(id==="U05") {
        const ten=await runResearchScenario(id, RESEARCH_ADMIN_ID,10);
        evidence.push(ten);
        if(ten.status!=="PASS") failures++;
        assert.equal(ten.initialVersion,1); assert.equal(ten.finalVersion,10);
      }
    }
  }
  const tiktok=await runResearchScenario("U03",RESEARCH_ADMIN_ID,5,"TIKTOK_SHOP");
  evidence.push(tiktok);
  if(tiktok.status!=="PASS") failures++;
  assert.equal(failures, 0);
} finally {
  writeFileSync("research-evidence-ci.json",JSON.stringify(evidence,null,2));
  await prisma.$disconnect();
}
