import assert from "node:assert/strict";
import { assertResearchDatabase, RESEARCH_ADMIN_ID, RESEARCH_BUSINESS_ID } from "@/lib/research/config";
assertResearchDatabase();
const { prisma } = await import("@/lib/db/prisma");
const { runResearchScenario } = await import("@/lib/research/run");
const { scenarios } = await import("@/lib/research/scenarios");
try {
  assert.equal(await prisma.platformAccount.count({ where: { businessId: RESEARCH_BUSINESS_ID } }), 8);
  assert.equal(await prisma.platformAccount.count({ where: { businessId: RESEARCH_BUSINESS_ID, OR: [{ accessToken: { not: null } }, { refreshToken: { not: null } }, { appCredentialId: { not: null } }] } }), 0);
  let failures = 0;
  for (const [id] of scenarios) {
    const r = await runResearchScenario(id, RESEARCH_ADMIN_ID);
    console.log(id, r.status, r.durationMs, r.id);
    if (id === "U13") assert.equal(r.status, "NOT_TESTED");
    else if (r.status === "FAIL" || r.status === "NOT_TESTED") failures++;
  }
  const ten = await runResearchScenario("U05", RESEARCH_ADMIN_ID, 10);
  if (ten.status !== "PASS") failures++;
  // Initial trial only, not the 10-repetition research sample.
  assert.equal(failures, 0);
} finally { await prisma.$disconnect(); }
