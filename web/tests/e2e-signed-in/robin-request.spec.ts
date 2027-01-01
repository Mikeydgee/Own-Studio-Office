import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import fixture from '../fixtures/signed-in-data.json' with { type: 'json' };

const service = new URL('/__fixture/robin-request', fixture.providerOrigin).href;
const headers = { 'x-fixture-key': 'synthetic-loopback-publishable-key' };
const existingTaskId = '93000000-0000-4000-8000-000000000003';
const createdTaskId = '93000000-0000-4000-8000-000000000004';

type Counts = { stateWrites: number; tasksCreated: number; continues: number; answers: number; laterWrites: number };

async function seed(request: APIRequestContext, state: 'active' | 'off') {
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

test.beforeEach(async ({ context }) => {
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === fixture.appOrigin ? route.continue() : route.abort());
});

test.afterEach(async ({ request }) => { await seed(request, 'off'); });

test('a routed task lists each missing field with its box on the right, then Save and submit starts the task', async ({ page, request }) => {
  await seed(request, 'active');
  await signIntoStudio(page, fixture.ownerEmail);
  await page.goto('/ask');
  await expect(page.getByText('Tell me what the March social posts should do.', { exact: true })).toBeVisible();

  const card = page.getByRole('region', { name: 'Plan March social posts', exact: true });
  await expect(card).toBeVisible();
  await expect(card.getByText('For Thai Poe · Marketing & Social')).toBeVisible();
  await expect(card.getByText('Plan social posts for March for the studio.')).toBeVisible();
  const goal = card.getByLabel(/Campaign goal/);
  const start = card.getByLabel(/Start date/);
  await expect(goal).toBeVisible();
  await expect(start).toBeVisible();
  await expect(card.getByText('Required', { exact: true })).toBeVisible();
  await expect(card.getByText('Optional', { exact: true })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Save and submit' })).toBeVisible();

  // Each text box sits in the right column of its row, to the right of the label.
  const label = card.locator('.chat-request-row').first().locator('.chat-request-field-label');
  const labelBox = await label.boundingBox();
  const goalBox = await goal.boundingBox();
  expect(labelBox && goalBox).toBeTruthy();
  expect(goalBox!.x).toBeGreaterThanOrEqual(labelBox!.x + labelBox!.width);
  expect(Math.abs((goalBox!.y + goalBox!.height / 2) - (labelBox!.y + labelBox!.height / 2))).toBeLessThan(40);
  const startLabelBox = await card.locator('.chat-request-row').nth(1).locator('.chat-request-field-label').boundingBox();
  const startBox = await start.boundingBox();
  expect(startLabelBox && startBox).toBeTruthy();
  expect(startBox!.x).toBeGreaterThanOrEqual(startLabelBox!.x + startLabelBox!.width);

  // Phones keep the two columns, with no sideways scroll.
  await page.setViewportSize({ width: 360, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  const narrowLabel = await label.boundingBox();
  const narrowGoal = await goal.boundingBox();
  expect(narrowGoal!.x).toBeGreaterThanOrEqual(narrowLabel!.x + narrowLabel!.width);
  await page.setViewportSize({ width: 1280, height: 800 });

  // A required field left blank names the field and creates nothing.
  await card.getByRole('button', { name: 'Save and submit' }).click();
  await expect(card.getByRole('alert')).toHaveText('Fill in Campaign goal.');
  expect(await counts(request)).toMatchObject({ tasksCreated: 0, stateWrites: 0, continues: 0 });

  // Fill both boxes and send. The task goes to Thai Poe and the card shows the link.
  await goal.fill('Book three kitchen consultations in March.');
  await start.fill('2 March');
  await card.getByRole('button', { name: 'Save and submit' }).click();
  await expect(card.getByRole('status')).toHaveText('Sent to Thai Poe. Open the task to follow the work.');
  await expect(card.getByRole('button', { name: 'Save and submit' })).toHaveCount(0);
  await expect(card.getByRole('link', { name: 'Open task' })).toHaveAttribute('href', `/?task=${createdTaskId}#review`);
  expect(await counts(request)).toMatchObject({ tasksCreated: 1, stateWrites: 1, continues: 0, answers: 0 });

  // The reply, the question card and the sent task card survive a reload.
  await page.reload();
  const sent = page.getByRole('region', { name: 'Plan March social posts', exact: true });
  await expect(sent.getByRole('status')).toHaveText('Sent to Thai Poe. Open the task to follow the work.');
  await expect(sent.getByRole('link', { name: 'Open task' })).toHaveAttribute('href', `/?task=${createdTaskId}#review`);
  await expect(sent.getByLabel(/Campaign goal/)).toHaveCount(0);

  // The task question lists its own single answer box and sends the answer back.
  const question = page.getByRole('region', { name: 'Reply to Sam', exact: true });
  await expect(question).toBeVisible();
  await expect(question.getByText('From Ella Vator · Client & Briefs')).toBeVisible();
  await expect(question.getByText('What colour is the oak sample?')).toBeVisible();
  const answer = question.getByLabel(/Your answer/);
  await expect(answer).toBeVisible();
  await expect(question.getByText('Required', { exact: true })).toBeVisible();
  await question.getByRole('button', { name: 'Save and submit' }).click();
  await expect(question.getByRole('alert')).toHaveText('Fill in Your answer.');
  expect(await counts(request)).toMatchObject({ continues: 0, answers: 0 });

  await answer.fill('Pale oak with a matte finish.');
  await question.getByRole('button', { name: 'Save and submit' }).click();
  await expect(question.getByRole('status')).toHaveText('Answer saved. Ella Vator will continue the task.');
  await expect(question.getByRole('link', { name: 'Open task' })).toHaveAttribute('href', `/?task=${existingTaskId}#review`);
  expect(await counts(request)).toMatchObject({ continues: 1, answers: 0, stateWrites: 2 });

  await page.reload();
  const answered = page.getByRole('region', { name: 'Reply to Sam', exact: true });
  await expect(answered.getByRole('status')).toHaveText('Answer saved. Ella Vator will continue the task.');
  await expect(answered.getByLabel(/Your answer/)).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Plan March social posts', exact: true })).toBeVisible();
});

test('a request card goes later, stays put after reload and comes back with Show again', async ({ page, request }) => {
  await seed(request, 'active');
  await signIntoStudio(page, fixture.ownerEmail);
  await page.goto('/ask');
  const card = page.getByRole('region', { name: 'Plan March social posts', exact: true });
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'I’ll do this later' }).click();
  await expect(page.getByRole('region', { name: 'Saved for later: Plan March social posts', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Plan March social posts', exact: true })).toHaveCount(0);

  await page.reload();
  const tucked = page.getByRole('region', { name: 'Saved for later: Plan March social posts', exact: true });
  await expect(tucked).toBeVisible();
  await expect(page.getByText('Saved for later: Plan March social posts')).toBeVisible();
  await tucked.getByRole('button', { name: 'Show again' }).click();
  const reopened = page.getByRole('region', { name: 'Plan March social posts', exact: true });
  await expect(reopened.getByLabel(/Campaign goal/)).toBeVisible();
  await expect(reopened.getByRole('button', { name: 'Save and submit' })).toBeVisible();
  // The other card was never put aside.
  await expect(page.getByRole('region', { name: 'Reply to Sam', exact: true })).toBeVisible();
  expect(await counts(request)).toMatchObject({ laterWrites: 2, stateWrites: 2, tasksCreated: 0 });
});
