import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const sample = 'http://127.0.0.1:3101/preview';

const sheet = (page: Page) => page.locator('#today-sheet');
const needs = (page: Page) => page.getByRole('region', { name: 'Needs you' });
const lanes = (page: Page) => page.getByRole('group', { name: 'Filter decisions by type' });
const rail = (page: Page) => needs(page).locator('.dsk-rail-list');
const APPROVE = /^(Approve and send|Approve answer|Approve template|Approve for build)$/;

// Clicks before hydration are lost, so wait until the first client button is live.
async function openDesk(page: Page, url = sample) {
  await page.goto(url);
  await page.waitForFunction(() =>
    Object.keys(document.querySelector('button.dsk-mode') ?? {}).some((key) => key.startsWith('__reactProps$')));
}

test('the studio floor sits below the desk with projects, the week ahead and this week', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openDesk(page);
  const floor = page.locator('#today-floor');
  await expect(floor).toBeVisible();
  await expect(floor.getByRole('heading', { level: 2, name: 'The studio floor' })).toBeVisible();
  await expect(floor.getByRole('img', { name: '58% complete' })).toBeVisible();
  await expect(floor.locator('.dsk-proj').first()).toContainText('Garden Room Residence');
  await expect(floor.locator('.dsk-next')).toContainText('Garden room consultation');
  await expect(floor.locator('.db-week-stats')).toContainText('Jobs finished');
  await expect(floor.locator('.db-week-stats')).toContainText('£68,500');
  await expect(floor.getByRole('link', { name: /^Weekly brief/ })).toBeVisible();
  await expect(floor.getByRole('link', { name: /^Open approvals/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);

  const toggle = page.getByRole('button', { name: 'Hide the studio' });
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(toggle).toHaveAttribute('aria-controls', 'today-floor');
  await toggle.click();
  await expect(floor).toBeHidden();
  await expect(page.getByRole('button', { name: 'Look at the studio' })).toHaveAttribute('aria-expanded', 'false');
  await page.getByRole('button', { name: 'Look at the studio' }).click();
  await expect(floor).toBeVisible();
});

test('Day light and Evening switch the desk palette and keep the current decision', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openDesk(page);
  const root = page.locator('.daybook');
  const mode = page.locator('button.dsk-mode');
  await expect(root).toHaveAttribute('data-desk-theme', 'evening');
  await expect(mode).toHaveAttribute('aria-pressed', 'false');
  await expect(mode).toContainText('Day light');
  const evening = await sheet(page).evaluate((node) => getComputedStyle(node).backgroundColor);

  await rail(page).getByRole('link', { name: /Can you quote for the garden room too\?/ }).click();
  await expect(sheet(page).getByRole('heading', { level: 3, name: 'Can you quote for the garden room too?', exact: true })).toBeVisible();

  await mode.click();
  await expect(root).toHaveAttribute('data-desk-theme', 'day');
  await expect(mode).toHaveAttribute('aria-pressed', 'true');
  await expect(mode).toContainText('Evening');
  const day = await sheet(page).evaluate((node) => getComputedStyle(node).backgroundColor);
  expect(day).not.toBe(evening);
  await expect(sheet(page).getByRole('heading', { level: 3, name: 'Can you quote for the garden room too?', exact: true })).toBeVisible();
  await expect(sheet(page).locator('.db-draft')).toHaveCSS('color', 'rgb(39, 36, 31)');

  await mode.click();
  await expect(root).toHaveAttribute('data-desk-theme', 'evening');
  await expect(mode).toHaveAttribute('aria-pressed', 'false');
  expect(await sheet(page).evaluate((node) => getComputedStyle(node).backgroundColor)).toBe(evening);
});

