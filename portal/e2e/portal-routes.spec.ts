import { test, expect } from "@playwright/test";

test("retired routes return to the public portal", async ({ page }) => {
  for (const path of ["/fibercircle/", "/fiber-ai", "/fiber-lab", "/playground", "/simple-lock"]) {
    await page.goto(path);
    await expect(page).toHaveURL("/");
    await expect(page.locator('a[href="' + path + '"]')).toHaveCount(0);
    expect(await page.evaluate(() => window.crossOriginIsolated)).toBe(false);
  }
});

test("public lookup validates input without requesting a wallet", async ({ page }) => {
  await page.goto("/explorer");
  const input = page.getByLabel("Transaction hash");
  await input.fill("0x1234");
  await input.press("Enter");
  await expect(page.getByText("Enter a 32-byte transaction hash.")).toBeVisible();
  const hash = "0x" + "a".repeat(64);
  await input.fill(hash);
  await expect(page.locator(".explorer-card a")).toHaveAttribute("href", new RegExp("/transaction/" + hash + "$"));
  await expect(page).toHaveURL("/explorer");
});

test("crossing the payment boundary reloads the document in both directions", async ({ page }) => {
  await page.goto("/");
  await page.locator('.sidebar a[href="/checkout"]').click();
  await expect(page.getByRole("button", {name: "Pay invoice"})).toBeVisible();
  expect(await page.evaluate(() => window.crossOriginIsolated)).toBe(true);
  await page.locator('.sidebar a[href="/explorer"]').click();
  await expect(page.getByLabel("Transaction hash")).toBeVisible();
  expect(await page.evaluate(() => window.crossOriginIsolated)).toBe(false);
});
