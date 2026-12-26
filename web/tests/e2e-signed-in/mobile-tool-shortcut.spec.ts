import { expect, test } from '@playwright/test';
import fixture from '../fixtures/signed-in-data.json' with { type: 'json' };

test.beforeEach(async ({ context }) => {
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === fixture.appOrigin ? route.continue() : route.abort());
});

test('keyboard shortcut opens one Search or ask Robin palette above the phone More sheet and above a page', async ({ page }) => {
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

  const more = page.getByRole('button', { name: 'More', exact: true });
  await more.click();
  const sheet = page.getByRole('dialog', { name: 'More pages', exact: true });
  await expect(sheet.getByRole('button', { name: 'Close menu' })).toBeFocused();

  // Control-K replaces the open More sheet with the shared palette and keeps
  // the owner on Today with the search field ready.
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Search or ask Robin', exact: true });
  const search = palette.getByRole('searchbox', { name: 'Search or ask Robin' });
  await expect(palette).toBeVisible();
  await expect(sheet).toHaveCount(0);
  await expect(search).toBeFocused();
  await expect(page).toHaveURL(fixture.appOrigin + '/');
  await page.keyboard.type('old search');
  await page.keyboard.press('Escape');
  await expect(palette).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Search or ask Robin' })).toBeFocused();

  // Meta-K opens the same palette fresh from the page. A question puts Ask
  // Robin first, and Enter opens the Ask page with the question in the draft.
  await page.keyboard.press('Meta+k');
  await expect(palette).toBeVisible();
  const freshSearch = palette.getByRole('searchbox', { name: 'Search or ask Robin' });
  await expect(freshSearch).toBeFocused();
  await expect(freshSearch).toHaveValue('');
  await freshSearch.fill('What needs me today?');
  await expect(palette.getByRole('option', { name: /^Ask Robin about/ })).toHaveAttribute('aria-selected', 'true');
  await freshSearch.press('Enter');
  await expect(page).toHaveURL(/\/ask\?q=/);
  await expect(page.getByRole('heading', { level: 1, name: 'Ask Robin', exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Message Robin Banks' })).toHaveValue('What needs me today?');

  // The shortcut belongs to the shell: on the Search page it opens the
  // palette instead of moving focus to the search field behind the dialog.
  await page.goto('/search');
  const pageSearch = page.getByRole('main').getByRole('searchbox', { name: 'Search the Desk' });
  await expect(pageSearch).toBeVisible();
  await page.keyboard.press('Meta+k');
  await expect(palette).toBeVisible();
  await expect(palette.getByRole('searchbox', { name: 'Search or ask Robin' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(palette).toHaveCount(0);
  await expect(page).toHaveURL(fixture.appOrigin + '/search');
});
