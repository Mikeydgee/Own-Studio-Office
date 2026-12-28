import { expect, test, type Page } from '@playwright/test';
import fixture from '../fixtures/signed-in-data.json' with { type: 'json' };

const service = new URL('/__fixture/navigation', fixture.providerOrigin).href;
const headers = { 'x-fixture-key': 'synthetic-loopback-publishable-key' };

async function signIntoStudio(page: Page, email: string) {
  await page.goto('/sign-in');
  await page.getByLabel('Studio email').fill(email);
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await expect(page).toHaveURL(/status=sent/);
  await page.getByLabel('Studio email').fill(email);
  await page.getByLabel('Email code', { exact: true }).fill(fixture.emailCode);
  await page.getByRole('button', { name: 'Verify email code' }).click();
  await expect(page.getByRole('heading', { name: 'Authenticator' })).toBeVisible();
  await page.getByLabel('Authenticator code').fill(fixture.mfaCode);
  await page.getByRole('button', { name: 'Open Studio Desk' }).click();
  await expect(page).toHaveURL(fixture.appOrigin + '/');
}

const sheet = (page: Page) => page.locator('#today-sheet');
const needs = (page: Page) => page.getByRole('region', { name: 'Needs you' });
const lanes = (page: Page) => page.getByRole('group', { name: 'Filter decisions by type' });
const rail = (page: Page) => needs(page).locator('.dsk-rail-list');
const block = (page: Page, index: number) => sheet(page).locator('.dsk-titleblock > div').nth(index).locator('dd');
const stat = (page: Page, label: string) => page.locator('.dsk-mast-stats > div')
  .filter({ has: page.locator('dt', { hasText: label }) }).locator('dd');
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test.beforeEach(async ({ context }) => {
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === fixture.appOrigin ? route.continue() : route.abort());
});

