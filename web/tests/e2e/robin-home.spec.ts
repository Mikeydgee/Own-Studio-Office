import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const sample = 'http://127.0.0.1:3101/preview?view=desk';

for (const width of [320, 390, 768, 1440]) {
  test(`Desk shows one inline Robin conversation at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(sample);
    await expect(page.getByRole('heading', { name: 'Desk.' })).toBeVisible();
    const chat = page.getByRole('region', { name: 'Chat with Robin Banks' });
    await expect(chat).toHaveCount(1);
    await expect(chat.getByRole('textbox', { name: 'Message Robin Banks' })).toBeVisible();
    await expect(page.locator('.michael-launcher')).toHaveCount(0);
    await expect(page.locator('.quick-add-trigger')).toHaveCount(0);
    for (const label of ['Work queue', 'Projects', 'Clients']) {
      await expect(page.getByRole('navigation', { name: 'Studio records' }).getByRole('link', { name: label })).toBeVisible();
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    await expect(page.getByText('Needs attention', { exact: true })).toBeVisible();
    const axe = await new AxeBuilder({ page }).include('.robin-desk').analyze();
    expect(axe.violations.filter((item) => item.impact === 'serious' || item.impact === 'critical').map((item) => item.id)).toEqual([]);
  });
}

const samplePrompt = 'Show me what the bedroom brief still needs before the layout check, and who is waiting on it.';

test('questions link to their source and going back keeps the draft', async ({ page }) => {
  await page.goto(sample);
  const composer = page.getByRole('textbox', { name: 'Message Robin Banks' });
  await page.getByRole('button', { name: 'Ask Pam for the brief' }).click();
  await expect(composer).toBeFocused();
  await expect(composer).toHaveValue(samplePrompt);
  await composer.press('Enter');
  await composer.pressSequentially('Before lunch');
  await expect(composer).toHaveValue(`${samplePrompt}\nBefore lunch`);
  await page.getByText('Needs you', { exact: false }).filter({ hasText: 'Needs attention' }).first().click();
  await page.getByRole('link', { name: /Customer questions/ }).click();
  await expect(page).toHaveURL(/view=questions/);
  await page.goBack();
  await expect(composer).toHaveValue(`${samplePrompt}\nBefore lunch`);
  await composer.press('Control+Enter');
  await expect(page.getByRole('region', { name: 'Chat with Robin Banks' }).getByRole('alert'))
    .toHaveText('Sample workspace. Nothing was sent.');
  await expect(composer).toHaveValue(`${samplePrompt}\nBefore lunch`);
});

test('a follow-on pill expands its prompt, tries to send, copies a message and hides the pills', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto(sample);
  const chat = page.getByRole('region', { name: 'Chat with Robin Banks' });
  const composer = chat.getByRole('textbox', { name: 'Message Robin Banks' });
  const prompt = 'Draft a short message to the client to ask for the bedroom ceiling height so the layout check can start.';
  await chat.getByRole('button', { name: 'Chase the ceiling height' }).click();
  await expect(composer).toHaveValue(prompt);
  await expect(chat.getByRole('status')).toHaveText('Sending “Chase the ceiling height”…');
  await expect(chat.getByRole('alert')).toHaveText('Sample workspace. Nothing was sent.');
  await expect(composer).toHaveValue(prompt);

  const copy = page.locator('.chat-message[data-author="michael"] .chat-copy');
  await copy.click();
  await expect(copy).toHaveAttribute('aria-label', 'Message copied');
  expect(await page.evaluate(() => navigator.clipboard.readText()))
    .toBe('The bedroom brief still needs the ceiling height before the layout check. The curtain heading also needs a choice.');

  await chat.getByRole('button', { name: 'Hide suggestions' }).click();
  await expect(chat.getByRole('group', { name: 'Suggestions for what to ask next' })).toHaveCount(0);
});

test('inline conversation search closes with Escape and restores focus', async ({ page }) => {
  await page.goto(sample);
  const search = page.getByRole('button', { name: 'Search conversation' });
  await search.click();
  await expect(page.getByRole('searchbox', { name: 'Find an older message' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(search).toBeFocused();
  await expect(page.getByRole('searchbox', { name: 'Find an older message' })).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
