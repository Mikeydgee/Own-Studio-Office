import { expect, test, type Page } from '@playwright/test';
import fixture from '../fixtures/signed-in-data.json' with { type: 'json' };

const exactRecord = `/records/document/${fixture.documentId}?revision=1`;
const ownerQuestion = `/records/question/${fixture.questionId}`;
const clientProject = `/client/projects/${fixture.projectId}`;

test.beforeEach(async ({ context }) => {
  await context.route('**/*', (route) => {
    const { origin } = new URL(route.request().url());
    return origin === fixture.appOrigin ? route.continue() : route.abort();
  });
});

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

for (const [role, email] of [['owner', fixture.ownerEmail], ['staff', fixture.staffEmail]] as const) {
  test(`${role} opens historic Search revision without changing role or losing the search`, async ({ page }) => {
    await page.setViewportSize({ width: role === 'owner' ? 390 : 1366, height: 844 });
    await signIntoStudio(page, email);
    await page.goto(`/search?kind=document&q=${encodeURIComponent(fixture.archivedPhrase)}`);
    const hit = page.getByRole('link', { name: /Foundry materials specification/ });
    await expect(hit).toHaveAttribute('href', exactRecord);
    await expect(hit).toBeVisible();
    await hit.focus();
    await page.keyboard.press('Enter');
    // The loopback Next dev server compiles this dynamic route on its first navigation.
    await expect(page).toHaveURL(fixture.appOrigin + exactRecord, { timeout: 20_000 });
    await expect(page.getByRole('heading', { name: 'Foundry materials specification' })).toBeVisible();
    await expect(page.getByText(/Revision 1.*superseded/)).toBeVisible();
    await expect(page.getByText(`${fixture.archivedPhrase}. Original specification.`)).toBeVisible();
    await expect(page.getByText('Current replacement specification.')).toHaveCount(0);
    await page.goBack();
    await expect(page.getByRole('main').getByRole('searchbox')).toHaveValue(fixture.archivedPhrase);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);

    await page.goto('/search?kind=question&q=Limestone');
    const questionLink = page.getByRole('link', { name: new RegExp(fixture.question) });
    if (role === 'owner') {
      await expect(questionLink).toHaveAttribute('href', ownerQuestion);
      await questionLink.click();
      await expect(page.getByRole('heading', { name: fixture.question })).toBeVisible();
    } else {
      await expect(page.getByRole('combobox', { name: 'Search in' }).locator('option[value="question"]')).toHaveCount(0);
      await expect(questionLink).toHaveCount(0);
      await page.goto(ownerQuestion);
      await expect(page.getByRole('heading', { name: 'This page is not here.' })).toBeVisible();
      await expect(page.getByText('Internal owner note')).toHaveCount(0);
    }
  });
}

for (const [role, email] of [['owner', fixture.ownerEmail], ['staff', fixture.staffEmail]] as const) {
  test(`${role} email review stays within its role at phone width`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIntoStudio(page, email);
    const review = (id: string) => page.goto(`/?task=${id}#review`);
    const mailControl = /Use this reply|Prepare an email|Send from a template|Approve and queue send|Retry send/i;
    await review(fixture.draftTaskId);
    const task = page.getByRole('region', { name: 'Review the Foundry sample email' });
    await expect(task.getByRole('region', { name: 'Suggested email response' })
      .getByText('Please check the samples before Friday.', { exact: true })).toBeVisible();
    if (role === 'owner') {
      const use = task.getByRole('link', { name: 'Use this reply' });
      await use.focus();
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/#prepare-email$/);
      const prepare = task.locator('#prepare-email');
      await expect(prepare.getByRole('textbox', { name: 'Message', exact: true })).toHaveValue('Please check the samples before Friday.');
      await expect(prepare.getByRole('button', { name: 'Approve and queue send' })).toBeVisible();
      await expect(task.getByText('Send from a template', { exact: true })).toBeVisible();
    } else {
      await expect(task.getByText('Read-only email draft. Only the studio owner can prepare, approve or send a client email.')).toBeVisible();
      await expect(task.locator('summary, button, a').filter({ hasText: mailControl })).toHaveCount(0);
      await expect(task.getByRole('button', { name: 'Copy draft' })).toBeVisible();
      await expect(task.getByText('Edit, reassign or reschedule', { exact: true })).toBeVisible();
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);

    await review(fixture.mailTaskId);
    const historyTask = page.getByRole('region', { name: 'Check the Foundry status email' });
    if (role === 'owner') {
      await expect(historyTask.getByText('Exact previously approved email.')).toBeVisible();
      await expect(historyTask.getByRole('button', { name: 'Retry send' })).toBeVisible();
      await review(fixture.staleTaskId);
      const stale = page.getByRole('region', { name: 'Recheck the Foundry schedule email' });
      await expect(stale.getByText('The prior approval stays in history, but the old email cannot be retried.')).toBeVisible();
      await expect(stale.locator('summary, button, a').filter({ hasText: mailControl })).toHaveCount(0);
    } else {
      const history = historyTask.locator('summary').filter({ hasText: /^History$/ });
      await history.focus();
      await page.keyboard.press('Enter');
      await expect(historyTask.getByText('Email needs attention', { exact: true })).toBeVisible();
      await expect(historyTask.getByText('Only the studio owner can see delivery details or retry an email.')).toBeVisible();
      await expect(historyTask.getByText('Exact previously approved email.')).toHaveCount(0);
      await expect(historyTask.getByText('Private sending record')).toHaveCount(0);
      await expect(historyTask.locator('summary, button, a').filter({ hasText: mailControl })).toHaveCount(0);
    }
  });
}

