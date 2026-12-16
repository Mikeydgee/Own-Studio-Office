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

test.describe('signed-in mobile navigation', () => {
  test.use({ hasTouch: true });

  test('owner can open Work queue and return to Desk in one tap', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await signIntoStudio(page, fixture.ownerEmail);
    const nav = page.getByRole('navigation', { name: 'Primary' });
    const desk = nav.getByRole('link', { name: /^Desk(?:,|$)/ });
    const queue = nav.getByRole('link', { name: /Work queue/ });
    const more = page.getByRole('button', { name: 'More', exact: true });
    await expect(desk).toHaveAttribute('aria-current', 'page');
    await page.getByRole('navigation', { name: 'Studio records' })
      .getByRole('link', { name: 'Work queue', exact: true }).tap();
    await expect(page).toHaveURL(/filter=all#work-queue$/, { timeout: 20_000 });
    await expect(desk).toHaveAttribute('href', '/');
    await expect(desk).not.toHaveAttribute('aria-current', 'page');
    await expect(queue).toHaveAttribute('aria-current', 'page');
    await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
    const main = page.getByRole('main');
    await expect(main.getByRole('heading', { level: 1, name: 'Work queue' })).toBeVisible();
    await expect(main.getByRole('heading', { name: /Today|Your team|Live agent feed/ })).toHaveCount(0);
    await main.getByRole('link', { name: 'Studio activity' }).tap();
    await expect(main.getByRole('heading', { level: 1, name: 'Studio activity' })).toBeVisible();
    await main.getByRole('link', { name: 'Back to Work queue' }).tap();
    await expect(main.getByRole('heading', { level: 1, name: 'Work queue' })).toBeVisible();
    const right = await more.boundingBox();
    expect(right && right.x + right.width).toBeLessThanOrEqual(320);
    await desk.tap();
    await expect(page).toHaveURL(fixture.appOrigin + '/', { timeout: 20_000 });
    await expect(page.getByRole('heading', { name: 'Desk.' })).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/?filter=review#work-queue');
    await expect(queue).toHaveAttribute('aria-current', 'page');
    await more.tap();
    const sheet = page.getByRole('dialog', { name: 'Workspace menu' });
    await expect(sheet.getByRole('link', { name: /Handoffs/ })).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Close menu' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await expect(more).toBeFocused();

    await page.goto(`/?task=${fixture.draftTaskId}#review`);
    await expect(queue).toHaveAttribute('aria-current', 'page');
    await expect(desk).toBeVisible();
    await page.setViewportSize({ width: 1366, height: 900 });
    const rail = page.getByRole('navigation', { name: 'Workspace' });
    const desktopDesk = rail.getByRole('link', { name: 'Desk', exact: true });
    const desktopQueue = rail.getByRole('link', { name: /Work queue/ });
    await expect(desktopDesk).toHaveAttribute('href', '/');
    await expect(desktopDesk).not.toHaveAttribute('aria-current', 'page');
    await expect(desktopQueue).toHaveAttribute('aria-current', 'page');
    await desktopDesk.press('Enter');
    await expect(page).toHaveURL(fixture.appOrigin + '/', { timeout: 20_000 });
    await expect(desktopDesk).toHaveAttribute('aria-current', 'page');
    await expect(desktopQueue).not.toHaveAttribute('aria-current', 'page');
  });

  test('staff still has Today and Handoffs rather than owner navigation', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIntoStudio(page, fixture.staffEmail);
    const nav = page.getByRole('navigation', { name: 'Primary' });
    await expect(nav.getByRole('link', { name: 'Today', exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(nav.getByRole('link', { name: 'Handoffs', exact: true })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Desk', exact: true })).toHaveCount(0);
    await expect(nav.getByRole('link', { name: /Work queue/ })).toHaveCount(0);
  });
});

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
  const decisions = page.getByRole('region', { name: 'Design decisions and quotes' });
  const expired = decisions.getByRole('listitem').filter({ has: page.getByRole('heading', { name: /Expired joinery quote/ }) });
  await expect(expired.getByRole('button', { name: /^(Accept|Decline) revision/ })).toHaveCount(0);
  await expect(expired.getByText('The response deadline has passed. Ask the studio for an updated revision.')).toBeVisible();
  await expect(expired.getByText('DETAIL-02')).toBeVisible();
  const dueToday = decisions.getByRole('listitem').filter({ has: page.getByRole('heading', { name: /Finishes decision due today/ }) });
  await expect(dueToday.getByRole('button', { name: 'Accept revision 4' })).toBeVisible();
  await expect(dueToday.getByRole('button', { name: 'Decline revision 4' })).toBeVisible();
  await expect(decisions.getByRole('button', { name: 'Accept revision 5' })).toBeVisible();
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

test('owner browses Clients privately, filters by company, and opens the exact project', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIntoStudio(page, fixture.ownerEmail);
  const response = await page.goto('/customers');
  expect(response?.headers()['cache-control']).toContain('no-store');
  await expect(page.getByRole('heading', { name: 'Clients.' })).toBeVisible();
  const results = page.getByRole('region', { name: 'Project clients' });
  const blue = results.getByRole('link', { name: /Jordan Sample.*Blue room/ });
  const red = results.getByRole('link', { name: /Jordan Sample.*Red room/ });
  await expect(blue).toHaveAttribute('href', `/projects/${fixture.projectId}`);
  await expect(red).toHaveAttribute('href', `/projects/${fixture.otherProjectId}`);
  await expect(results.getByRole('link', { name: /Tail fixture 24/ })).toHaveCount(0);
  await results.getByRole('button', { name: 'Next page' }).click();
  await expect(results.getByRole('link', { name: /Tail fixture 24/ })).toBeVisible();
  await expect(blue).toHaveCount(0);
  await results.getByRole('button', { name: 'Previous page' }).click();
  await expect(blue).toBeVisible();
  await results.getByRole('combobox', { name: 'Sort by' }).selectOption('az');
  await results.getByRole('button', { name: 'Search' }).click();
  await expect(results.getByRole('link').first()).toContainText('Alderworks');
  await expect(results.getByText('Company client', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Find customer' })).not.toBeVisible();
  await page.getByText('Exact name or email lookup', { exact: true }).click();
  await expect(page.getByRole('button', { name: 'Find customer' })).toBeVisible();

  const search = results.getByRole('searchbox');
  await search.fill('Missing name');
  await search.press('Enter');
  await expect(results.getByText('No project clients match that search.')).toBeVisible();
  await search.fill('Unavailable fixture');
  await search.press('Enter');
  await expect(results.getByRole('alert')).toContainText('The client directory could not be loaded');
  await search.fill('Bramble');
  await search.press('Enter');
  await expect(blue).toHaveCount(0);
  await expect(red).toBeVisible();
  await expect(page).toHaveURL(fixture.appOrigin + '/customers');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await red.click();
  await expect(page).toHaveURL(fixture.appOrigin + `/projects/${fixture.otherProjectId}`, { timeout: 20_000 });
  await expect(page.getByRole('heading', { name: 'Red room' })).toBeVisible();
});

test('staff does not see the owner Clients directory', async ({ page }) => {
  await signIntoStudio(page, fixture.staffEmail);
  await page.goto('/customers');
  await expect(page).toHaveURL(/\?notice=denied$/);
  await expect(page.getByRole('heading', { name: 'Clients.' })).toHaveCount(0);
});
