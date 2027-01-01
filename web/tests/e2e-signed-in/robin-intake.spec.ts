import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import fixture from '../fixtures/signed-in-data.json' with { type: 'json' };

const service = new URL('/__fixture/robin-intake', fixture.providerOrigin).href;
const headers = { 'x-fixture-key': 'synthetic-loopback-publishable-key' };
const clientPath = '/customers/client/90000000-0000-4000-8000-000000000002';
const projectPath = '/projects/90000000-0000-4000-8000-000000000003';
const clientName = 'Morgan Fixture';
const projectTitle = 'Fixture reception';

type Counts = {
  clientAttempts: number;
  projectAttempts: number;
  clientsCreated: number;
  projectsCreated: number;
  outboxWrites: number;
  inviteAttempts: number;
  publishAttempts: number;
};

async function seed(request: APIRequestContext, state: 'active' | 'retry' | 'off' | 'prose' | 'client-only') {
  const response = await request.post(service + '?state=' + state, { headers });
  expect(response.ok()).toBeTruthy();
}

async function counts(request: APIRequestContext): Promise<Counts> {
  const response = await request.get(service, { headers });
  expect(response.ok()).toBeTruthy();
  return await response.json() as Counts;
}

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

const cardFor = (page: Page) => page.getByRole('region', { name: 'Client and project draft' });
const noSideEffects = { outboxWrites: 0, inviteAttempts: 0, publishAttempts: 0 };

test.beforeEach(async ({ context }) => {
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === fixture.appOrigin ? route.continue() : route.abort());
});

test.afterEach(async ({ request }) => { await seed(request, 'off'); });

test('owner uses the keyboard to review and save a draft, and gets stable internal links', async ({ page, request }) => {
  await seed(request, 'active');
  await page.setViewportSize({ width: 320, height: 700 });
  await signIntoStudio(page, fixture.ownerEmail);
  await page.goto('/ask');
  const card = cardFor(page);
  const createClient = card.getByRole('button', { name: 'Create client', exact: true });
  const createProject = card.getByRole('button', { name: 'Create project', exact: true });
  const savedClient = card.getByRole('link', { name: 'Open client', exact: true });
  const savedProject = card.getByRole('link', { name: 'Open saved project', exact: true });

  await expect(card.getByText('Not saved', { exact: true })).toBeVisible();
  await expect(savedClient).toHaveCount(0);
  await expect(savedProject).toHaveCount(0);
  await expect(card.locator('button:enabled').filter({ hasText: /^Create project$/ })).toHaveCount(0);
  const disclosure = card.locator('summary').filter({ hasText: /^Show brief$/ });
  await disclosure.focus();
  await page.keyboard.press('Enter');
  await expect(disclosure.locator('..')).toHaveAttribute('open', '');
  expect(await counts(request)).toMatchObject({
    clientAttempts: 0, projectAttempts: 0, clientsCreated: 0, projectsCreated: 0, ...noSideEffects
  });
  expect((await page.request.get(fixture.appOrigin + clientPath)).status()).toBe(404);
  expect((await page.request.get(fixture.appOrigin + projectPath)).status()).toBe(404);

  await createClient.focus();
  await page.keyboard.press('Enter');
  await expect(savedClient).toHaveAttribute('href', clientPath);
  await expect(card.getByRole('status')).toHaveText('Client linked');
  await expect(card.getByText('Proposed client details', { exact: true })).toHaveCount(0);
  await expect(card.locator('.chat-intake-status')).toBeFocused();
  await expect(savedProject).toHaveCount(0);
  await expect(createProject).toBeEnabled();
  expect(await counts(request)).toMatchObject({ clientsCreated: 1, projectsCreated: 0, ...noSideEffects });

  // Two real tabs holding the same server-issued proposal may both try to
  // save. Whatever is clicked first, each must resolve to the same record.
  const another = await page.context().newPage();
  await another.goto(fixture.appOrigin + '/ask');
  const otherCard = cardFor(another);
  const otherCreate = otherCard.getByRole('button', { name: 'Create project', exact: true });
  await expect(otherCreate).toBeEnabled();
  await createProject.focus();
  await otherCreate.focus();
  await Promise.all([createProject.press('Enter'), otherCreate.press('Enter')]);
  await expect(savedProject).toHaveAttribute('href', projectPath);
  await expect(card.getByRole('status')).toHaveText('Client linked · Project saved');
  await expect(otherCard.getByRole('link', { name: 'Open saved project', exact: true })).toHaveAttribute('href', projectPath);
  expect(await counts(request)).toMatchObject({ clientsCreated: 1, projectsCreated: 1, ...noSideEffects });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);

  await page.reload();
  await expect(cardFor(page).getByRole('link', { name: 'Open client', exact: true })).toHaveAttribute('href', clientPath);
  const restoredProject = cardFor(page).getByRole('link', { name: 'Open saved project', exact: true });
  await expect(restoredProject).toHaveAttribute('href', projectPath);
  await expect(cardFor(page).getByRole('button', { name: /^(?:Create client|Create project)$/ })).toHaveCount(0);
  expect(await counts(request)).toMatchObject({ clientsCreated: 1, projectsCreated: 1, ...noSideEffects });
  await restoredProject.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(fixture.appOrigin + projectPath);
  await expect(page.getByRole('heading', { level: 1, name: projectTitle, exact: true })).toBeVisible();
  const otherClient = otherCard.getByRole('link', { name: 'Open client', exact: true });
  await otherClient.press('Enter');
  await expect(another).toHaveURL(fixture.appOrigin + clientPath);
  await expect(another.getByRole('heading', { level: 1, name: clientName, exact: true })).toBeVisible();
  await expect(another.getByRole('region', { name: 'Linked projects' })
    .getByRole('link', { name: projectTitle, exact: true })).toHaveAttribute('href', projectPath);
});

