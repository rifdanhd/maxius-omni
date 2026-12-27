import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
const base = "http://127.0.0.1:3000";
const browser=await chromium.launch();
try {
  const page=await browser.newPage({ acceptDownloads: true });
  await page.goto(base+"/login");
  await page.locator("#login-username").fill("admin-demo");
  await page.locator("#login-password").fill(process.env.RESEARCH_ADMIN_PASSWORD ?? "");
  const response=page.waitForResponse(r=>r.url().endsWith("/api/auth/login")&&r.request().method()==="POST");
  await page.locator('button[type="submit"]').click();
  assert.equal((await response).status(),200,"Login demo harus HTTP 200");
  await page.waitForURL("**/research");
  await page.getByText("MODE SIMULASI — Maxius Demo Penelitian Maxspeed").waitFor();
  await page.getByRole("button",{name:"Simulasi Pengujian",exact:true}).click();
  await page.getByRole("button",{name:"Jalankan skenario",exact:true}).click();
  await page.getByText("Hasil U01: PASS",{exact:true}).waitFor();
  const download=page.waitForEvent("download");
  await page.getByRole("button",{name:"Ekspor CSV",exact:true}).click();
  assert.equal((await download).suggestedFilename(),"maxius-bukti-simulasi.csv");
  assert.equal((await page.request.post(base+"/api/auth/shopee/refresh")).status(),403);
  await page.getByRole("button",{name:"Hasil Evaluasi Penelitian",exact:true}).click();
  await page.screenshot({path:"research-demo-ci.png",fullPage:true});
} finally {await browser.close();}
