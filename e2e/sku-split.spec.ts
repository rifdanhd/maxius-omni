import { test, expect } from "@playwright/test";
import { login, sql } from "./helpers";

test("pisahkan SKU bersama di desktop dan ponsel",async ({page})=>{
  await page.setViewportSize({width:1440,height:900});
  await login(page);
  const me = await page.evaluate(async()=> (await fetch("/api/auth/me")).json());
  const b = me.businessId ?? me.activeBusinessId ?? me.user?.businessId;
  expect(b).toMatch(/^[\w-]+$/);
  sql(`INSERT INTO "PlatformAccount" ("id","businessId","platform","label","externalShopId","stockPushEnabled","updatedAt")
    VALUES ('split-shop','${b}','SHOPEE','Toko Uji','123-qa',false,NOW());
    INSERT INTO "MasterProduct" ("id","name","businessId") VALUES ('split-p','Uji Split Kaos Turkis','${b}');
    INSERT INTO "ProductVariant" ("id","masterProductId","sku","stock","updatedAt") VALUES ('split-v','split-p','QA-KS',27,NOW());
    INSERT INTO "ProductMapping" ("id","accountId","variantId","channelSku","sellerSku","variantAttributes","updatedAt")
    VALUES ('split-m1','split-shop','split-v','X1','QA-KS','Turkis, Anak',NOW()),
           ('split-m2','split-shop','split-v','X2','QA-KS','Turkis, Dewasa',NOW()),
           ('split-m3','split-shop','split-v','X3','QA-KS','Oren, Dewasa',NOW());`);
  await page.goto("/products?q=Uji%20Split%20Kaos%20Turkis");
  await page.getByRole("button",{name:"Atur SKU pusat"}).first().click();
  const d = page.getByRole("dialog");
  await expect(d.getByText("QA-KS-turkis-anak",{exact:true})).toBeVisible();
  await d.getByPlaceholder("Warna, ukuran, toko atau ID").fill("Oren");
  await expect(d.getByText("QA-KS-turkis-anak",{exact:true})).toHaveCount(0);
  await d.getByPlaceholder("Warna, ukuran, toko atau ID").clear();
  await page.setViewportSize({width:375,height:740});
  const checkWidth = async()=>expect(await d.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBeTruthy();
  await checkWidth();
  await d.getByText("Bagi stok").click();
  await expect(d.getByRole("button",{name:"Tinjau"})).toBeDisabled();
  for(const sku of ["oren","turkis","turkis-anak"]) await d.getByLabel("Stok QA-KS-"+sku,{exact:true}).fill("9");
  await checkWidth();
  await d.getByRole("button",{name:"Tinjau"}).click();
  await expect(d.getByText("Simpan pembagian")).toBeDisabled();
  await d.getByRole("checkbox").check();
  await d.getByText("Simpan pembagian").click();
  await expect(d).toBeHidden();
  expect(sql(`SELECT SUM(stock) FROM "ProductVariant" WHERE "masterProductId"='split-p' AND NOT "isArchived"`)).toBe("27");
  expect(sql(`SELECT COUNT(DISTINCT "variantId") FROM "ProductMapping" WHERE "sellerSku"='QA-KS'`)).toBe("3");
});
