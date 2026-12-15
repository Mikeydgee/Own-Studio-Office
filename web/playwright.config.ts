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
    trace: 'retain-on-failure'
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'npm run dev -- -p 3100',
      url: 'http://127.0.0.1:3100/sign-in',
      timeout: 180_000,
      reuseExistingServer: !process.env.CI,
      env: {
        NEXT_DIST_DIR: '.next/e2e-auth',
        STUDIO_SUPABASE_URL: 'http://127.0.0.1:9',
        STUDIO_SUPABASE_PUBLISHABLE_KEY: 'test-publishable-key',
        STUDIO_DEMO_ENABLED: 'false',
        STUDIO_AI_API_KEY: '',
        RESEND_API_KEY: '',
        TURNSTILE_SECRET_KEY: ''
      }
    },
    {
      command: 'npm run dev -- -p 3101',
      url: 'http://127.0.0.1:3101/sign-in',
      timeout: 180_000,
      reuseExistingServer: !process.env.CI,
      env: {
        NEXT_DIST_DIR: '.next/e2e-demo',
        STUDIO_SUPABASE_URL: '',
        SUPABASE_URL: '',
        STUDIO_SUPABASE_PUBLISHABLE_KEY: '',
        SUPABASE_PUBLISHABLE_KEY: '',
        NEXT_PUBLIC_SUPABASE_URL: '',
        STUDIO_DEMO_ENABLED: 'true'
      }
    }
  ]
});
