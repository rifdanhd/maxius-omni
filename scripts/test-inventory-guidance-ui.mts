import assert from "node:assert/strict";
import http from "node:http";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { build } from "esbuild";
import { chromium, expect } from "@playwright/test";

const bundle = await build({
  stdin: {
    contents: `import React from "react"; import {createRoot} from "react-dom/client";
      import {StockWorkflowGuide} from "./components/inventory/stock-workflow-guide";
      import {StoreMappingPanel} from "./components/inventory/store-mapping-panel";
      import {SkuReviewPanel} from "./components/inventory/sku-review-panel";
      const store={id:"shop",name:"Shopee fixture",platform:"SHOPEE"};
      const variants=[{id:"small",sku:"SOCK-L",name:"Hitam / L",stock:10,safetyStock:0,masterProduct:{id:"p",name:"Kaos kaki hitam L"}}];
      const mappings=[{id:"unlinked",channelSku:"123:1",sellerSku:"SOCK-L",platformTitle:"Kaos kaki hitam L",updatedAt:"2026-11-22T00:00:00Z",account:{id:store.id,label:store.name,platform:store.platform},variant:null}];
      createRoot(document.getElementById("root")).render(<main className="mx-auto max-w-5xl space-y-5 p-4"><StockWorkflowGuide current="connect"/><StoreMappingPanel mappings={mappings} stores={[store]} variants={variants} onSaved={async()=>{}}/><SkuReviewPanel/></main>);`,
    resolveDir: process.cwd(), loader: "tsx",
  },
  tsconfig: "tsconfig.json", bundle: true, write: false, platform: "browser", jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"', "process.env": '{}' },
});
const css = readdirSync(".next/static/css", { recursive: true }).filter((name) => String(name).endsWith(".css"))
  .map((name) => readFileSync(path.join(".next/static/css", String(name)), "utf8")).join("\n");
const server = http.createServer((req, res) => {
  if (req.url === "/bundle.js") { res.setHeader("Content-Type", "application/javascript"); res.end(bundle.outputFiles[0].contents); }
  else if (req.url === "/style.css") { res.setHeader("Content-Type", "text/css"); res.end(css); }
  else { res.setHeader("Content-Type", "text/html"); res.end('<!doctype html><html lang="id"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>'); }
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Server fixture tidak tersedia.");
const browser = await chromium.launch({ headless: true });
mkdirSync(".next-e2e/qa", { recursive: true });
try {
  for (const width of [320, 390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const errors: string[] = [];
    const writes: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/api/**", async (route) => {
      if (route.request().method() !== "GET") {
        writes.push(route.request().url());
        return route.fulfill({ status: 403, json: { error: "Mutasi tidak diizinkan pada fixture ini." } });
      }
      if (route.request().url().endsWith("/sku-reviews")) return route.fulfill({ json: {
        total: 1, reviews: [{ id: "review", sellerSku: "SOCK-L", reason: "AMBIGUOUS", candidateIds: ["large", "small"] }],
        candidates: [
          { id: "large", sku: "SOCK-XL", stock: 99999, safetyStock: 0, masterProduct: { name: "Kaos kaki hitam XL" } },
          { id: "small", sku: "SOCK-L", stock: 10, safetyStock: 0, masterProduct: { name: "Kaos kaki hitam L" } },
        ],
      } });
      return route.fulfill({ json: {} });
    });
    await page.goto(`http://127.0.0.1:${address.port}`);
    const guide = page.getByRole("navigation", { name: "Langkah pengaturan stok" });
    await expect(guide.getByRole("link")).toHaveCount(4);
    await expect(guide.getByRole("link").first()).toHaveAttribute("aria-current", "step");
    await expect(guide.getByRole("link").nth(1)).toHaveAttribute("href", "/inventory/opname");
    await expect(page.getByRole("button", { name: /Perlu diperiksa/ })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: /SOCK-L.*Belum terhubung/ }).click();
    await expect(page.getByRole("heading", { name: "1. Pilih barang yang sama di tiap toko" })).toBeVisible();
    await page.getByRole("checkbox", { name: "Pilih Shopee fixture 123:1" }).check();
    await page.getByRole("combobox", { name: "Varian pusat tujuan" }).selectOption("small");
    await expect(page.getByRole("button", { name: "Tinjau & simpan hubungan" })).toBeDisabled();
    await expect(page.getByText(/Hubungan ini tidak mengubah jumlah stok/)).toBeVisible();
    await page.getByRole("button", { name: "Pilih acuan stok", exact: true }).click();
    const candidate = page.getByRole("combobox", { name: "Stok acuan SOCK-L" });
    await expect(candidate).toHaveValue("");
    await expect(page.getByRole("button", { name: /kandidat stok terbesar/ })).toHaveCount(0);
    await candidate.selectOption("small");
    await expect(page.getByRole("button", { name: "Gunakan stok acuan ini" })).toBeDisabled();
    await expect(page.getByText(/Saya sudah memeriksa barang dan variannya/)).toBeVisible();
    assert.deepEqual(writes, [], "Membaca panduan dan memilih kandidat tidak boleh mengubah data.");
    assert.deepEqual(errors, []);
    await page.screenshot({ path: `.next-e2e/qa/inventory-guidance-${width}.png`, fullPage: true });
    const overflow = await page.evaluate(() => Array.from(document.querySelectorAll("main *")).filter((element) => element.getBoundingClientRect().right > innerWidth + 1).map((element) => ({ tag: element.tagName, className: element.className, text: element.textContent?.slice(0, 80), right: element.getBoundingClientRect().right })).slice(0, 8));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${width}px: halaman tidak boleh melebar: ${JSON.stringify(overflow)}`);
    console.log(`PASS ${width}px: panduan, barang belum terhubung, pilihan manual, konfirmasi wajib, tanpa mutasi atau overflow`);
    await page.close();
  }
} finally {
  await browser.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
}
