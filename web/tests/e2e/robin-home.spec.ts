import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const sample = 'http://127.0.0.1:3101/preview?view=desk';

for (const width of [320, 390, 768, 1440]) {
  test(`Desk shows one inline Robin conversation at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(sample);
    await expect(page.getByRole('heading', { name: 'Desk.' })).toBeVisible();
    const chat = page.getByRole('region', { name: 'Chat with Robin Banks' });
    await expect(chat).toHaveCount(1);
    await expect(chat.getByRole('textbox', { name: 'Message Robin Banks' })).toBeVisible();
    await expect(page.locator('.michael-launcher')).toHaveCount(0);
    await expect(page.locator('.quick-add-trigger')).toHaveCount(0);
    for (const label of ['Work queue', 'Projects', 'Clients']) {
      await expect(page.getByRole('navigation', { name: 'Studio records' }).getByRole('link', { name: label })).toBeVisible();
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    await expect(page.getByText('Needs attention', { exact: true })).toBeVisible();
    const axe = await new AxeBuilder({ page }).include('.robin-desk').analyze();
    expect(axe.violations.filter((item) => item.impact === 'serious' || item.impact === 'critical').map((item) => item.id)).toEqual([]);
  });
}

test('questions link to their source and going back keeps the draft', async ({ page }) => {
  await page.goto(sample);
  const composer = page.getByRole('textbox', { name: 'Message Robin Banks' });
  await page.getByRole('button', { name: 'What needs my decision today?' }).click();
  await expect(composer).toBeFocused();
  await expect(composer).toHaveValue('What needs my decision today?');
  await composer.press('Enter');
  await composer.pressSequentially('Before lunch');
  await expect(composer).toHaveValue('What needs my decision today?\nBefore lunch');
  await page.getByText('Needs you', { exact: false }).filter({ hasText: 'Needs attention' }).first().click();
  await page.getByRole('link', { name: /Customer questions/ }).click();
  await expect(page).toHaveURL(/view=questions/);
  await page.goBack();
  await expect(composer).toHaveValue('What needs my decision today?\nBefore lunch');
  await composer.press('Control+Enter');
  await expect(page.getByRole('region', { name: 'Chat with Robin Banks' }).getByRole('alert'))
    .toHaveText('Sample workspace. Nothing was sent.');
  await expect(composer).toHaveValue('What needs my decision today?\nBefore lunch');
});

test('inline conversation search closes with Escape and restores focus', async ({ page }) => {
  await page.goto(sample);
  const search = page.getByRole('button', { name: 'Search conversation' });
  await search.click();
  await expect(page.getByRole('searchbox', { name: 'Find an older message' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(search).toBeFocused();
  await expect(page.getByRole('searchbox', { name: 'Find an older message' })).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