test.describe('quiet desk on the signed-in landing page', () => {
  test('owner sees the waiting queues one at a time with the studio floor below', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIntoStudio(page, fixture.ownerEmail);
    await expect(page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening), John$/ })).toBeVisible();
    await expect(page.locator('.db-app')).toHaveAttribute('data-desk-theme', 'evening');
    await expect(needs(page)).toBeVisible();
    await expect(needs(page).locator('.dsk-waiting')).toHaveText('6 waiting');
    await expect(stat(page, 'Waiting')).toHaveText('6');
    await expect(stat(page, 'Moving')).toHaveText('0');
    await expect(page.locator('.dsk-keys')).toBeVisible();

    await expect(rail(page).getByRole('link')).toHaveCount(4);
    await expect(rail(page).getByRole('link', { name: /Customer questions/ })).toHaveAttribute('aria-current', 'true');
    await expect(sheet(page).getByRole('heading', { level: 2, name: 'Customer questions' })).toBeVisible();
    await expect(block(page, 0)).toHaveText('Customer questions');
    await expect(block(page, 1)).toHaveText('1');
    await expect(block(page, 2)).toHaveText('01 / 04');
    await expect(sheet(page).getByRole('link', { name: 'Open customer questions' })).toHaveAttribute('href', '/questions');
    await expect(page.locator('.dsk-progress-text')).toHaveText('Decision 1 of 4 · 6 waiting');

    await page.getByRole('link', { name: 'Next decision', exact: true }).click();
    await expect(page).toHaveURL(fixture.appOrigin + '/?item=queue-followups#today-sheet');
    await expect(sheet(page).getByRole('heading', { level: 2, name: 'Follow-ups due' })).toBeVisible();
    await expect(sheet(page).getByRole('link', { name: 'Open follow-ups' })).toHaveAttribute('href', '/follow-ups');
    await expect(sheet(page)).toBeFocused();

    await rail(page).getByRole('link', { name: /Documents to review/ }).click();
    await expect(page).toHaveURL(fixture.appOrigin + '/?item=queue-documents#today-sheet');
    await expect(sheet(page).getByRole('heading', { level: 2, name: 'Documents to review' })).toBeVisible();
    await expect(sheet(page).getByRole('link', { name: 'Open documents' })).toHaveAttribute('href', '/knowledge');

    await lanes(page).getByRole('link', { name: 'Approvals', exact: true }).click();
    await expect(page).toHaveURL(/[?&]lane=approvals/);
    await expect(lanes(page).getByRole('link', { name: 'Approvals', exact: true })).toHaveAttribute('aria-current', 'true');
    await expect(rail(page).getByRole('link')).toHaveCount(2);
    await expect(sheet(page).getByRole('heading', { level: 2, name: 'Documents to review' })).toBeVisible();

    await lanes(page).getByRole('link', { name: 'Work', exact: true }).click();
    await expect(page).toHaveURL(/[?&]lane=work/);
    await expect(rail(page)).toHaveCount(0);
    await expect(needs(page).locator('.dsk-rail-empty')).toHaveText('No work decisions are waiting.');
    await expect(sheet(page).getByRole('heading', { level: 2, name: 'Nothing in this lane' })).toBeVisible();
    await expect(page.locator('.dsk-progress-text')).toHaveText('Work · 0 waiting');
    await sheet(page).getByRole('link', { name: 'Show all decisions' }).click();
    await expect(page).toHaveURL(fixture.appOrigin + '/#today-sheet');
    await expect(rail(page).getByRole('link')).toHaveCount(4);

    const floor = page.locator('#today-floor');
    await expect(floor).toBeVisible();
    await expect(floor.getByRole('heading', { level: 2, name: 'The studio floor' })).toBeVisible();
    await expect(floor).toContainText('No projects yet. New projects appear here with their stage and progress.');
    await expect(floor.locator('.dsk-week')).toContainText('Tasks done');
    await expect(floor.locator('.dsk-week')).toContainText('Open pipeline');
    await expect(floor.getByRole('link', { name: /^Weekly brief/ })).toHaveAttribute('href', '/brief');
    await expect(floor.getByRole('link', { name: /^Open approvals/ })).toHaveAttribute('href', '/approvals');

    const hide = page.getByRole('button', { name: 'Hide the studio' });
    await expect(hide).toHaveAttribute('aria-expanded', 'true');
    await hide.click();
    await expect(floor).toBeHidden();
    await expect(page.getByRole('button', { name: 'Look at the studio' })).toHaveAttribute('aria-expanded', 'false');
    await page.getByRole('button', { name: 'Look at the studio' }).click();
    await expect(floor).toBeVisible();
    expect(await overflow(page)).toBeLessThanOrEqual(1);
  });

  test('Day light holds through a reload and the phone layout puts the decision before the rail', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIntoStudio(page, fixture.ownerEmail);
    const app = page.locator('.db-app');
    await expect(app).toHaveAttribute('data-desk-theme', 'evening');
    await expect(page.locator('button.dsk-mode')).toHaveAttribute('aria-pressed', 'false');
    await page.locator('button.dsk-mode').click();
    await expect(app).toHaveAttribute('data-desk-theme', 'day');
    await expect(page.locator('button.dsk-mode')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('button.dsk-mode')).toContainText('Evening');
    const day = await sheet(page).evaluate((node) => getComputedStyle(node).backgroundColor);

    await page.reload();
    await expect(app).toHaveAttribute('data-desk-theme', 'day');
    await expect(page.locator('button.dsk-mode')).toHaveAttribute('aria-pressed', 'true');
    await expect(sheet(page).getByRole('heading', { level: 2, name: 'Customer questions' })).toBeVisible();
    await expect(sheet(page)).toHaveCSS('background-color', day);
    const sheetBox = await sheet(page).boundingBox();
    const railBox = await needs(page).boundingBox();
    expect(sheetBox).not.toBeNull();
    expect(railBox).not.toBeNull();
    expect(sheetBox!.y).toBeLessThan(railBox!.y);
    expect(await overflow(page)).toBeLessThanOrEqual(1);

    await page.locator('button.dsk-mode').click();
    await expect(app).toHaveAttribute('data-desk-theme', 'evening');
    await page.reload();
    await expect(app).toHaveAttribute('data-desk-theme', 'evening');
  });
});