test('client uses the email form, sees exact shared records, and loses access without signing out', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const access = (state: 'active' | 'revoked' | 'ended') => request.post(
    `${fixture.providerOrigin}/__fixture/client-access?state=${state}`,
    { headers: { 'x-fixture-key': 'synthetic-loopback-publishable-key' } }
  );
  expect((await access('active')).ok()).toBeTruthy();
  await page.goto(clientProject);
  await expect(page).toHaveURL(/\/client\/sign-in\?next=/);
  await page.getByLabel('Email', { exact: true }).fill(fixture.clientEmail);
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'If the studio has given this address access' })).toBeVisible();
  await page.getByLabel('Email', { exact: true }).fill(fixture.clientEmail);
  await page.getByLabel('Access code').fill(fixture.emailCode);
  await page.getByRole('button', { name: 'Verify code' }).click();
  await expect(page).toHaveURL(fixture.appOrigin + clientProject);
  await expect(page.getByRole('heading', { name: 'Foundry flat' })).toBeVisible();
  await expect(page.getByText('Your action: Choose a sample.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Milestones' })).toContainText('Confirmed: 15 Jan 2028');
  await expect(page.getByRole('region', { name: 'Milestones' })).toContainText('Estimated: 23 Jan 2028 to 25 Jan 2028');
  await expect(page.getByRole('region', { name: 'Invoices' })).toContainText('£400.00 outstanding');
  const receipt = page.getByRole('region', { name: 'Decision receipts' });
  await receipt.getByText('Drawing choice · Revision 2 · accepted').click();
  await expect(receipt.getByText('DETAIL-02')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Workspace' })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);

  const pack = (revision: number) => page.request.get(`${fixture.appOrigin}${clientProject}/handover/${revision}`, { maxRedirects: 0 });
  const download = await pack(2);
  expect(download.status()).toBe(200);
  expect(download.headers()['content-type']).toContain('application/pdf');
  expect(download.headers()['cache-control']).toContain('no-store');
  expect((await download.body()).subarray(0,5).toString()).toBe('%PDF-');
  const deniedPack = async (revision: number) => {
    const response = await pack(revision);
    expect(response.status()).toBe(404);
    expect(response.headers()['cache-control']).toContain('no-store');
    expect(await response.body()).toHaveLength(0);
  };
  await deniedPack(1);

  const unavailable = async (path: string) => {
    const response = await page.goto(path);
    expect(response?.status()).toBe(404);
    expect(response?.headers()['cache-control']).toContain('no-store');
    await expect(page.getByRole('heading', { name: 'This project is unavailable.' })).toBeVisible();
    await expect(page.getByText('The link may be out of date, or this account may not have access.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Your projects' })).toHaveAttribute('href', '/client/projects');
    await expect(page.getByRole('link', { name: 'Go to Today' })).toHaveCount(0);
    await expect(page.getByRole('navigation', { name: 'Workspace' })).toHaveCount(0);
    await expect(page.getByText('Foundry flat', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Shared design summary.')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  };
  await unavailable('/client/projects/not-a-record');
  await unavailable(`/client/projects/${fixture.otherProjectId}`);
  expect((await access('revoked')).ok()).toBeTruthy();
  await deniedPack(2);
  await unavailable(clientProject);
  await page.getByRole('link', { name: 'Your projects' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('No projects are shared with this account.', { exact: false })).toBeVisible();
  expect((await access('active')).ok()).toBeTruthy();
  expect((await access('ended')).ok()).toBeTruthy(); // Membership is still active; only Auth ended.
  await deniedPack(2);
  await page.goto(clientProject);
  await expect(page).toHaveURL(/\/client\/sign-in\?next=/);
  await expect(page.getByRole('button', { name: 'Email me a code' })).toBeVisible();
});
