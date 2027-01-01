import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import fixture from '../fixtures/signed-in-data.json' with { type: 'json' };

const service = new URL('/__fixture/robin-action', fixture.providerOrigin).href;
const headers = { 'x-fixture-key': 'synthetic-loopback-publishable-key' };
const taskId = '93000000-0000-4000-8000-000000000001';
const docId = '93000000-0000-4000-8000-000000000002';
const draftText = 'Hi Sam,\n\nThank you for sending the room sizes. The oak sample is ready for Friday.';
const documentText = 'Refunds are paid to the original card within 10 working days of approval.';
const editedDraft = 'Hi Sam,\n\nThank you for the room sizes. The oak sample is ready for Friday at 10am.';
const editedDocument = 'Refunds are paid to the original card within 5 working days of approval.';
const red = 'rgb(163, 58, 42)';

type Counts = {
  stateWrites: number; taskEdits: number; docEdits: number; closes: number;
  docApprovals: number; ownerMessages: number; memoryWrites: number;
};

async function seed(request: APIRequestContext, state: 'draft' | 'document' | 'choices' | 'off') {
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

test('a draft card shows the written draft, edits it live with Done, goes later and closes the task', async ({ page, request }) => {
  await seed(request, 'draft');
  await signIntoStudio(page, fixture.ownerEmail);
  await page.goto('/ask');
  await expect(page.getByText('I wrote the reply to Sam. Check the draft and tell me if it is ready.', { exact: true })).toBeVisible();
  const card = page.getByRole('region', { name: 'Reply to Sam' });
  await expect(card).toBeVisible();
  await expect(card.getByText('Draft from Ella Vator')).toBeVisible();
  await expect(card.getByLabel('Draft text')).toHaveText(draftText);
  await expect(card.getByRole('link', { name: 'Take me there' })).toHaveAttribute('href', `/?task=${taskId}#review`);
  const laterButton = card.getByRole('button', { name: 'I’ll do this later' });
  await expect(laterButton).toHaveCSS('background-color', red);
  await page.setViewportSize({ width: 390, height: 780 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 1280, height: 800 });

  // Put the card aside, reload to show it stays put, then bring it back.
  await card.getByRole('button', { name: 'I’ll do this later' }).click();
  await expect(page.getByRole('region', { name: 'Saved for later: Reply to Sam' })).toBeVisible();
  await page.reload();
  const tucked = page.getByRole('region', { name: 'Saved for later: Reply to Sam' });
  await expect(tucked).toBeVisible();
  await tucked.getByRole('button', { name: 'Show again' }).click();
  await expect(card.getByLabel('Draft text')).toHaveText(draftText);

  // Edit the draft in the window and save with Done.
  await card.getByRole('button', { name: 'Edit draft' }).click();
  const editor = card.getByLabel('Edit the draft text');
  await expect(editor).toHaveValue(draftText);
  await editor.fill(editedDraft);
  await card.getByRole('button', { name: 'Done' }).click();
  await expect(card.getByRole('status')).toHaveText('Draft saved. Check the words, then approve.');
  await expect(card.getByLabel('Draft text')).toHaveText(editedDraft);
  expect(await counts(request)).toMatchObject({ taskEdits: 1, closes: 0 });

  // A reload shows the saved words from the task, still open for the decision.
  await page.reload();
  const again = page.getByRole('region', { name: 'Reply to Sam' });
  await expect(again.getByLabel('Draft text')).toHaveText(editedDraft);
  await again.getByRole('button', { name: 'Mark complete' }).click();
  await expect(again.getByRole('status')).toHaveText('Marked complete.');
  await expect(again.getByRole('button', { name: 'Edit draft' })).toHaveCount(0);
  await expect(again.getByRole('button', { name: 'Approve and send' })).toHaveCount(0);
  await expect(again.getByRole('button', { name: 'I’ll do this later' })).toHaveCount(0);
  await expect(again.getByRole('link', { name: 'Take me there' })).toHaveAttribute('href', `/?task=${taskId}#review`);
  expect(await counts(request)).toMatchObject({ taskEdits: 1, closes: 1, stateWrites: 3 });
});

test('a document card shows the pending revision, edits it live and approves it', async ({ page, request }) => {
  await seed(request, 'document');
  await signIntoStudio(page, fixture.ownerEmail);
  await page.goto('/ask');
  const card = page.getByRole('region', { name: 'Refund policy' });
  await expect(card).toBeVisible();
  await expect(card.getByText('Company policy · Revision 1')).toBeVisible();
  await expect(card.getByLabel('Document text')).toHaveText(documentText);
  await expect(card.getByText('Change note: Clearer steps')).toBeVisible();
  await expect(card.getByRole('link', { name: 'Take me there' })).toHaveAttribute('href', '/knowledge');
  await card.getByRole('button', { name: 'Edit draft' }).click();
  await card.getByLabel('Edit the document text').fill(editedDocument);
  await card.getByRole('button', { name: 'Done' }).click();
  await expect(card.getByRole('status')).toHaveText('Document saved. Check the words, then approve.');
  await expect(card.getByLabel('Document text')).toHaveText(editedDocument);
  await page.reload();
  const again = page.getByRole('region', { name: 'Refund policy' });
  await expect(again.getByLabel('Document text')).toHaveText(editedDocument);
  await again.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(again.getByRole('status')).toHaveText('Document approved for general use.');
  await expect(again.getByRole('button', { name: 'Edit draft' })).toHaveCount(0);
  await expect(again.getByRole('link', { name: 'Take me there' })).toHaveAttribute('href', `/knowledge#knowledge-${docId}`);
  expect(await counts(request)).toMatchObject({ docEdits: 1, docApprovals: 1, memoryWrites: 1, stateWrites: 1 });
});

test('agent options are buttons with do something else, a red cancel and show again', async ({ page, request }) => {
  await seed(request, 'choices');
  await signIntoStudio(page, fixture.ownerEmail);
  await page.goto('/ask');
  const card = page.getByRole('region', { name: 'Choose an option' });
  await expect(card).toBeVisible();
  await expect(card.getByRole('button', { name: 'Yes', exact: true })).toBeVisible();
  await expect(card.getByRole('button', { name: 'No', exact: true })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Edit draft' })).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Approve and send' })).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Cancel', exact: true })).toHaveCSS('background-color', red);

  // Do something else opens a text box and sends the typed words as an owner message.
  await card.getByRole('button', { name: 'Do something else' }).click();
  const box = card.getByLabel('Tell Robin Banks what to do instead');
  await expect(box).toBeVisible();
  await expect(card.getByRole('button', { name: 'Send' })).toBeDisabled();
  await box.fill('Ask me again tomorrow morning');
  await expect(card.getByRole('button', { name: 'Send' })).toBeEnabled();
  await card.getByRole('button', { name: 'Send' }).click();
  await expect(card.getByRole('status')).toContainText('Sent: Ask me again tomorrow morning. Robin Banks will reply.');
  await expect(page.locator('.chat-message[data-author="owner"] .chat-text')
    .filter({ hasText: /^Ask me again tomorrow morning$/ })).toBeVisible();
  expect((await counts(request)).ownerMessages).toBe(1);

  // A reload clears the sent state; cancel puts the card aside and show again restores it.
  await page.reload();
  const fresh = page.getByRole('region', { name: 'Choose an option' });
  await fresh.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Options saved for later' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('region', { name: 'Options saved for later' })).toBeVisible();
  await page.getByRole('button', { name: 'Show again' }).click();
  const reopened = page.getByRole('region', { name: 'Choose an option' });
  await reopened.getByRole('button', { name: 'No', exact: true }).click();
  await expect(reopened.getByRole('status')).toContainText('Sent: No. Robin Banks will reply.');
  await expect(page.locator('.chat-message[data-author="owner"] .chat-text')
    .filter({ hasText: /^No$/ })).toBeVisible();
  expect(await counts(request)).toMatchObject({ ownerMessages: 2, stateWrites: 2 });

  await page.setViewportSize({ width: 360, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});
