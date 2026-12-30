import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const preview = 'http://127.0.0.1:3101';
const widths = [390, 768, 1440];

for (const width of widths) {
  test(`sample workspace renders without overflow or serious axe findings at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`${preview}/preview`);
    await expect(page.locator('main#db-main')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening), John$/ })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Needs you' })).toBeVisible();
    await expect(page.locator('.db-footer')).toContainText('Sample workspace. Nothing here is sent or saved.');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    const results = await new AxeBuilder({ page }).analyze();
    const serious = results.violations.filter((item) => item.impact === 'serious' || item.impact === 'critical');
    expect(serious.flatMap((item) => item.nodes.map((node) => `${item.id}: ${node.target.join(' ')}`))).toEqual([]);
  });
}

test('mobile More sheet opens, traps focus, closes on Escape and returns focus', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${preview}/preview`);
  const more = page.getByRole('button', { name: 'More', exact: true });
  await expect(more).toBeVisible();
  const phone = page.getByRole('navigation', { name: 'Primary', exact: true });
  expect(await phone.getByRole('link').allTextContents()).toEqual(['Today', 'Work', 'Projects', 'Clients']);
  await more.click();
  const sheet = page.getByRole('dialog', { name: 'More pages' });
  await expect(sheet).toBeVisible();
  const close = sheet.getByRole('button', { name: 'Close menu' });
  await expect(close).toBeFocused();
  for (const label of ['Money', 'Studio', 'Weekly brief', 'Approvals']) {
    await expect(sheet.getByRole('button', { name: new RegExp(`^${label}\\b`) })).toBeVisible();
  }
  await expect(sheet.getByRole('link', { name: 'Studio website' })).toHaveAttribute('href', 'https://www.own-id.co.uk/');
  await page.keyboard.press('Shift+Tab');
  await expect(sheet.getByRole('button', { name: 'Reset sample' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(more).toBeFocused();
  const hiddenSidebar = await page.locator('.db-nav').evaluate((node) => getComputedStyle(node).display);
  expect(hiddenSidebar).toBe('none');
});

test('work tabs keep the selected queue row beside its review panel', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${preview}/preview?view=work`);
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1, name: 'Work', exact: true })).toBeVisible();
  const tabs = main.getByRole('navigation', { name: 'Work sections' });
  const queueTab = tabs.getByRole('button', { name: 'Queue', exact: true });
  await expect(queueTab).toHaveAttribute('aria-current', 'page');
  const queue = main.getByRole('region', { name: 'Work queue' });
  await expect(queue).toBeVisible();
  const filters = queue.getByRole('group', { name: 'Filter work' });
  await expect(filters.getByRole('button', { name: /^Needs you/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(queue.getByRole('button', { name: /Review the bedroom brief/ })).toHaveAttribute('aria-current', 'true');
  const review = main.getByRole('complementary', { name: 'Work review' });
  await expect(review.getByRole('heading', { level: 3, name: 'Review the bedroom brief', exact: true })).toBeVisible();

  await queue.getByRole('button', { name: /Follow up with Sam Sample/ }).click();
  await expect(page).toHaveURL(/[?&]item=need-followup(?:&|$)/);
  await expect(review.getByRole('heading', { level: 3, name: 'Follow up with Sam Sample', exact: true })).toBeVisible();

  await filters.getByRole('button', { name: 'In progress', exact: true }).click();
  await expect(filters.getByRole('button', { name: 'In progress', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(queue.getByRole('button', { name: /Review the bedroom brief/ })).toHaveCount(0);
  await queue.getByRole('button', { name: /Compare lighting and joinery samples/ }).click();
  await expect(page).toHaveURL(/[?&]item=work-sourcing(?:&|$)/);
  await expect(review.getByRole('heading', { level: 3, name: 'Compare lighting and joinery samples', exact: true })).toBeVisible();

  for (const [tab, heading] of [['Office', 'In the office'], ['Handoffs', 'Handoffs'], ['Capacity', 'Capacity']] as const) {
    await tabs.getByRole('button', { name: tab, exact: true }).click();
    await expect(tabs.getByRole('button', { name: tab, exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(main.getByRole('heading', { level: 2, name: heading, exact: true })).toBeVisible();
  }
});
