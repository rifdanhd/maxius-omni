import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { login, sql } from './helpers';

const SHOT_DIR = path.resolve(__dirname, '..', 'test-results', 'central-sku-screenshots');
const PROD_ID = 'e2e-central-sku-prod';

function seedFixture(bizId: string) {
  const whId = sql(`SELECT "id" FROM "InventoryWarehouse" WHERE "businessId" = '${bizId}' ORDER BY "isDefault" DESC, "id" ASC LIMIT 1;`);
  expect(bizId).toBeTruthy();
  expect(whId).toBeTruthy();

  sql(`DELETE FROM "MasterProduct" WHERE "id" = '${PROD_ID}';`);
  sql(`DELETE FROM "PlatformAccount" WHERE "id" IN ('e2e-sku-acc-shopee', 'e2e-sku-acc-tiktok');`);

  sql(`
    INSERT INTO "PlatformAccount" ("id", "businessId", "platform", "label", "externalShopId", "updatedAt")
    VALUES
      ('e2e-sku-acc-shopee', '${bizId}', 'SHOPEE', 'MAXIUS Official Shopee', 'e2e-9901', NOW()),
      ('e2e-sku-acc-tiktok', '${bizId}', 'TIKTOK_SHOP', 'MAXIUS TikTok Mall', 'e2e-9902', NOW());
  `);

  sql(`
    INSERT INTO "MasterProduct" ("id", "name", "category", "type", "status", "isActive", "businessId", "threshold", "imageUrl")
    VALUES ('${PROD_ID}', 'Kaos Kaki MAXIUS Pro E2E', 'Aksesoris', 'single', 'active', true, '${bizId}', 10, NULL);
  `);

  sql(`
    INSERT INTO "ProductVariant" ("id", "sku", "stock", "safetyStock", "name", "masterProductId", "updatedAt")
    VALUES
      ('e2e-var-merah', 'MAX-KS-MERAH', 40, 5, 'Dewasa Merah', '${PROD_ID}', NOW()),
      ('e2e-var-putih', 'MAX-KS-PUTIH', 25, 0, 'Dewasa Putih', '${PROD_ID}', NOW()),
      ('e2e-var-anak', 'MAX-KS-MERAH-ANAK', 12, 0, 'Anak Merah', '${PROD_ID}', NOW()),
      ('e2e-var-konflik', 'MAX-KS-BIRU', 18, 0, 'Biru', '${PROD_ID}', NOW());
  `);

  sql(`
    INSERT INTO "VariantWarehouseStock" ("variantId", "warehouseId", "stock", "safetyStock")
    VALUES
      ('e2e-var-merah', '${whId}', 40, 5),
      ('e2e-var-putih', '${whId}', 25, 0),
      ('e2e-var-anak', '${whId}', 12, 0),
      ('e2e-var-konflik', '${whId}', 18, 0)
    ON CONFLICT ("variantId", "warehouseId") DO UPDATE
    SET "stock" = EXCLUDED."stock", "safetyStock" = EXCLUDED."safetyStock";
  `);

  sql(`
    INSERT INTO "ProductMapping" ("id", "accountId", "variantId", "channelSku", "sellerSku", "variantAttributes", "platformTitle", "updatedAt")
    VALUES
      ('e2e-map-1', 'e2e-sku-acc-shopee', 'e2e-var-merah', 'SHP-M-001', 'MAX-KS-MERAH', 'Merah, Dewasa', 'Kaos Kaki MAXIUS Dewasa Merah', NOW()),
      ('e2e-map-2', 'e2e-sku-acc-tiktok', 'e2e-var-merah', 'TT-M-001', 'MAX-KS-MERAH', 'Merah, Dewasa', 'Kaos Kaki MAXIUS Pro Merah', NOW()),
      ('e2e-map-3', 'e2e-sku-acc-shopee', 'e2e-var-putih', 'SHP-P-001', 'MAX-KS-PUTIH', 'Putih, Dewasa', 'Kaos Kaki MAXIUS Dewasa Putih', NOW()),
      ('e2e-map-4', 'e2e-sku-acc-tiktok', 'e2e-var-putih', 'TT-P-001', 'MAX-KS-PUTIH', 'Putih, Dewasa', 'Kaos Kaki MAXIUS Pro Putih', NOW()),
      ('e2e-map-5', 'e2e-sku-acc-shopee', 'e2e-var-anak', 'SHP-A-001', 'MAX-KS-MERAH-ANAK', 'Merah, Anak', 'Kaos Kaki MAXIUS Anak Merah', NOW()),
      ('e2e-map-6', 'e2e-sku-acc-shopee', 'e2e-var-konflik', 'SHP-B-001', 'MAX-KS-BIRU', 'Biru', 'Kaos Kaki MAXIUS Biru', NOW()),
      ('e2e-map-7', 'e2e-sku-acc-tiktok', 'e2e-var-konflik', 'TT-K-001', 'MAX-KS-BIRU', 'Hitam', 'Kaos Kaki MAXIUS Hitam', NOW());
  `);

  sql(`
    INSERT INTO "MasterSkuKey" ("businessId", "sellerSku", "variantId")
    VALUES
      ('${bizId}', 'MAX-KS-MERAH', 'e2e-var-merah'),
      ('${bizId}', 'MAX-KS-PUTIH', 'e2e-var-putih'),
      ('${bizId}', 'MAX-KS-MERAH-ANAK', 'e2e-var-anak'),
      ('${bizId}', 'MAX-KS-BIRU', 'e2e-var-konflik')
    ON CONFLICT ("businessId", "sellerSku") DO UPDATE SET "variantId" = EXCLUDED."variantId";
  `);
}

