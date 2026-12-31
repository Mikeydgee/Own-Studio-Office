import { defineConfig, devices } from '@playwright/test';
import data from './tests/fixtures/signed-in-data.json' with { type: 'json' };
const { appOrigin } = data;

export default defineConfig({
  testDir: './tests/e2e-signed-in',
  timeout: 60_000,
  workers: 1,
  reporter: process.env.CI
    ? [['list'], ['./tests/fixtures/no-skipped-browser-tests.ts'], ['html', { open: 'never', outputFolder: 'playwright-report-signed-in' }]]
    : [['list'], ['./tests/fixtures/no-skipped-browser-tests.ts']],
  use: {
    ...devices['Desktop Chrome'],
    browserName: 'chromium',
    baseURL: appOrigin,
    serviceWorkers: 'block',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
      ? { launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } } : {})
  },
  webServer: {
    command: 'node tests/fixtures/start-signed-in-desk.mjs',
    url: `${appOrigin}/sign-in`,
    timeout: 150_000,
    reuseExistingServer: false,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 }
  }
});
