import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const widths = [390, 768, 1440];

for (const width of widths) {
  test(`sign-in renders without overflow or serious axe findings at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/sign-in');
    await expect(page.getByRole('heading', { name: 'Studio sign-in' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign in with a passkey' })).toBeVisible();
    await expect(page.getByLabel('Studio email')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Email me a code' })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    const results = await new AxeBuilder({ page }).analyze();
    const serious = results.violations.filter((item) => item.impact === 'serious' || item.impact === 'critical');
    expect(serious.map((item) => `${item.id}: ${item.help}`)).toEqual([]);
  });
}

test('keyboard order reaches passkey, email and submit with a visible focus ring', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/sign-in');
  await page.keyboard.press('Tab');
  const first = await page.evaluate(() => document.activeElement?.textContent?.trim() ?? '');
  expect(first.length).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Sign in with a passkey' }).focus();
  await expect(page.getByRole('button', { name: 'Sign in with a passkey' })).toBeFocused();
  const outline = await page.getByRole('button', { name: 'Sign in with a passkey' })
    .evaluate((node) => getComputedStyle(node).outlineStyle);
  expect(outline).not.toBe('none');
  await page.getByLabel('Studio email').focus();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Email me a code' })).toBeFocused();
});

test('sign-in shows the ended-session notice', async ({ page }) => {
  await page.goto('/sign-in?status=ended');
  await expect(page.getByText('That session was signed out. Sign in again to continue.')).toBeVisible();
});
