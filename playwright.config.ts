import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/browser",
  outputDir: "test-results/browser",
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  use: {
    baseURL: "http://127.0.0.1:3210",
    trace: "retain-on-failure",
    ...devices["Desktop Chrome"],
    ...(process.env.ISHA_BROWSER_CHANNEL ? { channel: process.env.ISHA_BROWSER_CHANNEL } : {}),
  },
  webServer: [
    {
      command: "node tests/browser/supabase-fixture.mjs",
      url: "http://127.0.0.1:3211/health",
      reuseExistingServer: false,
    },
    {
      command: "npm exec --workspace @isha/web -- next dev --hostname 127.0.0.1 --port 3210",
      url: "http://127.0.0.1:3210/login",
      timeout: 120_000,
      reuseExistingServer: false,
      env: {
        NEXT_TELEMETRY_DISABLED: "1",
        NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:3211",
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_browser_fixture",
        ISHA_APP_URL: "http://127.0.0.1:3210",
      },
    },
  ],
});
