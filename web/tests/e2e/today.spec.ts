import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const sample = 'http://127.0.0.1:3101/preview';

for (const width of [320, 390, 768, 1440]) {
  test(`Today shows one selected need and its review at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(sample);
    await expect(page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening), John$/ })).toBeVisible();
    const needs = page.getByRole('region', { name: 'Needs you' });
    await expect(needs).toBeVisible();
    await expect(needs.locator('.db-count')).toHaveText('5');
    await expect(needs.locator('.db-needs-list').getByRole('button', { name: /Review the bedroom brief/ })).toHaveAttribute('aria-current', 'true');
    const review = page.getByRole('complementary', { name: 'Selected need' });
    await expect(review).toHaveCount(1);
    await expect(review.getByRole('heading', { level: 3, name: 'Review the bedroom brief', exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    const axe = await new AxeBuilder({ page }).include('.daybook').analyze();
    const serious = axe.violations.filter((item) => item.impact === 'serious' || item.impact === 'critical');
    expect(serious.flatMap((item) => item.nodes.map((node) => `${item.id}: ${node.target.join(' ')}`))).toEqual([]);
  });
}

test('choosing another need swaps the review and an approval can be undone', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(sample);
  const needs = page.getByRole('region', { name: 'Needs you' });
  await needs.locator('.db-needs-list').getByRole('button', { name: /Can you quote for the garden room too\?/ }).click();
  await expect(page).toHaveURL(/[?&]item=need-question(?:&|$)/);
  const review = page.getByRole('complementary', { name: 'Selected need' });
  await expect(review.getByRole('heading', { level: 3, name: 'Can you quote for the garden room too?', exact: true })).toBeVisible();
  await expect(review.getByRole('heading', { level: 3, name: 'Review the bedroom brief', exact: true })).toHaveCount(0);
  await review.getByRole('button', { name: 'Approve answer', exact: true }).click();
  await expect(review.getByRole('heading', { level: 4, name: 'Answer approved', exact: true })).toBeVisible();
  await expect(needs.locator('.db-count')).toHaveText('4');
  await review.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(needs.locator('.db-count')).toHaveText('5');
  await expect(review.getByRole('heading', { level: 3, name: 'Can you quote for the garden room too?', exact: true })).toBeVisible();
});
