import { expect, test } from '@playwright/test';

const sample = 'http://127.0.0.1:3101/preview';

test('390px Work shortcut opens the queue and keeps the selected task in the review panel', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(sample);
  const phone = page.getByRole('navigation', { name: 'Primary', exact: true });
  const work = phone.getByRole('link', { name: 'Work', exact: true });
  await work.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(sample + '?view=work');
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1, name: 'Work', exact: true })).toBeVisible();
  const tabs = main.getByRole('navigation', { name: 'Work sections' });
  await expect(tabs.getByRole('button', { name: 'Queue', exact: true })).toHaveAttribute('aria-current', 'page');
  const queue = main.getByRole('region', { name: 'Work queue' });
  const filters = queue.getByRole('group', { name: 'Filter work' });
  await expect(filters.getByRole('button', { name: /^Needs you/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(queue.getByRole('button', { name: /Review the bedroom brief/ })).toHaveAttribute('aria-current', 'true');

  await filters.getByRole('button', { name: 'In progress', exact: true }).click();
  await expect(filters.getByRole('button', { name: 'In progress', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(queue.getByRole('button', { name: /Review the bedroom brief/ })).toHaveCount(0);
  const sourcing = queue.getByRole('button', { name: /Compare lighting and joinery samples/ });
  await sourcing.click();
  await expect(page).toHaveURL(/[?&]item=work-sourcing(?:&|$)/);
  const review = main.getByRole('complementary', { name: 'Work review' });
  await expect(review.getByRole('heading', { level: 3, name: 'Compare lighting and joinery samples', exact: true })).toBeVisible();
  await expect(review.getByRole('button', { name: 'Open project' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});

test('queue links keep the exact task and tab, and unknown sample URLs fall back to Today', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(sample + '?view=work&tab=office#work-queue');
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1, name: 'Work', exact: true })).toBeVisible();
  const tabs = main.getByRole('navigation', { name: 'Work sections' });
  await expect(tabs.getByRole('button', { name: 'Office', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(main.getByRole('heading', { level: 2, name: 'In the office', exact: true })).toBeVisible();

  await tabs.getByRole('button', { name: 'Queue', exact: true }).click();
  const row = main.getByRole('region', { name: 'Work queue' }).getByRole('button', { name: /Follow up with Sam Sample/ });
  await row.click();
  await expect(page).toHaveURL(/[?&]item=need-followup(?:&|$)/);
  await expect(main.getByRole('complementary', { name: 'Work review' })
    .getByRole('heading', { level: 3, name: 'Follow up with Sam Sample', exact: true })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(sample + '?view=work&tab=office#work-queue');
  await expect(tabs.getByRole('button', { name: 'Office', exact: true })).toHaveAttribute('aria-current', 'page');

  await page.goto(sample + '?view=unknown&tab=nope&item=');
  await expect(page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening), John$/ })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Primary', exact: true })
    .getByRole('link', { name: 'Today', exact: true })).toHaveAttribute('aria-current', 'page');
});
