import { expect, test, type Page } from '@playwright/test';
import fixture from '../fixtures/signed-in-data.json' with { type: 'json' };

async function signIntoStudio(page: Page, email: string) {
  await page.goto('/sign-in');
  await page.getByLabel('Studio email').fill(email);
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await expect(page).toHaveURL(/status=sent/);
  await page.getByLabel('Studio email').fill(email);
  await page.getByLabel('Email code', { exact: true }).fill(fixture.emailCode);
  await page.getByRole('button', { name: 'Verify email code' }).click();
  await expect(page.getByRole('heading', { name: 'Authenticator' })).toBeVisible({ timeout: 20_000 });
  await page.getByLabel('Authenticator code').fill(fixture.mfaCode);
  await page.getByRole('button', { name: 'Open Studio Desk' }).click();
  await expect(page).toHaveURL(fixture.appOrigin + '/', { timeout: 20_000 });
}

test.beforeEach(async ({ context }) => {
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === fixture.appOrigin ? route.continue() : route.abort());
});

test.describe('phone chat', () => {
  test.use({ hasTouch: true });

  test('on a phone the chat fills the window, closes with the corner X and opens from the bottom bar', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIntoStudio(page, fixture.ownerEmail);
  const phone = page.getByRole('navigation', { name: 'Primary mobile', exact: true });
  const chatLink = phone.getByRole('link', { name: 'Chat', exact: true });
  await expect(chatLink).toBeVisible();
  await chatLink.tap();
  await expect(page).toHaveURL(fixture.appOrigin + '/ask');
  await expect(chatLink).toHaveAttribute('aria-current', 'page');

  const chat = page.locator('#michael-chat');
  await expect(chat).toBeVisible();
  const box = await chat.boundingBox();
  expect(box).not.toBeNull();
  expect(Math.round(box!.x)).toBe(0);
  expect(Math.round(box!.y)).toBe(0);
  expect(Math.round(box!.width)).toBe(390);
  expect(Math.round(box!.height)).toBe(844);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  // The chat covers the bottom bar while it is open.
  expect(await page.evaluate(() =>
    Boolean(document.elementFromPoint(innerWidth / 2, innerHeight - 12)?.closest('#michael-chat')))).toBe(true);

  // The X sits in the top corner and is big enough to tap.
  const close = chat.getByRole('button', { name: 'Close the chat' });
  await expect(close).toBeVisible();
  const corner = await close.boundingBox();
  expect(corner).not.toBeNull();
  expect(corner!.x).toBeGreaterThan(390 - 70);
  expect(corner!.y).toBeLessThan(70);
  expect(corner!.width).toBeGreaterThanOrEqual(44);
  expect(corner!.height).toBeGreaterThanOrEqual(44);

  // X closes the chat and returns to the page it was opened from.
  await close.tap();
  await expect(page).toHaveURL(fixture.appOrigin + '/');
  await expect(page.locator('#michael-chat')).toHaveCount(0);
  await phone.getByRole('link', { name: 'Work', exact: true }).tap();
  await expect(page).toHaveURL(fixture.appOrigin + '/work');
  await phone.getByRole('link', { name: 'Chat', exact: true }).tap();
  await expect(page).toHaveURL(fixture.appOrigin + '/ask');
  await expect(page.locator('#michael-chat')).toBeVisible();
  await page.locator('#michael-chat').getByRole('button', { name: 'Close the chat' }).tap();
  await expect(page).toHaveURL(fixture.appOrigin + '/work');
  });
});

test('on a desktop the chat stays in the page and has no close X in the corner', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await signIntoStudio(page, fixture.ownerEmail);
  await page.goto('/ask');
  const chat = page.locator('#michael-chat');
  await expect(chat).toBeVisible();
  const box = await chat.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeLessThan(1000);
  expect(box!.height).toBeLessThan(900);
  await expect(page.getByRole('button', { name: 'Close the chat' })).toHaveCount(0);
});