test.describe('Atur SKU Pusat (pengelompokan warna)', () => {
  test.beforeAll(() => {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
  });

  test.afterAll(() => {
    sql(`DELETE FROM "MasterProduct" WHERE "id" = '${PROD_ID}';`);
    sql(`DELETE FROM "PlatformAccount" WHERE "id" IN ('e2e-sku-acc-shopee', 'e2e-sku-acc-tiktok');`);
  });

  test('desktop dan mobile: pengelompokan warna, detail marketplace, konflik, konfirmasi & simpan aman', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await login(page);
    const me = await page.evaluate(async () => {
      const res = await fetch('/api/auth/me', { credentials: 'include' });
      return res.json() as Promise<{ activeBusinessId?: string; user?: { businessId?: string } }>;
    });
    const activeBizId = me.activeBusinessId ?? me.user?.businessId ?? sql(`
      SELECT "id" FROM "Business" WHERE "isDemo" = false ORDER BY "id" ASC LIMIT 1;
    `);
    seedFixture(activeBizId);

    const productsResPromise = page.waitForResponse(
      (res) => new URL(res.url()).pathname === '/api/products' && res.status() === 200,
      { timeout: 60_000 }
    );
    await page.goto('/products?q=Kaos%20Kaki%20MAXIUS%20Pro%20E2E', { waitUntil: 'domcontentloaded' });
    await productsResPromise;

    await expect(page.getByRole('button', { name: 'Atur SKU pusat' }).first()).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Atur SKU pusat' }).first().click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('Atur SKU Pusat')).toBeVisible();
    await expect(dialog.locator('#central-base-sku')).toHaveValue('MAX-KS');
    await expect(dialog.getByText('MAX-KS-merah', { exact: false }).first()).toBeVisible();
    await expect(dialog.getByText('7 listing').first()).toBeVisible();
    await expect(dialog.getByText('2 toko', { exact: true }).first()).toBeVisible();
    await expect(dialog.getByText('Stok gudang 95 (tetap)').first()).toBeVisible();

    // Screenshot desktop step 1 (collapsed details)
    await page.screenshot({ path: `${SHOT_DIR}/sku-dialog-desktop-step1.png`, fullPage: false });

    // Open collapsible marketplace detail on Merah group
    await dialog.getByRole('button', { name: /Detail marketplace \(2 listing di 2 toko\)/i }).first().click();
    await expect(dialog.getByText('MAXIUS Official Shopee')).toBeVisible();
    await expect(dialog.getByText('MAXIUS TikTok Mall')).toBeVisible();
    await page.screenshot({ path: `${SHOT_DIR}/sku-dialog-desktop-expanded.png`, fullPage: false });

    // Conflict warning is visible and blocks "Lanjut tinjau" until acknowledged or skipped
    await expect(dialog.getByText('Atribut warna atau ukuran berbeda antar toko')).toBeVisible();
    const nextBtn = dialog.getByRole('button', { name: /Lanjut tinjau/i });
    await expect(nextBtn).toBeDisabled();

    // Mobile viewport check (390x844) BEFORE saving
    await page.setViewportSize({ width: 390, height: 844 });
    const mobileOverflow = await dialog.evaluate((el) => el.scrollWidth > el.clientWidth + 2);
    expect(mobileOverflow, 'Dialog mobile tidak boleh overflow horizontal').toBe(false);
    await page.screenshot({ path: `${SHOT_DIR}/sku-dialog-mobile-step1.png`, fullPage: false });

    // Choose color "biru" for the conflict group and acknowledge manual grouping
    await dialog.getByRole('button', { name: 'Biru', exact: true }).first().click();
    await dialog.getByLabel('Aktifkan pengelompokan manual untuk kelompok ini').check();
    await expect(nextBtn).toBeEnabled();

    // Proceed to Step 2 confirmation
    await page.setViewportSize({ width: 1440, height: 900 });
    await nextBtn.click();
    await expect(dialog.getByText('Daftar perubahan SKU pusat')).toBeVisible();
    await expect(dialog.getByRole('button', { name: /Simpan SKU pusat/i })).toBeDisabled();
    await page.screenshot({ path: `${SHOT_DIR}/sku-dialog-desktop-step2.png`, fullPage: false });

    // Mobile step 2 screenshot
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `${SHOT_DIR}/sku-dialog-mobile-step2.png`, fullPage: false });

    // Confirm and save
    await dialog.getByRole('checkbox').check();
    await dialog.getByRole('button', { name: /Simpan SKU pusat/i }).click();
    await expect(dialog).toBeHidden({ timeout: 15_000 });

    // Verify DB integrity: SKUs renamed, Anak kept separate, stock & sellerSku untouched
    const merahSku = sql(`SELECT "sku" FROM "ProductVariant" WHERE "id" = 'e2e-var-merah';`);
    const putihSku = sql(`SELECT "sku" FROM "ProductVariant" WHERE "id" = 'e2e-var-putih';`);
    const anakSku = sql(`SELECT "sku" FROM "ProductVariant" WHERE "id" = 'e2e-var-anak';`);
    const totalStock = sql(`SELECT SUM("stock") FROM "ProductVariant" WHERE "masterProductId" = '${PROD_ID}';`);
    const intactSellerSkus = sql(`SELECT COUNT(*) FROM "ProductMapping" WHERE "id" IN ('e2e-map-1','e2e-map-2','e2e-map-3','e2e-map-4','e2e-map-5') AND "sellerSku" IN ('MAX-KS-MERAH','MAX-KS-PUTIH','MAX-KS-MERAH-ANAK');`);

    expect(merahSku).toBe('MAX-KS-merah');
    expect(putihSku).toBe('MAX-KS-putih');
    expect(anakSku).toBe('MAX-KS-merah-anak');
    expect(totalStock).toBe('95');
    expect(intactSellerSkus).toBe('5');
  });
});
