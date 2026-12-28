import { expect, test, type Page } from '@playwright/test';
import fixture from '../fixtures/signed-in-data.json' with { type: 'json' };

const brief = {
  taskId: '92000000-0000-4000-8000-000000000001',
  projectId: '92000000-0000-4000-8000-000000000002',
  title: 'Review brief: 30 Clumber court, the park estate',
  projectTitle: '30 Clumber court, the park estate'
};
const service = new URL('/__fixture/review-brief', fixture.providerOrigin).href;
const headers = { 'x-fixture-key': 'synthetic-loopback-publishable-key' };
const projectPath = `/projects/${brief.projectId}`;

async function setReviewBrief(page: Page, state: 'on' | 'reply' | 'off') {
  const response = await page.request.post(`${service}?state=${state}`, { headers });
  expect(response.ok()).toBe(true);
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

const sheet = (page: Page) => page.locator('#today-sheet');
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test.beforeEach(async ({ context, page }) => {
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === fixture.appOrigin ? route.continue() : route.abort());
  await setReviewBrief(page, 'on');
});

test.afterEach(async ({ page }) => {
  await setReviewBrief(page, 'off');
});

test.describe('project brief review on the Quiet Desk', () => {
  test('owner sees what the brief review needs and how to remedy it', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIntoStudio(page, fixture.ownerEmail);
    const card = sheet(page);
    await expect(card.getByRole('heading', { level: 2, name: brief.title })).toBeVisible();

    const needs = card.locator('section.project-brief');
    await expect(needs).toBeVisible();
    await expect(needs.getByRole('heading', { level: 3 })).toHaveText('Apply 3 details from the brief');
    await expect(needs.locator('.brief-facts dt')).toHaveText(['Rooms', 'Location', 'Budget']);
    await expect(needs.locator('.brief-facts dd')).toHaveText(['Kitchen, Snug', '30 Clumber Court, The Park Estate', '£45,000']);
    await expect(needs.getByText('Still missing', { exact: true })).toBeVisible();
    await expect(needs.locator('.brief-missing')).toContainText('About the project · Budget scope · Started · Target completion · Studio team');

    await expect(card.getByRole('button', { name: 'Apply 3 details' })).toBeVisible();
    await expect(card.getByRole('link', { name: 'Open project review' })).toHaveAttribute('href', projectPath + '#supervisor');
    await expect(card.getByRole('button', { name: 'Close draft' })).toBeVisible();

    await expect(card.getByText('Decide the next step')).toHaveCount(0);
    await expect(card.getByText('Project decisions')).toHaveCount(0);
    await expect(card.getByRole('heading', { name: 'Original brief' })).toHaveCount(0);
    await expect(card.getByRole('heading', { name: 'Studio review' })).toHaveCount(0);
    await expect(card.getByText('Holly Daze found details in the brief')).toHaveCount(0);
    await expect(card.getByText('Ask Robin Banks for information')).toHaveCount(0);

    const email = card.locator('details.brief-email');
    await email.locator('summary').click();
    await expect(email.getByLabel('To')).toHaveValue('jordan@example.test');
    await expect(email.getByLabel('Subject')).toHaveValue(`A few details for ${brief.projectTitle}`);
    const body = await email.getByRole('textbox', { name: 'Message', exact: true }).inputValue();
    expect(body).toContain('Hi Jordan,');
    expect(body).toContain('- What are we designing, and what should the work achieve?');
    expect(body).toContain('- What does the budget cover?');
    expect(body).toContain('- Who is on the studio team, and what are their roles?');
    expect(body).toContain('Best wishes,\nJohn');
    await expect(email.getByLabel('I approve this exact message and recipient.')).toBeVisible();
    await expect(email.getByRole('button', { name: 'Approve and queue send' })).toBeVisible();

    const source = card.locator('details.brief-source');
    await source.locator('summary').click();
    await expect(source).toContainText('we live at 30 Clumber Court, The Park Estate');
    expect(await overflow(page)).toBeLessThanOrEqual(1);
  });

  test('a direct reply reopens the review and offers to apply the reply details', async ({ page }) => {
    await setReviewBrief(page, 'reply');
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIntoStudio(page, fixture.ownerEmail);
    const card = sheet(page);
    await expect(card.getByRole('heading', { level: 2, name: `Review reply: ${brief.projectTitle}` })).toBeVisible();

    const needs = card.locator('section.project-brief');
    await expect(needs.getByRole('heading', { level: 3 })).toHaveText('Apply 5 details from the reply');
    await expect(needs.locator('.brief-facts dt')).toHaveText(
      ['Budget', 'Budget scope', 'Started', 'Target completion', 'Studio team']);
    await expect(needs.locator('.brief-facts dd')).toHaveText(
      ['£35,000', 'Everything from planning to furnishing', '2027-01-01', '2027-01-07', 'John']);
    await expect(needs.locator('.brief-missing')).toContainText('About the project · Rooms · Location');
    await expect(card.getByRole('button', { name: 'Apply 5 details' })).toBeVisible();

    const reply = card.locator('details.brief-reply');
    await expect(reply.locator('summary')).toHaveText('Read the client’s reply');
    await reply.locator('summary').click();
    await expect(reply).toContainText('covers everything, from planning to furnishing');
    await expect(card.locator('details.brief-source')).toBeVisible();

    const email = card.locator('details.brief-email');
    await email.locator('summary').click();
    const body = await email.getByRole('textbox', { name: 'Message', exact: true }).inputValue();
    expect(body).toContain(`Thank you for your reply about ${brief.projectTitle}. Before I finish reviewing it, could you confirm:`);
    expect(await overflow(page)).toBeLessThanOrEqual(1);

    await card.getByRole('button', { name: 'Apply 5 details' }).click();
    await expect(page).toHaveURL(new RegExp(`${projectPath}\\?notice=applied#supervisor$`));
    await expect(page.getByText('Reviewed details were added to the project.')).toBeVisible();
  });

  test('phone width keeps the brief review sheet readable', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIntoStudio(page, fixture.ownerEmail);
    const card = sheet(page);
    await expect(card.getByRole('heading', { level: 3, name: 'Apply 3 details from the brief' })).toBeVisible();
    await expect(card.getByRole('button', { name: 'Apply 3 details' })).toBeVisible();
    await expect(card.getByRole('link', { name: 'Open project review' })).toBeVisible();
    await expect(card.getByRole('button', { name: 'Close draft' })).toBeVisible();
    const box = await card.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390);
    expect(await overflow(page)).toBeLessThanOrEqual(1);

    await card.locator('details.brief-email > summary').click();
    await expect(card.getByRole('textbox', { name: 'Message', exact: true })).toBeVisible();
    expect(await overflow(page)).toBeLessThanOrEqual(1);
  });

  test('Apply adds the brief details and returns to the project review', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIntoStudio(page, fixture.ownerEmail);
    await sheet(page).getByRole('button', { name: 'Apply 3 details' }).click();
    await expect(page).toHaveURL(new RegExp(`${projectPath}\\?notice=applied#supervisor$`));
    await expect(page.getByText('Reviewed details were added to the project.')).toBeVisible();
  });

  test('Close draft dismisses the review and returns to the project review', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIntoStudio(page, fixture.ownerEmail);
    await sheet(page).getByRole('button', { name: 'Close draft' }).click();
    await expect(page).toHaveURL(new RegExp(`${projectPath}\\?notice=dismissed#supervisor$`));
    await expect(page.getByText('Brief review closed.')).toBeVisible();
  });

  test('the pre-drafted email queues for the client when John approves it', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIntoStudio(page, fixture.ownerEmail);
    const email = sheet(page).locator('details.brief-email');
    await email.locator('summary').click();
    await email.getByLabel('I approve this exact message and recipient.').check();
    await email.getByRole('button', { name: 'Approve and queue send' }).click();
    await expect(page).toHaveURL(`${fixture.appOrigin}/?task=${brief.taskId}&notice=approved#review`);
    await expect(page.getByText('This exact email was approved and queued. Delivery is not confirmed yet.')).toBeVisible();
    const status = await (await page.request.get(service, { headers })).json();
    expect(status.sends).toBe(1);
  });
});
