import { expect, test } from '@playwright/test';

const sample = 'http://127.0.0.1:3101/preview';

test('390px Desk shortcut opens a focused queue and returns to the exact filter', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(sample + '?view=desk');
  const queue = page.getByRole('navigation', { name: 'Studio records' }).getByRole('link', { name: 'Work queue' });
  await queue.focus();
  await page.keyboard.press('Enter');
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1, name: 'Work queue' })).toBeVisible();
  await expect(main.getByRole('heading', { name: /Today|Your team|Live agent feed/ })).toHaveCount(0);
  await expect(main.getByRole('link', { name: 'Needs a decision' })).toHaveCount(0);
  await expect(main.getByRole('region', { name: 'Chat with Robin Banks' })).toHaveCount(0);
  await expect(main.getByRole('region', { name: 'Review the bedroom brief' })).toHaveCount(0);
  await expect(main.getByText('Agent handoffs')).toHaveCount(0);

  const decisions = main.getByRole('navigation', { name: 'Filter tasks' }).getByRole('link', { name: 'Decisions' });
  await decisions.focus();
  await page.keyboard.press('Enter');
  await expect(decisions).toHaveAttribute('aria-current', 'page');
  await main.getByLabel('Assigned to').selectOption('pam');
  await main.getByRole('button', { name: 'Apply' }).click();
  const row = main.getByRole('link', { name: /Review the bedroom brief/ });
  await expect(row).toBeVisible();
  await expect(main.getByRole('link', { name: /Review the portal release notes/ })).toHaveCount(0);

  await row.focus();
  await page.keyboard.press('Enter');
  await expect(main.getByRole('heading', { name: 'Review the bedroom brief' })).toBeVisible();
  await expect(main.getByRole('navigation', { name: 'Filter tasks' })).toHaveCount(0);
  await expect(main.getByText('Agent handoffs', { exact: false })).not.toHaveCount(0);
  const back = main.getByRole('link', { name: 'Back to filtered queue' });
  await expect(back).toHaveAttribute('href', /filter=review&agent=pam/);
  await back.focus();
  await page.keyboard.press('Enter');
  await expect(decisions).toHaveAttribute('aria-current', 'page');
  await expect(main.getByLabel('Assigned to')).toHaveValue('pam');
  await expect(row).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});

test('legacy queue URLs lead to a truthful empty or missing-task view without unrelated content', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(sample + '?filter=review&agent=oscar#work-queue');
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1, name: 'Work queue' })).toBeVisible();
  await expect(main.getByText('Nothing in this view.')).toBeVisible();
  await expect(main.getByRole('heading', { name: /Today|Your team|Live agent feed/ })).toHaveCount(0);

  await page.goto(sample + '?task=not-visible&filter=due&agent=pam&page=2#review');
  await expect(main.getByText('This task is unavailable.')).toBeVisible();
  await expect(main.getByRole('link', { name: 'Back to filtered queue' })).toHaveAttribute('href', /filter=due&agent=pam&page=2/);
  await expect(main.getByRole('navigation', { name: 'Filter tasks' })).toHaveCount(0);
});
