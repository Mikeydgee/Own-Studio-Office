import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { parseStagingFixture } from '../staging-fixture';

// Without a signed-in fixture the page must send visitors to sign-in.
test('security page sends a signed-out visitor to sign-in', async ({ page }) => {
  await page.goto('/security');
  await expect(page).toHaveURL(/\/sign-in/);
  await expect(page.getByRole('heading', { name: 'Studio sign-in' })).toBeVisible();
});

// Protected manual runs require an isolated staging fixture; ordinary CI
// skips this check without reading any signed-in fixture secrets.
const required = process.env.E2E_SECURITY_REQUIRED === '1';
const fixture = parseStagingFixture(process.env.E2E_SECURITY_COOKIE, process.env.E2E_SECURITY_ORIGIN);
test.describe('signed-in security page', () => {
  test.skip(!required, 'Separate isolated staging fixture required.');
  test('lists sessions with no sign-out on the current window, at 390 and 1440', async ({ page, context }) => {
    if (!fixture) throw new Error('Missing or invalid isolated staging owner fixture.');
    const { name, value, origin: baseURL } = fixture;
    await context.addCookies([{ name, value, url: baseURL, httpOnly: true, sameSite: 'Lax', secure: true }]);
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${baseURL}/security`);
      await expect(page.getByRole('heading', { name: /Sign-in and devices/ })).toBeVisible();
      const currentRow = page.locator('.session-row').filter({ hasText: 'This window' });
      await expect(currentRow).toHaveCount(1);
      await expect(currentRow.getByRole('button', { name: 'Sign out this session' })).toHaveCount(0);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(1);
      const results = await new AxeBuilder({ page }).analyze();
      const serious = results.violations.filter((item) => item.impact === 'serious' || item.impact === 'critical');
      expect(serious.map((item) => `${item.id}: ${item.help}`)).toEqual([]);
    }
  });
});
