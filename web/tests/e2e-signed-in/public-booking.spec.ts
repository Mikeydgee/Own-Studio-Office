import { expect, test } from '@playwright/test';
import fixture from '../fixtures/signed-in-data.json' with { type: 'json' };

test('a public request holds the time without presenting a confirmed invite', async ({ page, context }) => {
  await context.route('**/*', (route) => new URL(route.request().url()).origin === fixture.appOrigin
    ? route.continue() : route.abort());
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/book');
  await page.getByLabel('Your name', { exact: true }).fill('Morgan Fixture');
  await page.getByLabel('Email', { exact: true }).fill('booking@example.test');
  const times = page.getByRole('combobox', { name: 'Time', exact: true });
  const selected = await times.locator('option:not([disabled])').first().getAttribute('value');
  expect(selected).toBeTruthy();
  await times.selectOption(selected!);
  await page.getByRole('checkbox', { name: /agree to be contacted/ }).check();
  await page.getByRole('button', { name: 'Request booking' }).click();
  await expect(page.getByRole('status')).toContainText('Your consultation request is in');
  await expect(page.getByRole('button', { name: 'Download invite' })).toHaveCount(0);
  await expect(page.getByRole('status')).toContainText('Your appointment is not confirmed yet');
  await expect(page.getByText(/Requested time:/)).toBeVisible();

  // A fresh visitor cannot select that held slot. Hiding the invite is not
  // permitted to remove the Desk reservation.
  await page.goto('/book');
  await expect(page.getByRole('combobox', { name: 'Time', exact: true })
    .locator(`option[value="${selected}"]`)).toHaveCount(0);
});
