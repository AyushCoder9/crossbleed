import { defineConfig, devices } from "@playwright/test";

const base = process.env.E2E_BASE_URL ?? "http://localhost:4630";
export default defineConfig({
  testDir: ".",
  timeout: 90_000,
  retries: process.env.CI ? 1 : 0,
  workers: 2,
  use: { baseURL: base, screenshot: "only-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "phone", use: { ...devices["Pixel 7"] }, testIgnore: /cloud/ },
    { name: "safari", use: { ...devices["Desktop Safari"] }, testMatch: /site/ },
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: "node --import tsx ../../e2e/serve.ts",
        cwd: "../apps/web",
        url: `${base}/verify`,
        timeout: 60_000,
      },
});
