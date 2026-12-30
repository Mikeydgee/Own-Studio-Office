import { expect, test, type Page } from '@playwright/test';
import studio from '../fixtures/signed-in-data.json' with { type: 'json' };
import navigation from '../fixtures/signed-in-navigation-data.json' with { type: 'json' };

const service = new URL('/__fixture/navigation', studio.providerOrigin).href;
const headers = { 'x-fixture-key': 'synthetic-loopback-publishable-key' };
const workFilter = '/work?filter=review&agent=pam&page=2';
const projectPath = '/projects/' + studio.projectId;
const recordHash = '#decision-' + navigation.historyDecisionId;

async function signIn(page: Page, address: string) {
  await page.goto('/sign-in');
  await page.getByLabel('Studio email').fill(address);
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await expect(page).toHaveURL(/status=sent/);
  await page.getByLabel('Studio email').fill(address);
  await page.getByLabel('Email code', { exact: true }).fill(studio.emailCode);
  await page.getByRole('button', { name: 'Verify email code' }).click();
  await expect(page.getByRole('heading', { name: 'Authenticator' })).toBeVisible();
  await page.getByLabel('Authenticator code').fill(studio.mfaCode);
  await page.getByRole('button', { name: 'Open Studio Desk' }).click();
  await expect(page).toHaveURL(studio.appOrigin + '/');
}

test.beforeEach(async ({ context, request }) => {
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === studio.appOrigin ? route.continue() : route.abort());
  expect((await request.post(service + '?state=active', { headers })).ok()).toBeTruthy();
});
test.afterEach(async ({ request }) => { expect((await request.post(service + '?state=off', { headers })).ok()).toBeTruthy(); });