test.describe('quiet desk with work decisions', () => {
  test.beforeEach(async ({ request }) => {
    expect((await request.post(service + '?state=active', { headers })).ok()).toBeTruthy();
  });
  test.afterEach(async ({ request }) => {
    expect((await request.post(service + '?state=off', { headers })).ok()).toBeTruthy();
  });

  test('work decisions lead the rail, open in the review sheet and move with the arrow keys', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIntoStudio(page, fixture.ownerEmail);
    await expect(rail(page).getByRole('link')).toHaveCount(12);
    const first = rail(page).getByRole('link').first();
    await expect(first).toContainText('Different handoff task');
    await expect(first).toHaveAttribute('aria-current', 'true');
    await expect(page.locator('.dsk-rail-more')).toHaveText('View all 52 work decisions');
    await expect(page.locator('.dsk-rail-more')).toHaveAttribute('href', '/work?filter=review');

    await expect(sheet(page).getByRole('heading', { level: 2, name: 'Different handoff task' })).toBeVisible();
    await expect(sheet(page).locator('.review.panel')).toBeVisible();
    await expect(block(page, 0)).toHaveText('Work decision');
    await expect(block(page, 1)).toHaveText('Holly Daze');
    await expect(block(page, 2)).toHaveText('No date set');
    await expect(block(page, 3)).toHaveText('01 / 12');
    await expect(page.locator('.dsk-progress-text')).toHaveText('Decision 1 of 12 · 58 waiting');

    await page.locator('.dsk-hello').click();
    await page.keyboard.press('ArrowRight');
    await expect(page).toHaveURL(fixture.appOrigin + '/?item=91100000-0000-4000-8000-000000000001#today-sheet');
    await expect(sheet(page).getByRole('heading', { level: 2, name: 'Newer fixture task 1' })).toBeVisible();
    await expect(sheet(page)).toBeFocused();
    await expect(block(page, 3)).toHaveText('02 / 12');
    await expect(page.locator('.dsk-progress-text')).toHaveText('Decision 2 of 12 · 58 waiting');

    await page.locator('.dsk-hello').click();
    await page.keyboard.press('ArrowLeft');
    await expect(sheet(page).getByRole('heading', { level: 2, name: 'Different handoff task' })).toBeVisible();
    await expect(sheet(page)).toBeFocused();

    await lanes(page).getByRole('link', { name: 'Questions', exact: true }).click();
    await expect(page).toHaveURL(fixture.appOrigin + '/?lane=questions#today-sheet');
    await expect(rail(page).getByRole('link')).toHaveCount(1);
    await expect(sheet(page).getByRole('heading', { level: 2, name: 'Customer questions' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Next decision', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Next decision', exact: true })).toBeDisabled();
    expect(await overflow(page)).toBeLessThanOrEqual(1);
  });

  test('a bookmarked work decision opens straight in the sheet at phone width', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIntoStudio(page, fixture.ownerEmail);
    await page.goto('/?item=91000000-0000-4000-8000-000000000002');
    await expect(sheet(page)).toHaveCount(1);
    await expect(sheet(page).getByRole('heading', { level: 2, name: 'Different handoff task' })).toBeVisible();
    await expect(rail(page).getByRole('link', { name: /Different handoff task/ })).toHaveAttribute('aria-current', 'true');
    const sheetBox = await sheet(page).boundingBox();
    const railBox = await needs(page).boundingBox();
    expect(sheetBox!.y).toBeLessThan(railBox!.y);
    expect(await overflow(page)).toBeLessThanOrEqual(1);
  });
});
