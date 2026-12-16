import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import fixture from '../fixtures/signed-in-data.json' with { type: 'json' };
import files from '../fixtures/signed-in-chat-file-data.json' with { type: 'json' };

const controls = fixture.providerOrigin + '/__fixture/chat-file';
const key = { 'x-fixture-key': 'synthetic-loopback-publishable-key' };
const link = (file: typeof files.current) =>
  '/api/chat-file?' + new URLSearchParams({ path: file.path, name: file.name, inline: '1' });

async function emailSignIn(page: Page, email = fixture.ownerEmail) {
  await page.goto('/sign-in');
  await page.getByLabel('Studio email').fill(email);
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await expect(page).toHaveURL(/status=sent/);
  await page.getByLabel('Studio email').fill(email);
  await page.getByLabel('Email code', { exact: true }).fill(fixture.emailCode);
  await page.getByRole('button', { name: 'Verify email code' }).click();
  await expect(page.getByRole('heading', { name: 'Authenticator' })).toBeVisible();
}

async function completeMfa(page: Page) {
  await page.getByLabel('Authenticator code').fill(fixture.mfaCode);
  await page.getByRole('button', { name: 'Open Studio Desk' }).click();
  await expect(page).toHaveURL(fixture.appOrigin + '/');
}

async function checkRefused(api: APIRequestContext, status: number) {
  const response = await api.get(link(files.current), { maxRedirects: 0 });
  expect(response.status()).toBe(status);
  expect(response.headers().location).toBeUndefined();
  expect(response.headers()['cache-control']).toBe('private, no-store');
  const observed = await api.get(controls, { headers: key });
  expect(await observed.json()).toMatchObject({ listCalls: 0, signedCalls: 0 });
}

async function setProvider(api: APIRequestContext, state: string) {
  expect((await api.post(controls + '?state=' + state, { headers: key })).ok()).toBe(true);
}

test.beforeEach(async ({ context, request }) => {
  await context.route('**/*', route => new URL(route.request().url()).origin === fixture.appOrigin
    ? route.continue()
    : route.abort());
  await setProvider(request, 'active');
});

test.afterEach(async ({ request }) => {
  await setProvider(request, 'active');
});

test('private chat file requires successful studio MFA and keeps ordinary and historical links', async ({ page }) => {
  await checkRefused(page.request, 401);
  await emailSignIn(page);
  await checkRefused(page.request, 403);
  await completeMfa(page);

  for (const [file, shouldDownload] of [[files.current, true], [files.archive, false]] as const) {
    const response = await page.request.get(link(file), { maxRedirects: 0 });
    expect(response.status()).toBe(302);
    expect(response.headers()['cache-control']).toBe('private, no-store');
    const location = new URL(response.headers().location!);
    expect(location.origin).toBe(fixture.providerOrigin);
    expect(location.pathname).toBe('/storage/v1/object/sign/studio-files/' + file.path);
    expect(location.searchParams.get('download')).toBe(shouldDownload ? file.name : null);
  }
  const observed = await page.request.get(controls, { headers: key });
  expect(await observed.json()).toMatchObject({ listCalls: 2, signedCalls: 2, expiresIn: [60, 60] });
});

test('ordinary signed-in file access stops when the owner session can no longer be verified', async ({ page }) => {
  await emailSignIn(page);
  await completeMfa(page);
  for (const [state, status] of [['unavailable', 503], ['unproven', 401], ['disabled', 403], ['ended', 401]] as const) {
    await test.step(state, async () => {
      await setProvider(page.request, state);
      await checkRefused(page.request, status);
    });
  }
});

test('signed-in studio staff do not get an owner chat attachment', async ({ page }) => {
  await emailSignIn(page, fixture.staffEmail);
  await completeMfa(page);
  await checkRefused(page.request, 403);
});
