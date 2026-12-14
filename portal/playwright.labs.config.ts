import { defineConfig, devices } from "@playwright/test";
export default defineConfig({
  testDir: "./e2e",
  testMatch: [
    "rgbpp.spec.ts",
    "simple-lock.spec.ts",
    "dev-console.spec.ts",
    "spore-week8.spec.ts",
    "live-labs.spec.ts",
    "ickb.spec.ts",
  ],
  reporter: "line",
  use: { baseURL: "http://127.0.0.1:4190", trace: "retain-on-failure" },
  projects: [
    {
      name: "labs",
      use: {
        ...devices["Desktop Chrome"],
        channel: process.env.PLAYWRIGHT_CHANNEL,
      },
    },
  ],
  webServer: {
    command: "npm run build:labs && npm run preview -- --outDir dist-labs --host 127.0.0.1 --port 4190",
    port: 4190,
    reuseExistingServer: false,
  },
});
