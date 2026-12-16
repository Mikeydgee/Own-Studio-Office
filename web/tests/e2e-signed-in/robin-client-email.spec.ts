import { expect, test, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test';
import desk from '../fixtures/signed-in-data.json' with { type: 'json' };
import email from '../fixtures/signed-in-robin-email-data.json' with { type: 'json' };

const endpoint = new URL('/__fixture/robin-email-change', desk.providerOrigin).href;
const headers = { 'x-fixture-key': 'synthetic-loopback-publishable-key' };
const clientDetail = '/customers/client/' + email.clientId;
const projectPath = '/client/projects/' + email.projectId;
const secondPath = '/client/projects/' + email.secondProjectId;
const otherPath = '/client/projects/' + email.otherProjectId;

async function seed(request: APIRequestContext, state: 'active' | 'off' | 'retry') {
  expect((await request.post(endpoint + '?state=' + state, { headers })).ok()).toBeTruthy();
}
async function state(request: APIRequestContext) {
  const response = await request.get(endpoint, { headers });
  expect(response.ok()).toBeTruthy();
  return response.json();
}
const noOutbound = { outboxWrites: 0, accountWrites: 0, invitationAttempts: 0, otpRequests: 0, projectPublicationAttempts: 0 };
const cardIn = (page: Page) => page.getByRole('region', { name: 'Client email change', exact: true });

async function loopbackOnly(context: BrowserContext) {
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === desk.appOrigin ? route.continue() : route.abort());
}

async function signIntoStudio(page: Page, address: string) {
  await page.goto('/sign-in');
  await page.getByLabel('Studio email').fill(address);
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await expect(page).toHaveURL(/status=sent/);
  await page.getByLabel('Studio email').fill(address);
  await page.getByLabel('Email code', { exact: true }).fill(desk.emailCode);
  await page.getByRole('button', { name: 'Verify email code' }).click();
  await expect(page.getByRole('heading', { name: 'Authenticator' })).toBeVisible();
  await page.getByLabel('Authenticator code').fill(desk.mfaCode);
  await page.getByRole('button', { name: 'Open Studio Desk' }).click();
  await expect(page).toHaveURL(desk.appOrigin + '/');
}

async function signIntoViewer(page: Page, address: string) {
  await page.goto('/client/sign-in');
  await page.getByRole('textbox', { name: 'Email', exact: true }).fill(address);
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await expect(page).toHaveURL(/status=sent/);
  await page.getByRole('textbox', { name: 'Email', exact: true }).fill(address);
  await page.getByRole('textbox', { name: 'Access code', exact: true }).fill(desk.emailCode);
  await page.getByRole('button', { name: 'Verify code', exact: true }).click();
  await expect(page).toHaveURL(desk.appOrigin + '/client/projects');
}

async function unavailable(page: Page, path: string) {
  const response = await page.goto(path);
  expect(response?.status()).toBe(404);
  expect(response?.headers()['cache-control']).toContain('no-store');
  await expect(page.getByRole('heading', { name: 'This project is unavailable.' })).toBeVisible();
}

test.beforeEach(async ({ context }) => { await loopbackOnly(context); });
test.afterEach(async ({ request }) => { await seed(request, 'off'); });

