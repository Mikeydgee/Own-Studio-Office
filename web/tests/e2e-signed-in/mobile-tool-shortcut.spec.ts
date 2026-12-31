import { expect, test } from '@playwright/test';
import fixture from '../fixtures/signed-in-data.json' with { type: 'json' };

test('shortcut focuses the active phone Tools search instead of navigating behind its dialog', async ({ page, context }) => {
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === fixture.appOrigin ? route.continue() : route.abort());
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/sign-in');
  await page.getByLabel('Studio email').fill(fixture.ownerEmail);
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await expect(page).toHaveURL(/status=sent/);
  await page.getByLabel('Studio email').fill(fixture.ownerEmail);
  await page.getByLabel('Email code', { exact: true }).fill(fixture.emailCode);
  await page.getByRole('button', { name: 'Verify email code' }).click();
  await expect(page.getByRole('heading', { name: 'Authenticator' })).toBeVisible({ timeout: 20_000 });
  await page.getByLabel('Authenticator code').fill(fixture.mfaCode);
  await page.getByRole('button', { name: 'Open Studio Desk' }).click();
  await expect(page).toHaveURL(fixture.appOrigin + '/', { timeout: 20_000 });

  const tools = page.getByRole('button', { name: 'Studio tools', exact: true });
  await tools.press('Enter');
  const drawer = page.getByRole('dialog', { name: 'Studio tools', exact: true });
  await expect(drawer.getByRole('button', { name: 'Close menu' })).toBeFocused();
  const toolsSearch = drawer.getByRole('searchbox', { name: 'Search the Desk' });

  await page.keyboard.press('Control+k');
  await expect(toolsSearch).toBeFocused();
  await expect(page).toHaveURL(fixture.appOrigin + '/');
  // A second shortcut should let an owner replace the query without touching the screen.
  await toolsSearch.fill('old search');
  await drawer.getByRole('button', { name: 'Close menu' }).focus();
  await page.keyboard.press('Meta+k');
  await expect(toolsSearch).toBeFocused();
  await expect(toolsSearch).toHaveJSProperty('selectionStart', 0);
  await expect(toolsSearch).toHaveJSProperty('selectionEnd', 'old search'.length);

  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await expect(tools).toBeFocused();

  // Opening Tools must not change the shortcut on normal, nonmodal pages.
  await page.keyboard.press('Control+k');
  await expect(page).toHaveURL(fixture.appOrigin + '/search', { timeout: 20_000 });
  const pageSearch = page.getByRole('main').getByRole('searchbox', { name: 'Search the Desk' });
  await page.keyboard.press('Meta+k');
  await expect(pageSearch).toBeFocused();
});
