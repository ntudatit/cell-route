import { test, expect } from "@playwright/test";

test("FiberCircle shares the portal shell and browser history", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/");
  const menu = page.locator(".sidebar").getByRole("link", { name: "FiberCircle" });
  await expect(page.locator(".azure-table").getByRole("link", { name: "FiberCircle" })).toHaveAttribute("href", "/fibercircle");
  await page.evaluate(() => { document.body.dataset.portalSession = "active"; });
  await menu.click();
  await expect(page).toHaveURL("/fibercircle");
  const app = page.getByRole("region", { name: "FiberCircle", exact: true });
  await expect(app.getByRole("heading", { name: "My circles" })).toBeVisible();
  await expect(page.locator(".azure-header")).toBeVisible();
  await expect(page.locator("body")).toHaveAttribute("data-portal-session", "active");
  await expect(app.locator("iframe")).toHaveCount(0);
  await app.getByRole("button", { name: "New circle" }).click();
  await expect(page).toHaveURL("/fibercircle/new");
  await expect(app.getByRole("heading", { name: "Create a savings circle" })).toBeVisible();
  await page.goBack();
  await app.getByRole("button", { name: "Open sample circle" }).click();
  await expect(page).toHaveURL("/fibercircle/sample");
  await expect(app.getByText(/Simulated payments/)).toBeVisible();
  await app.getByRole("navigation").getByRole("button", { name: "Schedule" }).click();
  await expect(app.getByRole("heading", { name: "Schedule", exact: true }).first()).toBeVisible();
  await page.reload();
  await expect(app.getByText(/Simulated payments/)).toBeVisible();
  await app.getByRole("button", { name: "VI", exact: true }).click();
  await expect(app.getByText(/Dữ liệu mẫu/)).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  for (const width of [768, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(app.getByRole("navigation")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.locator('.sidebar a[href="/explorer"]').click();
  await expect(page.getByLabel("Transaction hash")).toBeVisible();
  await expect(page.locator(".azure-header")).toBeVisible();
  expect(errors).toEqual([]);
});

test("only the FiberCircle payment runtime is isolated", async ({ request }) => {
  for (const path of ["/fibercircle", "/fibercircle/new", "/fibercircle/join/" + "a".repeat(48)]) {
    const page = await request.get(path);
    expect(page.ok()).toBe(true);
    expect(await page.text()).toContain("Nervos CKB Portal");
    expect(page.headers()["cross-origin-embedder-policy"]).toBeUndefined();
  }
  const payment = await request.get("/fibercircle-runtime.html");
  expect(payment.ok()).toBe(true);
  expect(payment.headers()["cross-origin-opener-policy"]).toBe("same-origin");
  expect(payment.headers()["cross-origin-embedder-policy"]).toBe("require-corp");
  expect(await payment.text()).toContain("Payment connection");
});

test("FiberCircle opens the portal selector and ignores a standalone session", async ({ page }) => {
  await page.addInitScript(() => {
    sessionStorage.setItem("fibercircle-session", JSON.stringify({
      token:"unrelated", expiresAt: Math.floor(Date.now()/1000)+600,
      wallet:{address:"ckt1standalone",lockHash:"other"},
    }));
  });
  await page.goto("/fibercircle/new");
  const app = page.getByRole("region", { name: "FiberCircle", exact: true });
  await expect(app.getByText(/separate JoyID|Connect passkey|ckt1standalone/)).toHaveCount(0);
  await app.getByRole("button", { name: "Connect portal wallet" }).click();
  await expect(page.getByRole("button", { name: /JoyID Passkey/ })).toBeVisible();
  await expect(app.getByRole("dialog")).toHaveCount(0);
  await expect(page).toHaveURL("/fibercircle/new");
});

test("guests can discover circles and review terms before connecting", async ({ page }) => {
  const open = {
    id: "12345678-abcd-abcd-abcd-123456789abc",
    name: "Weekly group",
    status: "forming", approved: 2, period: 604800,
    organiser: { address: "ckt1organiser" },
    asset: "0x" + "0".repeat(64),
    params: { n: 5, contribution: "10000000000", baseDeposit: "20000000000" },
  };
  const full = { ...open, id: "22345678-abcd-abcd-abcd-123456789abc", name: "Full group", approved: 5 };
  await page.route("**/fibercircle-api/v1/public-circles**", route => {
    const path = route.request().url();
    return route.fulfill({ json: path.endsWith(open.id) ? open : path.endsWith(full.id) ? full : {items:[open,full],next:null} });
  });
  await page.goto("/fibercircle/circles");
  const app = page.getByRole("region", { name: "FiberCircle", exact: true });
  await expect(app.getByRole("heading", {name:"Public circles"})).toBeVisible();
  await expect(app.getByText("Weekly group")).toBeVisible();
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await app.getByRole("button",{name:"Review and join"}).click();
  await expect(page).toHaveURL("/fibercircle/discover/"+open.id);
  await expect(app.getByText("200 CKB")).toBeVisible();
  await app.getByRole("checkbox").check();
  await app.getByRole("button",{name:"Connect portal wallet"}).click();
  await expect(page.getByRole("button",{name:/JoyID Passkey/})).toBeVisible();
  await page.goto("/fibercircle/discover/"+full.id);
  await expect(app.getByRole("heading",{name:full.name})).toBeVisible();
  await expect(app.getByRole("checkbox")).toHaveCount(0);
});