test('owner reviews and confirms the exact address and named Viewer transfer without sending', async ({ page, browser, request }) => {
  await seed(request, 'active');
  await page.setViewportSize({ width: 320, height: 700 });
  await signIntoStudio(page, desk.ownerEmail);
  const former = await browser.newContext({ baseURL: desk.appOrigin });
  const updated = await browser.newContext({ baseURL: desk.appOrigin });
  try {
    await loopbackOnly(former);
    await loopbackOnly(updated);
    const oldPage = await former.newPage();
    await signIntoViewer(oldPage, email.oldEmail);
    await expect(oldPage.getByRole('link', { name: email.projectTitle, exact: true })).toHaveAttribute('href', projectPath);
    await expect(oldPage.getByRole('link', { name: email.secondProjectTitle, exact: true })).toHaveAttribute('href', secondPath);
    await expect(oldPage.getByRole('link', { name: email.otherProjectTitle, exact: true })).toHaveAttribute('href', otherPath);
    await oldPage.goto(projectPath);
    await expect(oldPage.getByRole('heading', { level: 1, name: email.projectTitle, exact: true })).toBeVisible();

    const card = cardIn(page);
    await expect(card.getByRole('status')).toHaveText('Not applied');
    await expect(card).toContainText('Current email');
    await expect(card).toContainText(email.oldEmail);
    await expect(card).toContainText('New email');
    await expect(card).toContainText(email.newEmail);
    await expect(card.getByRole('link', { name: email.projectTitle, exact: true })).toHaveAttribute('href', '/projects/' + email.projectId);
    await expect(card.getByRole('link', { name: email.secondProjectTitle, exact: true })).toHaveAttribute('href', '/projects/' + email.secondProjectId);
    await expect(card).not.toContainText(email.otherProjectTitle);
    await expect(card).toContainText(/Existing shared links \(1 project\) stay unchanged\./);
    const confirm = card.getByRole('button', { name: 'Confirm email change', exact: true });
    await expect(confirm).toBeDisabled();
    const before = await state(request);
    expect(before).toMatchObject({ address: email.oldEmail, applyAttempts: 0, commits: 0,
      ...noOutbound, otpRequests: 1 });
    await card.getByRole('checkbox', { name: /^I checked both addresses/i }).focus();
    await page.keyboard.press('Space');
    await expect(confirm).toBeEnabled();
    await confirm.focus();
    await page.keyboard.press('Enter');
    await expect(card.getByRole('status')).toHaveText('Client email changed');
    await expect(card).toContainText('Previous email');
    await expect(card).toContainText('No invitation or email was sent.');
    await expect(card.getByRole('button', { name: 'Confirm email change', exact: true })).toHaveCount(0);
    await expect(card.getByRole('link', { name: 'Open client', exact: true })).toHaveAttribute('href', clientDetail);
    expect(await state(request)).toMatchObject({ address: email.newEmail, applyAttempts: 1, commits: 1,
      ...noOutbound, otpRequests: before.otpRequests });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);

    await page.reload();
    await expect(cardIn(page).getByRole('status')).toHaveText('Client email changed');
    await cardIn(page).getByRole('link', { name: 'Open client', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: email.clientName + '.', exact: true })).toBeVisible();
    const record = page.getByRole('region', { name: 'Contact details', exact: true });
    await expect(record).toContainText(email.newEmail);
    await expect(record).not.toContainText(email.oldEmail);

    // Re-use the already signed-in old session: it loses the two exact
    // projects immediately, but is not logged out of its unrelated grant.
    await unavailable(oldPage, projectPath);
    await unavailable(oldPage, secondPath);
    await oldPage.goto(otherPath);
    await expect(oldPage.getByRole('heading', { level: 1, name: email.otherProjectTitle, exact: true })).toBeVisible();
    const newPage = await updated.newPage();
    await signIntoViewer(newPage, email.newEmail);
    await expect(newPage.getByRole('link', { name: email.projectTitle, exact: true })).toHaveAttribute('href', projectPath);
    await expect(newPage.getByRole('link', { name: email.secondProjectTitle, exact: true })).toHaveAttribute('href', secondPath);
    await expect(newPage.getByRole('link', { name: email.otherProjectTitle, exact: true })).toHaveCount(0);
    await newPage.getByRole('link', { name: email.projectTitle, exact: true }).click();
    await expect(newPage.getByRole('heading', { level: 1, name: email.projectTitle, exact: true })).toBeVisible();
    await unavailable(newPage, otherPath);
    expect(await state(request)).toMatchObject({ applyAttempts: 1, commits: 1, ...noOutbound, otpRequests: 2 });
  } finally {
    await former.close();
    await updated.close();
  }
});

test('staff sees no private addresses and a failed owner confirmation never changes Viewer access', async ({ page, browser, request }) => {
  await seed(request, 'retry');
  await signIntoStudio(page, desk.ownerEmail);
  const staffContext = await browser.newContext({ baseURL: desk.appOrigin });
  try {
    await loopbackOnly(staffContext);
    const staff = await staffContext.newPage();
    await signIntoStudio(staff, desk.staffEmail);
    await expect(cardIn(staff)).toHaveCount(0);
    await expect(staff.getByText(email.oldEmail, { exact: false })).toHaveCount(0);
    await expect(staff.getByText(email.newEmail, { exact: false })).toHaveCount(0);
    const card = cardIn(page);
    await card.getByRole('checkbox', { name: /^I checked both addresses/i }).check();
    await card.getByRole('button', { name: 'Confirm email change', exact: true }).click();
    await expect(card.getByRole('alert')).toBeVisible();
    await expect(card.getByRole('status')).toHaveText('Not applied');
    expect(await state(request)).toMatchObject({ address: email.oldEmail, applyAttempts: 1, commits: 0,
      viewerAddress: email.oldEmail, ...noOutbound });
  } finally {
    await staffContext.close();
  }
});
