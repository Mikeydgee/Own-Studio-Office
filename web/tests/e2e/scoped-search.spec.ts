import { expect, test } from '@playwright/test';

const sample = 'http://127.0.0.1:3101/preview';

test('sample search jumps to a record and answers a plain-English question on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(sample);
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Search or ask Robin' });
  const search = palette.getByRole('searchbox', { name: 'Search or ask Robin' });
  await expect(search).toBeFocused();
  await search.fill('garden');
  const results = palette.getByRole('region', { name: 'Search results' });
  await expect(results.getByRole('button', { name: /^Garden Room Residence/ })).toBeVisible();
  await expect(palette.getByRole('region', { name: 'Answer from Robin' })).toHaveCount(0);
  await search.press('Enter');
  await expect(page).toHaveURL(/view=projects(?:&|$)/);
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1, name: 'Projects', exact: true })).toBeVisible();
  await expect(main.getByRole('heading', { level: 3, name: 'Garden Room Residence', exact: true })).toBeVisible();

  await page.keyboard.press('Control+k');
  const asked = page.getByRole('dialog', { name: 'Search or ask Robin' }).getByRole('searchbox', { name: 'Search or ask Robin' });
  await asked.fill('What needs me today?');
  const answer = page.getByRole('region', { name: 'Answer from Robin' });
  await expect(answer).toContainText('Start with the bedroom brief.');
  await expect(answer.getByRole('button', { name: 'Open the bedroom brief' })).toBeVisible();
  await asked.press('Enter');
  await expect(page).toHaveURL(/view=work(?:&|$)/);
  await expect(main.getByRole('heading', { level: 1, name: 'Work', exact: true })).toBeVisible();
  await expect(main.getByRole('complementary', { name: 'Work review' })
    .getByRole('heading', { level: 3, name: 'Review the bedroom brief', exact: true })).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(/view=projects(?:&|$)/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});

test('search closes with Escape and returns focus to the trigger', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(sample);
  const trigger = page.getByRole('button', { name: 'Search or ask Robin' });
  await trigger.click();
  const palette = page.getByRole('dialog', { name: 'Search or ask Robin' });
  await expect(palette.getByRole('searchbox', { name: 'Search or ask Robin' })).toBeFocused();
  await expect(palette.getByRole('button', { name: 'What needs me today?' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(palette).toHaveCount(0);
  await expect(trigger).toBeFocused();
});
