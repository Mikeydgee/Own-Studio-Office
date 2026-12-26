import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('http://127.0.0.1:3101/preview');
  await expect(page.getByRole('button', { name: 'More', exact: true })).toBeVisible();
});

test('resizing out of the phone layout closes More and restores scrolling', async ({ page }) => {
  const body = page.locator('body');
  const more = page.getByRole('button', { name: 'More', exact: true });
  await body.evaluate(node => { node.style.overflow = 'auto'; });
  await more.click();
  await expect(page.getByRole('dialog', { name: 'More pages' })).toBeVisible();
  await expect(body).toHaveCSS('overflow', 'hidden');
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(body).toHaveCSS('overflow', 'auto');
  await expect(page.locator('.db-sheet')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(more).toHaveAttribute('aria-expanded', 'false');
});

test('the keyboard skip link is not covered by the sticky phone bar', async ({ page }) => {
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Skip to workspace' });
  await expect(skip).toBeFocused();
  expect(await skip.evaluate(node => {
    const box = node.getBoundingClientRect();
    return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === node;
  })).toBe(true);
});

// Preview omits authenticated controls. Use the real stylesheet with inert stand-ins.
test('the open phone menu covers the floating Quick add button', async ({ page }) => {
  await page.locator('.daybook').evaluate(root => {
    const button = document.createElement('button');
    button.className = 'quick-add-trigger';
    button.textContent = 'Quick add';
    root.prepend(button);
  });
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'More pages' })).toBeVisible();
  expect(await page.locator('.quick-add-trigger').evaluate(node => {
    const box = node.getBoundingClientRect();
    return !!document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.closest('.db-sheet');
  })).toBe(true);
});

test('Quick add context is legible against the card background', async ({ page }) => {
  await page.locator('.daybook').evaluate(root => {
    const panel = document.createElement('section');
    panel.className = 'quick-add-panel';
    const context = document.createElement('p');
    context.className = 'quick-add-context';
    context.textContent = 'Using sample customer';
    panel.append(context);
    root.prepend(panel);
  });
  const results = await new AxeBuilder({ page }).include('.quick-add-context').withRules(['color-contrast']).analyze();
  expect(results.violations.map(item => item.id)).toEqual([]);
});
