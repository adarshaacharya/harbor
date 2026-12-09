import { defineConfig, devices } from '@playwright/test'

/**
 * Browser tests against the running dev app (`pnpm dev`): a test owner signs in and the shop gets sample posting
 * data first (e2e/setup.ts). AI calls are answered by the tests, so a run costs nothing. The HTML report and each
 * test's screenshots are kept in e2e/report as the record of the run.
 *
 *   pnpm --filter @harbor/web e2e
 */
export default defineConfig({
  testDir: './e2e',
  outputDir: './e2e/results',
  globalSetup: './e2e/setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 45_000,
  reporter: [['list'], ['html', { outputFolder: './e2e/report', open: 'never' }]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5173',
    storageState: './e2e/.auth/owner.json',
    viewport: { width: 1440, height: 900 },
    timezoneId: 'Asia/Kathmandu',
    screenshot: 'on',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
})
