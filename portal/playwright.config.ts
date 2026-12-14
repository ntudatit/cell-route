import { defineConfig, devices } from "@playwright/test";
export default defineConfig({
 testDir: "./e2e",
 testIgnore: ["**/mainnet.spec.ts", "**/simple-lock.spec.ts", "**/dev-console.spec.ts"],
 retries: process.env.CI ? 2 : 0,
 reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "html",
 use: { baseURL: process.env.PLAYWRIGHT_BASE_URL || "http://127.0.0.1:4197", trace: "on-first-retry" },
 webServer: process.env.PLAYWRIGHT_BASE_URL ? undefined : { command: "npm run preview -- --host 127.0.0.1 --port 4197", port: 4197, reuseExistingServer: false },
 projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], channel: process.env.PLAYWRIGHT_CHANNEL } }],
});