test('legacy filtered queue retains the exact task, contextual history and return state', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, studio.ownerEmail);
  await page.goto('/?filter=review&agent=pam&page=2#work-queue'); // an existing bookmarked Work URL
  const main = page.getByRole('main');
  const queue = main.getByRole('navigation', { name: 'Filter tasks' });
  const queueRow = main.getByRole('link', { name: new RegExp(navigation.taskTitle) });
  const primary = page.getByRole('navigation', { name: 'Primary mobile', exact: true });
  const work = primary.getByRole('link', { name: /^Work(?:,|$)/ });
  const sameList = async () => {
    await expect(queue.getByRole('link', { name: 'Decisions', exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(main.getByLabel('Assigned to')).toHaveValue('pam');
    await expect(main.getByText('Page 2 of 2', { exact: true })).toBeVisible();
    await expect(queueRow).toBeVisible();
    await expect(main.getByRole('link', { name: /Newer fixture task|Different handoff task/ })).toHaveCount(0);
    await expect(work).toHaveAttribute('aria-current', 'page');
  };
  await sameList();
  await queueRow.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(studio.appOrigin + workFilter + '&task=' + navigation.taskId + '#review');
  await expect(main.getByRole('heading', { name: navigation.taskTitle, exact: true })).toBeVisible();
  await expect(main.getByRole('link', { name: 'Project decisions', exact: true })).toHaveAttribute('href', projectPath + '#decisions');
  await expect(queue).toHaveCount(0);
  await expect(work).toHaveAttribute('aria-current', 'page');

  const history = main.locator('#decision-history');
  await expect(history).not.toHaveAttribute('open', '');
  await history.locator('summary').filter({ hasText: /^Decision history$/ }).focus();
  await page.keyboard.press('Enter');
  await expect(history).toHaveAttribute('open', '');
  await expect(history.getByText(navigation.taskOutcome, { exact: true })).toBeVisible();
  await expect(history.getByText('You', { exact: true })).toBeVisible();
  await expect(history.locator('time[datetime="2028-01-08T14:30:00Z"]')).toBeVisible();
  await expect(history.getByText(navigation.handoffSubject, { exact: true })).toBeVisible();
  await expect(history.getByText(navigation.otherTaskOutcome, { exact: true })).toHaveCount(0);
  await expect(history.getByRole('button', { name: /approve|deliver|send/i })).toHaveCount(0);
  const back = main.getByRole('link', { name: 'Back to filtered queue', exact: true });
  await expect(back).toHaveAttribute('href', workFilter);
  await back.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(studio.appOrigin + workFilter);
  await sameList();
  await queueRow.click();
  await expect(page).toHaveURL(studio.appOrigin + workFilter + '&task=' + navigation.taskId + '#review');
  await page.goBack();
  await expect(page).toHaveURL(studio.appOrigin + workFilter);
  await sameList();
});

test('owner’s global open decisions and project history remain separate, scoped and directly linkable', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await signIn(page, studio.ownerEmail);
  const main = page.getByRole('main');
  const desktop = page.getByRole('navigation', { name: 'Primary', exact: true });
  const projects = desktop.getByRole('link', { name: 'Projects', exact: true });
  await projects.click();
  await expect(main.getByRole('heading', { level: 1, name: 'Projects', exact: true })).toBeVisible();
  const index = main.getByRole('region', { name: 'Studio projects', exact: true });
  await expect(index.getByRole('link', { name: /Blue room/ })).toHaveAttribute('href', projectPath);
  await main.getByRole('link', { name: 'Open decisions', exact: true }).click();
  await expect(page).toHaveURL(studio.appOrigin + '/projects/decisions');
  const openList = main.getByRole('region', { name: 'Open decisions across projects', exact: true });
  await expect(openList.getByText(navigation.historyTitle, { exact: true })).toHaveCount(0);
  await expect(openList.getByText(navigation.otherHistoryTitle, { exact: true })).toHaveCount(0);
  const actionable = openList.getByRole('link', { name: new RegExp(navigation.openTitle) });
  await expect(actionable).toHaveAttribute('href', projectPath + '#decisions');
  await actionable.click();
  await expect(page).toHaveURL(studio.appOrigin + projectPath + '#decisions');
  await expect(main.getByRole('heading', { level: 1, name: 'Blue room' })).toBeVisible();
  await expect(projects).toHaveAttribute('aria-current', 'page');
  await expect(main.locator('#decision-' + navigation.openDecisionId).getByText(navigation.openTitle, { exact: true })).toBeVisible();

  const history = main.locator('#decision-history');
  await expect(history).not.toHaveAttribute('open', '');
  await history.locator('summary').filter({ hasText: /^Decision history/ }).focus();
  await page.keyboard.press('Enter');
  await expect(history).toHaveAttribute('open', '');
  const previous = history.getByRole('listitem').filter({ hasText: navigation.historyTitle });
  await expect(previous).toContainText(navigation.historyEvidence);
  await expect(previous).toContainText('Approved');
  await expect(history.getByText(navigation.openTitle, { exact: true })).toHaveCount(0);
  await expect(history.getByText(navigation.otherHistoryTitle, { exact: true })).toHaveCount(0);
  const exact = previous.getByRole('link', { name: 'Open decision record: ' + navigation.historyTitle, exact: true });
  const target = projectPath + '?focusDecision=' + navigation.historyDecisionId + recordHash;
  await expect(exact).toHaveAttribute('href', target);
  await exact.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(studio.appOrigin + target);
  const record = main.locator(recordHash);
  await expect(record.getByText(navigation.historyTitle, { exact: true })).toBeVisible();
  await expect(record).toContainText(navigation.historyEvidence);
  await expect(record.getByText('Record outcome', { exact: true })).toHaveCount(0);
  const restore = main.getByRole('link', { name: 'Back to decision history', exact: true });
  await expect(restore).toHaveAttribute('href', projectPath + '?decisionHistory=1#decision-history');
  await restore.click();
  await expect(history).toHaveAttribute('open', '');
  await expect(previous.getByRole('link', { name: 'Open decision record: ' + navigation.historyTitle, exact: true })).toBeVisible();

  await page.goto(projectPath + '?decisions=1#decisions');
  await expect(main.locator('#decisions').getByText('Earlier fixture decision 15', { exact: true })).toBeVisible();
  await expect(main.locator('#decisions').getByText(navigation.openTitle, { exact: true })).toHaveCount(0);
  await expect(projects).toHaveAttribute('aria-current', 'page');
});

test('staff can read the scoped historic decision without owner outcome actions', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, studio.staffEmail);
  const main = page.getByRole('main');
  await page.goto(projectPath + '?focusDecision=' + navigation.historyDecisionId + recordHash);
  await expect(main.locator(recordHash)).toContainText(navigation.historyEvidence);
  await expect(main.getByText('Record outcome', { exact: true })).toHaveCount(0);
  await expect(main.getByText(navigation.otherHistoryTitle, { exact: true })).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Primary mobile', exact: true })
    .getByRole('link', { name: 'Projects', exact: true })).toHaveAttribute('aria-current', 'page');

  await page.goto(`/?task=${navigation.taskId}#review`);
  await expect(main.getByRole('heading', { name: navigation.taskTitle, exact: true })).toBeVisible();
  const history = main.locator('#decision-history');
  await history.locator('summary').filter({ hasText: /^Decision history$/ }).click();
  await expect(history.getByText(navigation.taskOutcome, { exact: true })).toBeVisible();
  await expect(history.getByText(navigation.otherTaskOutcome, { exact: true })).toHaveCount(0);
  await expect(history.getByRole('button', { name: /approve|retry|deliver|send/i })).toHaveCount(0);
});
