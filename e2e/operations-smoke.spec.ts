import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test("Operasional satu gudang dengan aplikasi dan API lokal", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(240_000);
  const origin = new URL(baseURL!);
  expect(origin.hostname).toBe("localhost");
  await page.route("**/*", (route) => {
    if (new URL(route.request().url()).origin !== origin.origin)
      return route.abort();
    return route.continue();
  });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.name));
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (url.pathname === "/api/orders")
      console.log(
        "Order table",
        url.searchParams.get("pageSize"),
        url.searchParams.get("sort"),
        url.searchParams.get("status"),
      );
    if (url.origin === origin.origin && response.status() >= 500)
      errors.push(url.pathname);
  });
  await login(page);
  const routes = [
    ["/orders?tab=ready&sort=deadline_soon", "Kelola Pesanan", "/api/orders"],
    ["/wms/warehouse", "Gudang Utama", "/api/inventory/warehouse"],
    [
      "/inventory/prepare",
      "Persiapan stok awal",
      "/api/inventory/master-stock",
    ],
    ["/products", "Produk Master", "/api/products"],
    ["/products/mapping", "Hubungkan Produk", "/api/inventory/mappings"],
    ["/inventory/mismatch", "Masalah Pengiriman Stok", "/api/sync-jobs"],
    ["/settings/accounts", "Akun Marketplace", "/api/stores"],
  ] as const;
  for (const [path, name, api] of routes) {
    await test
      .step(name, async () => {
        const [response] = await Promise.all([
          page.waitForResponse(
            (r) => {
              const url = new URL(r.url());
              if (url.pathname !== api || r.request().method() !== "GET")
                return false;
              // Match the table request for the linked queue, even if other order reads finish first.
              if (api === "/api/orders") {
                return url.searchParams.get("status") === "AWAITING_SHIPMENT";
              }
              if (api === "/api/sync-jobs")
                return url.searchParams.get("limit") === "50";
              return api !== "/api/products" || url.searchParams.has("page");
            },
            { timeout: 30000 },
          ),
          page.goto(path, { waitUntil: "domcontentloaded" }),
        ]);
        expect(response.status(), api).toBe(200);
        expect(response.headers()["content-type"]).toContain(
          "application/json",
        );
        await expect(
          page.getByRole("heading", { name, exact: true }).first(),
        ).toBeVisible();
        if (api === "/api/orders") {
          await expect(
            page.getByText("Urutan batas kirim terdekat aktif"),
          ).toBeVisible();
          const query = new URL(response.url()).searchParams;
          expect(query.get("status")).toBe("AWAITING_SHIPMENT");
          expect(query.get("sort")).toBe("shippingDueTime");
          expect(query.get("dir")).toBe("asc");
          const queues = page.getByRole("navigation", {
            name: "Antrean pengiriman",
          });
          await expect(
            queues.getByRole("button", { name: /Perlu diproses/ }),
          ).toHaveAttribute("aria-pressed", "true");
          const [pickup] = await Promise.all([
            page.waitForResponse(
              (r) => {
                const u = new URL(r.url());
                return (
                  u.pathname === api &&
                  u.searchParams.get("status") === "AWAITING_COLLECTION"
                );
              },
              { timeout: 15000 },
            ),
            queues.getByRole("button", { name: /Menunggu kurir/ }).click(),
          ]);
          expect(pickup.status()).toBe(200);
        }
        if (api === "/api/stores")
          await expect(
            page.getByRole("searchbox", { name: "Cari toko atau marketplace" }),
          ).toBeVisible();
        console.log("OK", path, api);
      })
      .catch((error) => {
        console.error(name, String(error).slice(0, 500));
        errors.push(path);
      });
  }
  expect(errors).toEqual([]);
});
