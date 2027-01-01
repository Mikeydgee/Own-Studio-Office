import { expect, test, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test';
import desk from '../fixtures/signed-in-data.json' with { type: 'json' };
import email from '../fixtures/signed-in-robin-email-data.json' with { type: 'json' };

const endpoint = new URL('/__fixture/robin-email-change', desk.providerOrigin).href;
const headers = { 'x-fixture-key': 'synthetic-loopback-publishable-key' };
const clientDetail = '/customers/client/' + email.clientId;
const projectPath = '/client/projects/' + email.projectId;
const secondPath = '/client/projects/' + email.secondProjectId;
const otherPath = '/client/projects/' + email.otherProjectId;

async function seed(request: APIRequestContext, state: 'active' | 'off' | 'retry' | 'compose' | 'blank' | 'release-preview') {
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
  await expect(page.getByRole('heading', { name: 'This project is unavailable', exact: true })).toBeVisible();
}

test.beforeEach(async ({ context }) => { await loopbackOnly(context); });
test.afterEach(async ({ request }) => { await seed(request, 'off'); });

test('typed requests get help or a safe General preview, never an automatic change', async ({ page, request }) => {
  await seed(request, 'compose');
  await signIntoStudio(page, desk.ownerEmail);
  await page.goto('/ask');
  const send = async (text: string) => {
    await page.getByRole('textbox', { name: 'Message Robin Banks' }).fill(text);
    await page.getByRole('button', { name: 'Send message', exact: true }).click();
  };
  const log = page.getByRole('log', { name: 'Messages with Robin Banks' });
  await send('Can you change a client’s email address in chat?');
  await expect(log).toContainText(/I can prepare a client email change for review/i, { timeout: 15_000 });
  const project = page.getByRole('combobox', { name: 'Project', exact: true });
  await project.selectOption(email.projectId);
  const command = `Robin can you update ${email.clientName} email address to ${email.newEmail} please?`;
  await send(command);
  await expect(log).toContainText(/Choose General workspace/i, { timeout: 15_000 });
  await expect(cardIn(page)).toHaveCount(0);
  expect(await state(request)).toMatchObject({ stageAttempts: 0, commits: 0, ...noOutbound });
  await project.selectOption('');
  await send(command);
  const card = cardIn(page);
  await expect(card.getByRole('status')).toHaveText('Not applied', { timeout: 15_000 });
  await expect(card).toContainText(email.oldEmail);
  await expect(card).toContainText(email.newEmail);
  await expect(card.getByRole('button', { name: 'Confirm email change' })).toBeDisabled();
  expect(await state(request)).toMatchObject({ address: email.oldEmail, viewerAddress: email.oldEmail,
    stageAttempts: 1, applyAttempts: 0, profileWrites: 0, commits: 0, ...noOutbound });
});

test('owner adds a saved client and finds their record without listing email or notes', async ({ page, request }) => {
  await seed(request, 'compose');
  await signIntoStudio(page, desk.ownerEmail);
  await page.goto('/customers');
  await page.getByRole('link', { name: 'Add client', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Add client', { timeout: 15_000 });
  const name = 'Rory Sample';
  const address = 'rory@example.test';
  await page.getByLabel('Client name', { exact: true }).fill(name);
  const notes = page.getByRole('textbox', { name: 'Private notes', exact: true });
  await notes.fill('Private sample note');
  await page.getByRole('combobox', { name: 'Preferred contact' }).selectOption('email');
  await page.getByRole('button', { name: 'Save client', exact: true }).click();
  await expect(page.getByText(/Add an email address or choose another contact preference/)).toBeVisible();
  await expect(notes).toHaveValue('Private sample note');
  await expect(page.getByLabel('Client name', { exact: true })).toHaveValue(name);
  await page.getByLabel('Email address (optional)').fill(address);
  await page.getByRole('button', { name: 'Save client', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(name, { timeout: 15_000 });
  const created = page.url();
  await expect(page.getByRole('region', { name: 'Contact details' })).toContainText(address);
  await page.goto('/customers');
  const saved = page.getByRole('region', { name: 'Saved clients', exact: true });
  await expect(saved).not.toContainText(address);
  await expect(saved).not.toContainText('Private sample note');
  await expect(saved.getByRole('link', { name: email.clientName })).toBeVisible();
  await saved.getByRole('searchbox').fill(address);
  await saved.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(saved.getByRole('link', { name: email.clientName })).toHaveCount(0);
  await saved.getByRole('link', { name }).click();
  await expect(page).toHaveURL(created);
  expect(await state(request)).toMatchObject({ address: email.oldEmail, viewerAddress: email.oldEmail,
    profileWrites: 1, stageAttempts: 0, applyAttempts: 0, commits: 0, ...noOutbound });
});

test('owner edits one client, cancels safely, then saves private contact details without changing access', async ({ page, request }) => {
  await seed(request, 'compose');
  await page.setViewportSize({ width: 320, height: 740 });
  await signIntoStudio(page, desk.ownerEmail);
  await page.goto('/customers');
  await page.getByRole('link', { name: email.clientName, exact: true }).click();
  await expect(page).toHaveURL(desk.appOrigin + clientDetail, { timeout: 15_000 });
  const edit = page.getByRole('button', { name: 'Edit details', exact: true });
  const name = page.getByLabel('Client name', { exact: true });
  await edit.click();
  await name.fill('Cancelled name');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await edit.click();
  await expect(name).toHaveValue(email.clientName);
  await name.fill('Leslie Updated');
  await page.getByLabel('Company', { exact: true }).fill('Fixture Interiors');
  await page.getByLabel('Phone', { exact: true }).fill('07700 900123');
  await page.getByRole('combobox', { name: 'Preferred contact', exact: true }).selectOption('phone');
  const notes = page.getByRole('textbox', { name: 'Private notes', exact: true });
  await notes.fill('Synthetic client note');
  await expect(page.getByRole('textbox', { name: 'Email', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Leslie Updated');
  await page.reload();
  await edit.click();
  await expect(name).toHaveValue('Leslie Updated');
  await expect(page.getByLabel('Company', { exact: true })).toHaveValue('Fixture Interiors');
  await expect(page.getByLabel('Phone', { exact: true })).toHaveValue('07700 900123');
  await expect(page.getByRole('combobox', { name: 'Preferred contact', exact: true })).toHaveValue('phone');
  await expect(notes).toHaveValue('Synthetic client note');
  expect(await state(request)).toMatchObject({ address: email.oldEmail, viewerAddress: email.oldEmail,
    profileWrites: 1, stageAttempts: 0, applyAttempts: 0, commits: 0, ...noOutbound });
});

for (const blank of [false, true]) {
  test(`client profile requests a separate exact ${blank ? 'first address' : 'address change'} review in Robin`, async ({ page, request }) => {
    await seed(request, blank ? 'blank' : 'compose');
    await signIntoStudio(page, desk.ownerEmail);
    await page.goto(clientDetail);
    await page.getByRole('button', { name: blank ? 'Add email' : 'Change email', exact: true }).click();
    await page.getByLabel('New email', { exact: true }).fill(email.newEmail);
    const original = blank ? null : email.oldEmail;
    expect(await state(request)).toMatchObject({ address: original, stageAttempts: 0, commits: 0, ...noOutbound });
    await page.getByRole('button', { name: 'Review in Robin chat', exact: true }).click();
    if (blank) {
      const pin = page.getByRole('log', { name: 'Linked chat message' });
      await expect(pin.getByLabel('Robin Banks is thinking')).toBeVisible({ timeout: 15_000 });
      await seed(request, 'release-preview');
    }
    const review = cardIn(page);
    await expect(review.getByRole('status')).toHaveText('Not applied', { timeout: 15_000 });
    await expect(review).toContainText(original ?? 'No email saved');
    await expect(review).toContainText(email.newEmail);
    if (blank) await expect(review).not.toContainText(email.projectTitle);
    else await expect(review).toContainText(email.projectTitle);
    expect(await state(request)).toMatchObject({ address: original, viewerAddress: original,
      profileWrites: 0, stageAttempts: 1, applyAttempts: 0, commits: 0, ...noOutbound });
    await review.getByRole('checkbox').check();
    await review.getByRole('button', { name: 'Confirm email change', exact: true }).click();
    await expect(review.getByRole('status')).toHaveText('Client email changed');
    expect(await state(request)).toMatchObject({ address: email.newEmail, viewerAddress: blank ? null : email.newEmail,
      profileWrites: 0, stageAttempts: 1, applyAttempts: 1, commits: 1, ...noOutbound });
    await review.getByRole('link', { name: 'Open client', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Contact details' })).toContainText(email.newEmail, { timeout: 15_000 });
  });
}

test('owner reviews and confirms the exact address and named Viewer transfer without sending', async ({ page, browser, request }) => {
  await seed(request, 'active');
  await page.setViewportSize({ width: 320, height: 700 });
  await signIntoStudio(page, desk.ownerEmail);
  await page.goto('/ask');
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
    await expect(page.getByRole('heading', { level: 1, name: email.clientName, exact: true })).toBeVisible({ timeout: 15_000 });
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
  await page.goto('/ask');
  const staffContext = await browser.newContext({ baseURL: desk.appOrigin });
  try {
    await loopbackOnly(staffContext);
    const staff = await staffContext.newPage();
    await signIntoStudio(staff, desk.staffEmail);
    await staff.goto('/ask');
    await expect(staff).toHaveURL(desk.appOrigin + '/');
    await expect(cardIn(staff)).toHaveCount(0);
    await expect(staff.getByText(email.oldEmail, { exact: false })).toHaveCount(0);
    await expect(staff.getByText(email.newEmail, { exact: false })).toHaveCount(0);
    await staff.goto(clientDetail);
    await expect(staff.getByRole('button', { name: /Edit details|Change email/ })).toHaveCount(0);
    await expect(staff.getByText(email.oldEmail, { exact: false })).toHaveCount(0);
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
