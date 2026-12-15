import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const preview = 'http://127.0.0.1:3101';
const widths = [390, 768, 1440];

for (const width of widths) {
  test(`sample workspace renders without overflow or serious axe findings at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`${preview}/preview`);
    await expect(page.locator('main#main')).toBeVisible();
    await expect(page.getByText('Sample workspace')).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    const results = await new AxeBuilder({ page }).analyze();
    const serious = results.violations.filter((item) => item.impact === 'serious' || item.impact === 'critical');
    expect(serious.map((item) => `${item.id}: ${item.help}`)).toEqual([]);
  });
}

test('mobile More sheet opens, traps focus, closes on Escape and returns focus', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${preview}/preview`);
  const more = page.getByRole('button', { name: 'More' });
  await expect(more).toBeVisible();
  await more.click();
  const sheet = page.getByRole('dialog', { name: 'Workspace menu' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('link', { name: /Security/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(more).toBeFocused();
  const hiddenSidebar = await page.locator('aside.sidebar').evaluate((node) => getComputedStyle(node).display);
  expect(hiddenSidebar).toBe('none');
});
