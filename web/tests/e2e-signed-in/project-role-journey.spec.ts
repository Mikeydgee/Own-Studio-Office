import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import fixture from '../fixtures/signed-in-data.json' with { type: 'json' };
import navigation from '../fixtures/signed-in-navigation-data.json' with { type: 'json' };

const project = `/projects/${fixture.projectId}`;
const viewer = `/client/projects/${fixture.projectId}`;
const key = { 'x-fixture-key': 'synthetic-loopback-publishable-key' };

async function noExternalBrowserTraffic(context: BrowserContext) {
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === fixture.appOrigin ? route.continue() : route.abort());
}
async function openDesk(page: Page, email: string) {
  await page.goto('/sign-in');
  await page.getByLabel('Studio email').fill(email);
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await expect(page).toHaveURL(/status=sent/);
  await page.getByLabel('Studio email').fill(email);
  await page.getByLabel('Email code', { exact: true }).fill(fixture.emailCode);
  await page.getByRole('button', { name: 'Verify email code' }).click();
  await page.getByLabel('Authenticator code').fill(fixture.mfaCode);
  await page.getByRole('button', { name: 'Open Studio Desk' }).click();
  await expect(page).toHaveURL(fixture.appOrigin + '/');
}

test('one scoped project stays traceable for owner and staff without becoming visible in the client workspace', async ({ page, browser, request }) => {
  const enable = (endpoint: string, state: string) => request.post(
    `${fixture.providerOrigin}/__fixture/${endpoint}?state=${state}`, { headers: key }
  );
  expect((await enable('navigation', 'active')).ok()).toBeTruthy();
  expect((await enable('client-access', 'active')).ok()).toBeTruthy();
  const staff = await browser.newContext({ viewport: { width: 1366, height: 900 }, serviceWorkers: 'block' });
  const client = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  try {
    await Promise.all([page.context(), staff, client].map(noExternalBrowserTraffic));
    await page.setViewportSize({ width: 390, height: 844 });
    await openDesk(page, fixture.ownerEmail);
    await page.getByRole('navigation', { name: 'Primary mobile', exact: true }).getByRole('link', { name: 'Projects', exact: true }).click();
    await page.getByRole('link', { name: 'Blue room', exact: true }).click();
    await expect(page).toHaveURL(fixture.appOrigin + project);
    const details = page.getByRole('main');
    await expect(details.getByRole('region', { name: 'Project status', exact: true })).toContainText('Recorded stage');
    await details.getByRole('navigation', { name: 'Project sections' }).getByRole('link', { name: 'Costs & orders' }).click();
    await expect(page).toHaveURL(fixture.appOrigin + project + '#costs-and-orders');
    const cost = details.getByRole('region', { name: 'Costs & orders', exact: true });
    await expect(cost.getByRole('link', { name: 'Open project procurement' })).toHaveAttribute('href', `/sourcing?project=${fixture.projectId}`);
    await expect(cost.getByRole('link', { name: 'Open project finance' })).toHaveAttribute('href', `/finance?project=${fixture.projectId}`);
    await details.getByRole('navigation', { name: 'Project sections' }).getByRole('link', { name: 'Decision history' }).click();
    await expect(details.locator('#decision-history')).toContainText(navigation.historyEvidence);
    await expect(details.locator('#decision-history')).not.toContainText(navigation.otherHistoryTitle);

    const staffPage = await staff.newPage();
    await openDesk(staffPage, fixture.staffEmail);
    await staffPage.goto(project + '#costs-and-orders');
    const staffCost = staffPage.getByRole('region', { name: 'Costs & orders', exact: true });
    await expect(staffCost.getByRole('link', { name: 'Open my project expenses' })).toHaveAttribute('href', `/finance?project=${fixture.projectId}`);
    await expect(staffCost.getByRole('link', { name: 'Open project finance' })).toHaveCount(0);
    const staffNav = staffPage.getByRole('navigation', { name: 'Primary', exact: true });
    await expect(staffNav.getByRole('link', { name: 'Clients', exact: true })).toHaveAttribute('href', '/enquiries');
    await expect(staffNav.locator('a[href="/customers"]')).toHaveCount(0);

    const clientPage = await client.newPage();
    await clientPage.goto(viewer);
    await clientPage.getByLabel('Email', { exact: true }).fill(fixture.clientEmail);
    await clientPage.getByRole('button', { name: 'Email me a code' }).click();
    await clientPage.getByLabel('Access code').fill(fixture.emailCode);
    await clientPage.getByLabel('Email', { exact: true }).fill(fixture.clientEmail);
    await clientPage.getByRole('button', { name: 'Verify code' }).click();
    await expect(clientPage).toHaveURL(fixture.appOrigin + viewer);
    await expect(clientPage.getByRole('region', { name: 'Milestones' })).toBeVisible();
    await expect(clientPage.getByRole('region', { name: 'Decision receipts' })).toBeVisible();
    await expect(clientPage.getByRole('navigation', { name: /^Primary/ })).toHaveCount(0);
    await expect(clientPage.getByText(navigation.historyEvidence, { exact: true })).toHaveCount(0);
    await expect(clientPage.getByRole('link', { name: 'Open project finance' })).toHaveCount(0);
    expect((await clientPage.goto(`/client/projects/${fixture.otherProjectId}`))?.status()).toBe(404);
  } finally {
    await Promise.all([staff.close(), client.close()]);
    await enable('navigation', 'off');
  }
});
