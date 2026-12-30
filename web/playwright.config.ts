import { defineConfig, devices } from '@playwright/test';

// Two small dev servers keep the tests independent of real Supabase keys:
// - 3100 has a dummy auth config so /sign-in shows the email and passkey controls.
// - 3101 has no auth config and the sample workspace turned on for /preview.
export default defineConfig({
  testDir: './tests/e2e',
  timeout: 45_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://127.0.0.1:3100',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
      ? { launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } } : {})
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'node tests/fixtures/start-preview-desk.mjs auth',
      url: 'http://127.0.0.1:3100/sign-in',
      timeout: 180_000,
      reuseExistingServer: false,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 }
    },
    {
      command: 'node tests/fixtures/start-preview-desk.mjs demo',
      url: 'http://127.0.0.1:3101/sign-in',
      timeout: 180_000,
      reuseExistingServer: false,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 }
    }
  ]
});
