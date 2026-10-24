import { defineConfig } from "@playwright/test";
import { TEST_RUN_DIR } from "./tests/artifacts";
import { join } from "node:path";

export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.e2e.ts",
  timeout: 60000,
  expect: { timeout: 15000 },
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: process.env.WA_TEST_URL ?? "http://127.0.0.1:4780",
    headless: true,
    viewport: { width: 1440, height: 1000 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  outputDir: join(TEST_RUN_DIR, "browser"),
  reporter: [
    ["list"],
    ["json", { outputFile: join(TEST_RUN_DIR, "results.json") }],
  ],
});
