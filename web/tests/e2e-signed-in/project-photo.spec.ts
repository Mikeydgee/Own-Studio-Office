import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import fixture from '../fixtures/signed-in-data.json' with { type: 'json' };

const key = { 'x-fixture-key': 'synthetic-loopback-publishable-key' };
const control = (endpoint: string, state: string) => `${fixture.providerOrigin}/__fixture/${endpoint}?state=${state}`;

async function signIn(page: Page) {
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

test.beforeEach(async ({ context, request }) => {
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === fixture.appOrigin ? route.continue() : route.abort());
  expect((await request.post(control('navigation', 'active'), { headers: key })).ok()).toBeTruthy();
  expect((await request.post(control('project-photo', 'clear'), { headers: key })).ok()).toBeTruthy();
});

test.afterEach(async ({ request }) => {
  await request.post(control('project-photo', 'clear'), { headers: key });
  await request.post(control('navigation', 'off'), { headers: key });
});

test('owner uploads a project photo and sees it on Today, Projects cards and the project page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await page.goto(`/projects/${fixture.projectId}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Blue room' })).toBeVisible();
  await page.getByRole('button', { name: 'Add photo' }).click();
  const photoForm = page.locator('.project-photo-upload');
  const image = await readFile(new URL('../../public/daybook/garden-room.jpg', import.meta.url));
  await photoForm.getByLabel('Choose a photo').setInputFiles({ name: 'blue-room.jpg', mimeType: 'image/jpeg', buffer: image });
  await expect(photoForm.getByRole('group', { name: /^Crop photo/ })).toBeVisible();
  await photoForm.getByRole('slider', { name: 'Zoom' }).fill('1.2');
  await photoForm.getByRole('button', { name: 'Apply crop' }).click();
  await expect(photoForm.getByAltText('Cropped project photo preview')).toBeVisible();
  await photoForm.getByRole('button', { name: 'Upload photo' }).click();
  await expect(page).toHaveURL(fixture.appOrigin + `/projects/${fixture.projectId}?notice=photo-saved#project-notice`, { timeout: 20_000 });
  await expect(page.getByRole('status').filter({ hasText: 'Project photo updated.' })).toBeVisible();
  await expect(page.locator('.project-head--photo')).toBeVisible();
  const hero = page.locator('.project-head--photo .project-photo img');
  await expect(hero).toBeVisible();
  await expect.poll(() => hero.evaluate((node) => (node as HTMLImageElement).naturalWidth)).toBe(1600);
  await expect.poll(() => hero.evaluate((node) => (node as HTMLImageElement).naturalHeight)).toBe(1000);
  const fullSize = page.locator('.project-photo a').first();
  await expect(fullSize).toHaveText(/View full size/);
  await expect(fullSize).toHaveAttribute('href', new RegExp(`^/api/projects/${fixture.projectId}/photo\\?v=`));

  await page.goto('/');
  const feature = page.locator('#today-floor .dsk-proj img').first();
  await expect(feature).toHaveAttribute('src', new RegExp(`^/api/projects/${fixture.projectId}/photo\\?v=`));
  await expect.poll(() => feature.evaluate((node) => (node as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);

  await page.goto('/projects');
  const panel = page.getByRole('region', { name: 'Studio projects', exact: true });
  const carousel = panel.getByRole('list', { name: 'Projects carousel' });
  await expect(carousel.getByRole('link')).toHaveCount(3);
  const firstCardImage = carousel.getByRole('link').first().locator('img');
  await expect(firstCardImage).toBeVisible();
  await expect.poll(() => firstCardImage.evaluate((node) => (node as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  const scroll = await carousel.evaluate((node) => ({ width: node.clientWidth, total: node.scrollWidth }));
  expect(scroll.total).toBeGreaterThan(scroll.width);
  await expect(panel.getByRole('button', { name: 'Previous project' })).toBeDisabled();
  const next = panel.getByRole('button', { name: 'Next project' });
  await expect(next).toBeEnabled();
  await next.click();
  await expect.poll(() => carousel.evaluate((node) => node.scrollLeft)).toBeGreaterThan(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});

test('More sheet shows clear groups and compact page tiles', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  const more = page.getByRole('navigation', { name: 'Primary mobile', exact: true })
    .getByRole('button', { name: 'More', exact: true });
  await more.click();
  const sheet = page.getByRole('dialog', { name: 'More pages', exact: true });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Close menu' })).toBeFocused();
  for (const heading of ['Work & planning', 'Clients & projects', 'Money & orders', 'Studio', 'Records']) {
    await expect(sheet.getByRole('heading', { level: 3, name: heading, exact: true })).toBeVisible();
  }
  await expect(sheet.getByRole('link', { name: 'Bookings', exact: true })).toHaveAttribute('href', '/bookings');
  await expect(sheet.getByRole('link', { name: 'Studio activity', exact: true })).toHaveAttribute('href', '/work/activity');
  await expect(sheet.locator('.db-more-link small')).toHaveCount(0);
  const tile = await sheet.getByRole('link', { name: 'Bookings', exact: true }).boundingBox();
  expect(tile!.width).toBeGreaterThan(120);
});
