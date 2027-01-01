import { test, expect } from '@playwright/test';

for (const width of [390, 1440]) {
  test(`sample follow-ups open in Work and local ones can be done and undone at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('http://127.0.0.1:3101/preview?view=clients&tab=follow-ups');
    const main = page.getByRole('main');
    await expect(main.getByRole('heading', { level: 1, name: 'Clients', exact: true })).toBeVisible();
    await expect(main.getByRole('navigation', { name: 'Clients sections' })
      .getByRole('button', { name: 'Follow-ups', exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(main.getByRole('heading', { level: 2, name: 'Follow-ups', exact: true })).toBeVisible();

    const list = main.locator('.db-followup-list');
    const sam = list.locator('li').filter({ hasText: 'Sam Sample' });
    await expect(sam).toContainText('Proposal sent 4 December');
    await expect(sam.getByRole('button', { name: 'Open follow-up' })).toBeVisible();

    const alex = list.locator('li').filter({ hasText: 'Alex Sample' });
    await alex.getByRole('button', { name: 'Mark done', exact: true }).click();
    await expect(alex.getByRole('button', { name: 'Undo', exact: true })).toBeVisible();
    await expect(alex).toContainText('Done');
    await alex.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(alex.getByRole('button', { name: 'Mark done', exact: true })).toBeVisible();

    await sam.getByRole('button', { name: 'Open follow-up' }).click();
    await expect(page).toHaveURL(/view=work(?:&|$)/);
    await expect(page).toHaveURL(/[?&]item=need-followup(?:&|$)/);
    const review = main.getByRole('complementary', { name: 'Work review' });
    await expect(review.getByRole('heading', { level: 3, name: 'Follow up with Sam Sample', exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