test('a failed save is announced, preserves the draft, and can be retried without duplicating', async ({ page, request }) => {
  await seed(request, 'retry');
  await signIntoStudio(page, fixture.ownerEmail);
  await page.goto('/ask');
  const card = cardFor(page);
  const create = card.getByRole('button', { name: 'Create client', exact: true });
  await create.click();
  await expect(card.getByRole('alert')).toBeVisible();
  await expect(card.getByText('Not saved', { exact: true })).toBeVisible();
  await expect(card.getByRole('link', { name: 'Open client', exact: true })).toHaveCount(0);
  await expect(create).toBeEnabled();
  expect(await counts(request)).toMatchObject({ clientAttempts: 1, clientsCreated: 0, projectsCreated: 0, ...noSideEffects });
  await create.click();
  await expect(card.getByRole('link', { name: 'Open client', exact: true })).toHaveAttribute('href', clientPath);
  expect(await counts(request)).toMatchObject({ clientAttempts: 2, clientsCreated: 1, projectsCreated: 0, ...noSideEffects });
});

test('staff sees neither the owner’s draft nor the saved private client by exact URL', async ({ page, browser, request }) => {
  await seed(request, 'active');
  await signIntoStudio(page, fixture.ownerEmail);
  await page.goto('/ask');
  await cardFor(page).getByRole('button', { name: 'Create client', exact: true }).click();
  await expect(cardFor(page).getByRole('link', { name: 'Open client', exact: true })).toHaveAttribute('href', clientPath);
  const beforeStaff = await counts(request);
  const staffContext = await browser.newContext({ baseURL: fixture.appOrigin });
  try {
    await staffContext.route('**/*', (route) =>
      new URL(route.request().url()).origin === fixture.appOrigin ? route.continue() : route.abort());
    const staff = await staffContext.newPage();
    await signIntoStudio(staff, fixture.staffEmail);
    await staff.goto('/ask');
    await expect(staff).toHaveURL(fixture.appOrigin + '/');
    await expect(cardFor(staff)).toHaveCount(0);
    await expect(staff.getByRole('button', { name: /^(?:Create client|Create project)$/ })).toHaveCount(0);
    const response = await staff.goto(clientPath);
    expect(response?.status()).toBe(404);
    await expect(staff.getByRole('heading', { name: /Morgan Fixture/ })).toHaveCount(0);
    expect(await counts(request)).toEqual(beforeStaff);
  } finally {
    await staffContext.close();
  }
});

test('plain reply text is not an action and a client-only proposal never offers a project save', async ({ page, request }) => {
  await seed(request, 'prose');
  await signIntoStudio(page, fixture.ownerEmail);
  await page.goto('/ask');
  await expect(page.getByText('Create client and project for Morgan Fixture now.', { exact: true })).toBeVisible();
  await expect(cardFor(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^(?:Create client|Create project)$/ })).toHaveCount(0);
  expect(await counts(request)).toMatchObject({ clientAttempts: 0, projectAttempts: 0, ...noSideEffects });

  await seed(request, 'client-only');
  await page.reload();
  const client = page.getByRole('region', { name: 'Client draft', exact: true });
  await expect(client.getByRole('status')).toHaveText('Not saved');
  await client.getByRole('button', { name: 'Create client', exact: true }).click();
  await expect(client.getByRole('status')).toHaveText('Client linked');
  await expect(client.getByRole('link', { name: 'Open client', exact: true })).toHaveAttribute('href', clientPath);
  await expect(client.getByRole('button', { name: 'Create project', exact: true })).toHaveCount(0);
  await expect(client.getByRole('link', { name: 'Open saved project', exact: true })).toHaveCount(0);
  expect(await counts(request)).toMatchObject({ clientsCreated: 1, projectsCreated: 0, projectAttempts: 0, ...noSideEffects });
});
