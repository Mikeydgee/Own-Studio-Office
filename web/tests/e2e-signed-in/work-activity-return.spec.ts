import { expect, test, type Page } from '@playwright/test';
import studio from '../fixtures/signed-in-data.json' with { type: 'json' };
import navigation from '../fixtures/signed-in-navigation-data.json' with { type: 'json' };

const service = new URL('/__fixture/navigation', studio.providerOrigin).href;
const headers = { 'x-fixture-key': 'synthetic-loopback-publishable-key' };
const view = 'filter=review&agent=pam&page=2';
const workPath = '/work?' + view;
const activityPath = '/work/activity?' + view;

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

test('Studio activity preserves the exact filtered Work list across a reload', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, studio.ownerEmail);
  await page.goto('/?' + view + '#work-queue'); // an existing bookmarked Work URL
  const main = page.getByRole('main');
  const filter = main.getByRole('navigation', { name: 'Filter tasks' })
    .getByRole('link', { name: 'Decisions', exact: true });
  const row = main.getByRole('link', { name: new RegExp(navigation.taskTitle) });
  const sameList = async () => {
    await expect(filter).toHaveAttribute('aria-current', 'page');
    await expect(main.getByLabel('Assigned to')).toHaveValue('pam');
    await expect(main.getByText('Page 2 of 2', { exact: true })).toBeVisible();
    await expect(row).toBeVisible();
    await expect(main.getByRole('link', { name: /Newer fixture task|Different handoff task/ })).toHaveCount(0);
  };
  await sameList();
  const activity = main.getByRole('link', { name: 'Studio activity', exact: true });
  await expect(activity).toHaveAttribute('href', '/work/activity');
  await expect(activity).toBeVisible();

  // The old activity bookmark carries the queue filters into the new route.
  await page.goto('/?view=activity&' + view);
  await expect(page).toHaveURL(studio.appOrigin + activityPath);
  await expect(main.getByRole('heading', { level: 1, name: 'Studio activity', exact: true })).toBeVisible();
  await expect(main.getByText('Live activity across the studio. Work filters apply again when you go back to the queue.', { exact: true })).toBeVisible();
  const feed = main.getByRole('region', { name: 'Live agent feed' });
  await expect(feed).toBeVisible();
  await expect(feed.getByText(navigation.handoffSubject, { exact: true })).toBeVisible();
  const back = main.getByRole('link', { name: 'Back to Work', exact: true });
  await expect(back).toHaveAttribute('href', workPath);
  await page.reload();
  await expect(main.getByRole('heading', { level: 1, name: 'Studio activity', exact: true })).toBeVisible();
  await expect(back).toHaveAttribute('href', workPath);

  await back.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(studio.appOrigin + workPath);
  await sameList();
});

test('the original activity bookmark retains its default back destination and ignores unsupported return fields', async ({ page }) => {
  await signIn(page, studio.ownerEmail);
  const main = page.getByRole('main');
  const back = main.getByRole('link', { name: 'Back to Work', exact: true });
  await page.goto('/?view=activity');
  await expect(page).toHaveURL(studio.appOrigin + '/work/activity');
  await expect(back).toHaveAttribute('href', '/work');
  await page.goto('/?view=activity&filter=unknown&agent=other&page=100000&return=%2Fprojects&task=' + navigation.taskId);
  await expect(page).toHaveURL(studio.appOrigin + '/work/activity');
  await expect(back).toHaveAttribute('href', '/work');
  await expect(main.getByText(/^Returning to Work:/)).toHaveCount(0);
  await back.click();
  await expect(page).toHaveURL(studio.appOrigin + '/work');
  await expect(main.getByRole('heading', { level: 1, name: 'Work', exact: true })).toBeVisible();
});

test('staff activity bookmarks open only the permitted Work view', async ({ page }) => {
  await signIn(page, studio.staffEmail);
  await page.goto('/?view=activity&' + view);
  const main = page.getByRole('main');
  await expect(page).toHaveURL(studio.appOrigin + '/work');
  await expect(main.getByRole('heading', { level: 1, name: 'Work', exact: true })).toBeVisible();
  await expect(main.getByRole('heading', { name: 'Studio activity', exact: true })).toHaveCount(0);
  await expect(main.getByRole('region', { name: 'Live agent feed' })).toHaveCount(0);
  await expect(main.getByRole('link', { name: 'Back to Work', exact: true })).toHaveCount(0);
  await page.goto(activityPath);
  await expect(page).toHaveURL(studio.appOrigin + '/work');
  await expect(main.getByRole('heading', { level: 1, name: 'Work', exact: true })).toBeVisible();
  await expect(main.getByRole('region', { name: 'Live agent feed' })).toHaveCount(0);
});
