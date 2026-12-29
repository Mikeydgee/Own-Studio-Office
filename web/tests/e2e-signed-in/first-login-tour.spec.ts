import { expect, test, type Locator, type Page } from '@playwright/test';
import fixture from '../fixtures/signed-in-data.json' with { type: 'json' };

const tourControl = new URL('/__fixture/tour', fixture.providerOrigin).href;
const controlHeaders = { 'x-fixture-key': 'synthetic-loopback-publishable-key' };

async function signIntoStudio(page: Page) {
  await page.goto('/sign-in');
  await page.getByLabel('Studio email').fill(fixture.ownerEmail);
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await expect(page).toHaveURL(/status=sent/);
  await page.getByLabel('Studio email').fill(fixture.ownerEmail);
  await page.getByLabel('Email code', { exact: true }).fill(fixture.emailCode);
  await page.getByRole('button', { name: 'Verify email code' }).click();
  await expect(page.getByRole('heading', { name: 'Authenticator' })).toBeVisible();
  await page.getByLabel('Authenticator code').fill(fixture.mfaCode);
  await page.getByRole('button', { name: 'Open Studio Desk' }).click();
  await expect(page).toHaveURL(fixture.appOrigin + '/');
}

test.beforeEach(async ({ context }) => {
  await context.route('**/*', (route) => {
    const { origin } = new URL(route.request().url());
    return origin === fixture.appOrigin ? route.continue() : route.abort();
  });
});

test.afterAll(async ({ request }) => {
  expect((await request.post(tourControl + '?state=seen', { headers: controlHeaders })).ok()).toBeTruthy();
});

const tourCard = (page: Page) => page.locator('.db-tour-card');

function covers(outer: { x: number; y: number; width: number; height: number }, inner: { x: number; y: number; width: number; height: number }) {
  return outer.x <= inner.x + 1 && outer.y <= inner.y + 1
    && outer.x + outer.width >= inner.x + inner.width - 1
    && outer.y + outer.height >= inner.y + inner.height - 1;
}

// The spotlight slides between nav items, so wait for it to settle on the target.
async function expectSpotOn(page: Page, target: Locator) {
  await expect.poll(async () => {
    const spot = await page.locator('.db-tour-spot').boundingBox();
    const box = await target.boundingBox();
    return Boolean(spot && box && covers(spot, box));
  }).toBe(true);
}

