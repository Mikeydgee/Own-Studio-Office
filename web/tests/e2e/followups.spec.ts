import { test, expect } from '@playwright/test';

for (const width of [390, 1440]) {
  test(`follow-up shortcuts and approval reset at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('http://127.0.0.1:3101/preview');
    await page.locator('.briefing-action[href="/preview?view=follow-ups#due"]').click();
    await expect(page).toHaveURL(/follow-ups#due$/);
    await page.locator('.followup-figures a[href="#reply"]').click();
    await expect(page).toHaveURL(/#reply$/);
    const composer = page.locator('#reply details.followup-compose').first();
    await composer.locator('summary').click();
    const approval = composer.getByRole('checkbox');
    for (const field of ['recipient', 'subject', 'body']) {
      await approval.check();
      await composer.locator(`[name="${field}"]`).fill('edited@example.com');
      await expect(approval).not.toBeChecked();
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