for (const width of [320, 390, 768, 1440]) {
  test(`Quiet Desk shows one decision and its sheet at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await openDesk(page);
    await expect(page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening), John$/ })).toBeVisible();
    await expect(needs(page)).toBeVisible();
    await expect(needs(page).locator('.dsk-waiting')).toHaveText('5 waiting');
    await expect(rail(page).getByRole('link', { name: /Review the bedroom brief/ })).toHaveAttribute('aria-current', 'true');
    await expect(sheet(page)).toHaveCount(1);
    await expect(sheet(page).getByRole('heading', { level: 3, name: 'Review the bedroom brief', exact: true })).toBeVisible();
    await expect(sheet(page).locator('.dsk-titleblock')).toContainText('Work decision');
    await expect(sheet(page).locator('.dsk-titleblock')).toContainText('01 / 05');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    const axe = await new AxeBuilder({ page }).include('.daybook').analyze();
    const serious = axe.violations.filter((item) => item.impact === 'serious' || item.impact === 'critical');
    expect(serious.flatMap((item) => item.nodes.map((node) => `${item.id}: ${node.target.join(' ')}`))).toEqual([]);
  });
}

test('choosing another decision swaps the sheet and an approval can be undone', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openDesk(page);
  await rail(page).getByRole('link', { name: /Can you quote for the garden room too\?/ }).click();
  await expect(page).toHaveURL(/[?&]item=need-question(?:&|$)/);
  await expect(sheet(page).getByRole('heading', { level: 3, name: 'Can you quote for the garden room too?', exact: true })).toBeVisible();
  await expect(sheet(page).getByRole('heading', { level: 3, name: 'Review the bedroom brief', exact: true })).toHaveCount(0);
  await expect(page.locator('.dsk-progress-text')).toHaveText('Decision 2 of 5 · 5 waiting');

  await sheet(page).getByRole('button', { name: 'Approve answer', exact: true }).click();
  await expect(sheet(page).getByRole('heading', { level: 4, name: 'Answer approved', exact: true })).toBeVisible();
  await expect(needs(page).locator('.dsk-waiting')).toHaveText('4 waiting');
  await expect(rail(page).getByRole('link', { name: /Can you quote for the garden room too\?/ })).toHaveAttribute('data-done', 'true');
  const next = sheet(page).getByRole('button', { name: 'Next need', exact: true });
  await expect(next).toBeFocused();

  await sheet(page).getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(needs(page).locator('.dsk-waiting')).toHaveText('5 waiting');
  await expect(sheet(page).getByRole('heading', { level: 3, name: 'Can you quote for the garden room too?', exact: true })).toBeVisible();
  await expect(rail(page).getByRole('link', { name: /Can you quote for the garden room too\?/ })).not.toHaveAttribute('data-done', 'true');

  await sheet(page).getByRole('button', { name: 'Approve answer', exact: true }).click();
  await sheet(page).getByRole('button', { name: 'Next need', exact: true }).click();
  await expect(page).toHaveURL(sample);
  await expect(sheet(page).getByRole('heading', { level: 3, name: 'Review the bedroom brief', exact: true })).toBeVisible();
  await expect(sheet(page)).toBeFocused();
});

test('lanes filter the quiet rail and the arrow keys move between decisions', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openDesk(page);
  const laneNav = lanes(page);

  await laneNav.getByRole('link', { name: 'Approvals', exact: true }).click();
  await expect(laneNav.getByRole('link', { name: 'Approvals', exact: true })).toHaveAttribute('aria-current', 'true');
  await expect(rail(page).getByRole('link')).toHaveCount(1);
  await expect(sheet(page).getByRole('heading', { level: 3, name: 'Approve the handover email', exact: true })).toBeVisible();
  await expect(page.locator('.dsk-progress-text')).toHaveText('Decision 1 of 1 · 1 waiting');
  await expect(page.getByRole('button', { name: 'Previous decision' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Next decision' })).toBeDisabled();

  await laneNav.getByRole('link', { name: 'Work', exact: true }).click();
  await expect(sheet(page).getByRole('heading', { level: 3, name: 'Review the bedroom brief', exact: true })).toBeVisible();

  await laneNav.getByRole('link', { name: 'All', exact: true }).click();
  await expect(rail(page).getByRole('link')).toHaveCount(5);
  await expect(sheet(page).getByRole('heading', { level: 3, name: 'Review the bedroom brief', exact: true })).toBeVisible();

  // Typing in the prepared reply keeps the arrow keys for the text.
  await sheet(page).locator('.db-draft textarea').focus();
  await page.keyboard.press('ArrowRight');
  await expect(sheet(page).getByRole('heading', { level: 3, name: 'Review the bedroom brief', exact: true })).toBeVisible();

  await page.locator('.dsk-hello').click();
  await page.keyboard.press('ArrowRight');
  await expect(sheet(page).getByRole('heading', { level: 3, name: 'Can you quote for the garden room too?', exact: true })).toBeVisible();
  await expect(sheet(page)).toBeFocused();
  await page.keyboard.press('j');
  await expect(sheet(page).getByRole('heading', { level: 3, name: 'Follow up with Sam Sample', exact: true })).toBeVisible();
  await page.keyboard.press('k');
  await expect(sheet(page).getByRole('heading', { level: 3, name: 'Can you quote for the garden room too?', exact: true })).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await expect(sheet(page).getByRole('heading', { level: 3, name: 'Review the bedroom brief', exact: true })).toBeVisible();
});

test('approving every decision rests on the all-clear sheet and reopens the studio floor', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openDesk(page);
  const floor = page.locator('#today-floor');
  await page.getByRole('button', { name: 'Hide the studio' }).click();
  await expect(floor).toBeHidden();

  for (let left = 5; left > 1; left -= 1) {
    await expect(needs(page).locator('.dsk-waiting')).toHaveText(`${left} waiting`);
    await sheet(page).getByRole('button', { name: APPROVE }).click();
    await expect(sheet(page).locator('.db-review-resolved')).toBeVisible();
    const next = sheet(page).getByRole('button', { name: 'Next need', exact: true });
    await expect(next).toBeFocused();
    await next.click();
  }
  await expect(needs(page).locator('.dsk-waiting')).toHaveText('1 waiting');
  await sheet(page).getByRole('button', { name: APPROVE }).click();

  await expect(needs(page).locator('.dsk-waiting')).toHaveText('0 waiting');
  await expect(rail(page).getByRole('link')).toHaveCount(5);
  for (const link of await rail(page).getByRole('link').all()) await expect(link).toHaveAttribute('data-done', 'true');
  await expect(sheet(page)).toHaveClass(/dsk-sheet--clear/);
  await expect(sheet(page).getByRole('heading', { level: 2, name: 'You’re clear' })).toBeVisible();
  await expect(sheet(page)).toBeFocused();
  await expect(page.locator('.dsk-progress-text')).toHaveText('All clear · 0 waiting');
  await expect(floor).toBeVisible();
  await expect(page.getByRole('button', { name: 'Hide the studio' })).toHaveAttribute('aria-expanded', 'true');
});
