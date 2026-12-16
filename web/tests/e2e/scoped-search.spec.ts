import { expect, test } from '@playwright/test';

const preview = 'http://127.0.0.1:3101/preview';

test('scoped sample search keeps Enter on the focused result and works on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${preview}?view=search&q=garden`);
  const search = page.getByRole('searchbox', { name: 'Search the Desk' });
  const scope = page.getByRole('combobox', { name: 'Search in' });
  await expect(search).toHaveValue('garden');
  const lead = page.getByRole('link', { name: /Garden room, West Bridgford/ });
  await lead.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/view=growth#pipeline/);
  await page.goBack();
  await expect(search).toHaveValue('garden');
  await page.keyboard.press('Control+k');
  await expect(search).toBeFocused();
  await scope.selectOption('project');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page).toHaveURL(/kind=project/);
  await expect(page.getByText('Garden Room Residence', { exact: true })).toBeVisible();
  await expect(page.getByText('Garden room, West Bridgford', { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});
