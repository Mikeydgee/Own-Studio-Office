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

const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const storedTheme = (page: Page) => page.evaluate(() => {
  const value = document.cookie.split('; ').find((part) => part.startsWith('own_desk_theme='));
  return value ? value.split('=')[1] : null;
});

test.beforeAll(async ({ request }) => {
  expect((await request.post(service + '?state=active', { headers })).ok()).toBeTruthy();
});
test.afterAll(async ({ request }) => {
  expect((await request.post(service + '?state=off', { headers })).ok()).toBeTruthy();
});

test.beforeEach(async ({ context }) => {
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === fixture.appOrigin ? route.continue() : route.abort());
});

test.describe('Drafting Room theme across the Desk', () => {
  test('every page keeps the chosen theme and the top bar Dark mode toggle switches it', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIntoStudio(page, fixture.ownerEmail);
    const app = page.locator('.db-app');
    const landingMode = page.locator('button.dsk-mode');
    const topMode = page.locator('.db-top').getByRole('button', { name: 'Dark mode', exact: true });

    // The landing page rides the same theme as every other page.
    await expect(app).toHaveAttribute('data-desk-theme', 'evening');
    await expect(landingMode).toHaveAttribute('aria-pressed', 'false');
    await expect(topMode).toHaveAttribute('aria-pressed', 'true');
    await expect(topMode).toContainText('Dark mode');

    // Another page inherits Evening and switches to Day light from the top bar.
    await page.goto('/projects');
    await expect(app).toHaveAttribute('data-desk-theme', 'evening');
    await expect(app).toHaveCSS('background-color', 'rgb(25, 22, 19)');
    await topMode.click();
    await expect(app).toHaveAttribute('data-desk-theme', 'day');
    await expect(app).toHaveCSS('background-color', 'rgb(236, 230, 219)');
    await expect(topMode).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(() => storedTheme(page)).toBe('day');
    expect(await overflow(page)).toBeLessThanOrEqual(1);

    // The choice holds on other pages, including Work and the landing.
    await page.goto('/work');
    await expect(app).toHaveAttribute('data-desk-theme', 'day');
    await page.goto('/finance');
    await expect(app).toHaveAttribute('data-desk-theme', 'day');
    await page.goto('/');
    await expect(app).toHaveAttribute('data-desk-theme', 'day');
    await expect(landingMode).toHaveAttribute('aria-pressed', 'true');
    await expect(landingMode).toContainText('Evening');
    await expect(topMode).toHaveAttribute('aria-pressed', 'false');

    // The landing Day light / Evening switch updates the menu toggle and cookie too.
    await landingMode.click();
    await expect(app).toHaveAttribute('data-desk-theme', 'evening');
    await expect(topMode).toHaveAttribute('aria-pressed', 'true');
    await expect(landingMode).toContainText('Day light');
    await expect.poll(() => storedTheme(page)).toBe('evening');
    await page.reload();
    await expect(app).toHaveAttribute('data-desk-theme', 'evening');
    expect(await overflow(page)).toBeLessThanOrEqual(1);
  });

  test('the phone More menu carries the Dark mode toggle', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIntoStudio(page, fixture.ownerEmail);
    const app = page.locator('.db-app');
    await page.goto('/projects');
    await expect(app).toHaveAttribute('data-desk-theme', 'evening');
    expect(await overflow(page)).toBeLessThanOrEqual(1);

    await page.locator('.db-bottom-more').click();
    const menu = page.getByRole('dialog', { name: 'More pages' });
    const menuMode = menu.getByRole('button', { name: 'Dark mode', exact: true });
    await expect(menuMode).toBeVisible();
    await expect(menuMode).toHaveAttribute('aria-pressed', 'true');
    await expect(menuMode).toContainText('Evening is on');

    await menuMode.click();
    await expect(app).toHaveAttribute('data-desk-theme', 'day');
    await expect(menuMode).toHaveAttribute('aria-pressed', 'false');
    await expect(menuMode).toContainText('Day light is on');
    await expect.poll(() => storedTheme(page)).toBe('day');
    await menu.getByRole('button', { name: 'Close menu' }).click();
    await expect(menu).toBeHidden();

    // Day light survives a reload and another page.
    await page.reload();
    await expect(app).toHaveAttribute('data-desk-theme', 'day');
    await page.goto('/bookings');
    await expect(app).toHaveAttribute('data-desk-theme', 'day');
    expect(await overflow(page)).toBeLessThanOrEqual(1);

    // The menu switches back to Evening.
    await page.locator('.db-bottom-more').click();
    await expect(menuMode).toHaveAttribute('aria-pressed', 'false');
    await menuMode.click();
    await expect(app).toHaveAttribute('data-desk-theme', 'evening');
    await expect(menuMode).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => storedTheme(page)).toBe('evening');
  });
});