test('the tour opens by itself on the first sign-in, covers the main areas and can be replayed', async ({ page, request }) => {
  expect((await request.post(tourControl + '?state=pending', { headers: controlHeaders })).ok()).toBeTruthy();
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIntoStudio(page);

  const card = tourCard(page);
  await expect(card).toBeVisible();
  await expect(card.getByRole('dialog')).toHaveCount(0);
  await expect(card).toHaveAttribute('role', 'dialog');
  await expect(card.getByRole('heading', { level: 2, name: 'Welcome to Studio Desk' })).toBeVisible();
  await expect(card).toContainText('Step 1 of 7');
  await expect(card.getByRole('button', { name: 'Back' })).toHaveCount(0);
  await expect(page.locator('.db-tour-spot')).toHaveCount(0);
  await card.getByRole('button', { name: 'Start the tour' }).click();

  const rail = page.getByRole('navigation', { name: 'Primary', exact: true });
  const areas = ['Today', 'Work', 'Projects', 'Clients', 'Money', 'Studio'] as const;
  for (const [index, area] of areas.entries()) {
    await expect(card.getByRole('heading', { level: 2, name: area, exact: true })).toBeVisible();
    await expect(card).toContainText(`Step ${index + 2} of 7`);
    const link = rail.getByRole('link', { name: area, exact: true });
    await expect(link).toBeVisible();
    await expectSpotOn(page, link);
    const cardBox = await card.boundingBox();
    expect(cardBox).not.toBeNull();
    expect(cardBox!.x).toBeGreaterThanOrEqual(0);
    expect(cardBox!.x + cardBox!.width).toBeLessThanOrEqual(1440);
    expect(cardBox!.y).toBeGreaterThanOrEqual(0);
    expect(cardBox!.y + cardBox!.height).toBeLessThanOrEqual(900);
    if (index < areas.length - 1) await card.getByRole('button', { name: 'Next', exact: true }).click();
  }

  await card.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(card.getByRole('heading', { level: 2, name: 'Money', exact: true })).toBeVisible();
  await card.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(card.getByRole('heading', { level: 2, name: 'Studio', exact: true })).toBeVisible();
  await card.getByRole('button', { name: 'Finish', exact: true }).click();
  await expect(page.locator('.db-tour')).toHaveCount(0);

  // The save reaches the server, so the tour stays closed after a reload without the local cookie.
  await expect.poll(async () => (await (await request.get(tourControl, { headers: controlHeaders })).json()).pending.includes(fixture.ownerEmail)).toBe(false);
  await page.evaluate(() => { document.cookie = 'own_desk_tour_seen=; path=/; max-age=0'; });
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening), John$/ })).toBeVisible();
  await expect(page.locator('.db-tour-card')).toHaveCount(0);

  const footer = page.locator('.db-footer');
  await footer.getByRole('button', { name: 'Take the tour', exact: true }).click();
  await expect(card).toBeVisible();
  await expect(card.getByRole('heading', { level: 2, name: 'Welcome to Studio Desk' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  await expect(footer.getByRole('button', { name: 'Take the tour', exact: true })).toBeFocused();
});

test.describe('on a phone', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test('the tour points at the bottom bar and the More menu, and can be replayed from More', async ({ page, request }) => {
    expect((await request.post(tourControl + '?state=pending', { headers: controlHeaders })).ok()).toBeTruthy();
    await signIntoStudio(page);

    const card = tourCard(page);
    await expect(card).toBeVisible();
    await card.getByRole('button', { name: 'Start the tour' }).tap();

    const phone = page.getByRole('navigation', { name: 'Primary mobile', exact: true });
    const more = phone.getByRole('button', { name: 'More', exact: true });
    const navBox = await phone.boundingBox();
    expect(navBox).not.toBeNull();

    for (const area of ['Today', 'Work', 'Projects', 'Clients'] as const) {
      await expect(card.getByRole('heading', { level: 2, name: area, exact: true })).toBeVisible();
      await expectSpotOn(page, phone.getByRole('link', { name: area, exact: true }));
      const cardBox = await card.boundingBox();
      expect(cardBox).not.toBeNull();
      expect(cardBox!.x).toBeGreaterThanOrEqual(0);
      expect(cardBox!.x + cardBox!.width).toBeLessThanOrEqual(390);
      expect(cardBox!.y + cardBox!.height).toBeLessThanOrEqual(navBox!.y);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
      await card.getByRole('button', { name: 'Next', exact: true }).tap();
    }

    for (const [area, note] of [['Money', 'On a phone, Money is in the More menu.'], ['Studio', 'On a phone, Studio is in the More menu.']] as const) {
      await expect(card.getByRole('heading', { level: 2, name: area, exact: true })).toBeVisible();
      await expect(card).toContainText(note);
      await expectSpotOn(page, more);
      if (area === 'Money') await card.getByRole('button', { name: 'Next', exact: true }).tap();
    }

    await card.getByRole('button', { name: 'Skip tour', exact: true }).tap();
    await expect(page.locator('.db-tour')).toHaveCount(0);
    await expect.poll(async () => (await (await request.get(tourControl, { headers: controlHeaders })).json()).pending.includes(fixture.ownerEmail)).toBe(false);

    await more.tap();
    const sheet = page.getByRole('dialog', { name: 'More pages', exact: true });
    await expect(sheet).toBeVisible();
    await sheet.getByRole('button', { name: /Take the tour/ }).tap();
    await expect(sheet).toHaveCount(0);
    await expect(card).toBeVisible();
    await expect(card.getByRole('heading', { level: 2, name: 'Welcome to Studio Desk' })).toBeVisible();
    await card.getByRole('button', { name: 'Close tour', exact: true }).tap();
    await expect(card).toHaveCount(0);
    await expect(more).toBeFocused();
  });
});
