import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

// Without a signed-in fixture the page must send visitors to sign-in.
test('security page sends a signed-out visitor to sign-in', async ({ page }) => {
  await page.goto('/security');
  await expect(page).toHaveURL(/\/sign-in/);
  await expect(page.getByRole('heading', { name: 'Studio sign-in' })).toBeVisible();
});

// Set E2E_SECURITY_COOKIE to a real session cookie for a staging owner to run
// the signed-in checks. The cookie format is "name=value".
const cookie = process.env.E2E_SECURITY_COOKIE;
test.describe('signed-in security page', () => {
  test.skip(!cookie, 'Set E2E_SECURITY_COOKIE to run the signed-in security checks.');
  test('lists sessions with no sign-out on the current window, at 390 and 1440', async ({ page, context }) => {
    const [name, ...rest] = String(cookie).split('=');
    const baseURL = process.env.E2E_SECURITY_ORIGIN ?? 'http://127.0.0.1:3100';
    await context.addCookies([{ name, value: rest.join('='), url: baseURL, httpOnly: true, sameSite: 'Lax' }]);
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${baseURL}/security`);
      await expect(page.getByRole('heading', { name: /Sign-in and devices/ })).toBeVisible();
      const currentRow = page.locator('.session-row').filter({ hasText: 'This window' }).first();
      if (await currentRow.count()) {
        await expect(currentRow.locator('button', { hasText: 'Sign out this session' })).toHaveCount(0);
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(1);
      const results = await new AxeBuilder({ page }).analyze();
      const serious = results.violations.filter((item) => item.impact === 'serious' || item.impact === 'critical');
      expect(serious.map((item) => `${item.id}: ${item.help}`)).toEqual([]);
    }
  });
});
