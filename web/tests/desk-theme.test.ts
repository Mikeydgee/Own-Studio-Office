import test from 'node:test';
import assert from 'node:assert/strict';
import { DESK_THEME_COOKIE, deskThemeCookie, resolveDeskTheme } from '../app/daybook/desk-theme.ts';

test('the Desk is Evening unless Day light was chosen', () => {
  assert.equal(resolveDeskTheme(undefined), 'evening');
  assert.equal(resolveDeskTheme(null), 'evening');
  assert.equal(resolveDeskTheme(''), 'evening');
  assert.equal(resolveDeskTheme('evening'), 'evening');
  assert.equal(resolveDeskTheme('day'), 'day');
  assert.equal(resolveDeskTheme('anything-else'), 'evening');
});

test('the theme cookie is shared across every Desk page for one year', () => {
  assert.equal(DESK_THEME_COOKIE, 'own_desk_theme');
  assert.equal(deskThemeCookie('day'), 'own_desk_theme=day; path=/; max-age=31536000; samesite=lax');
  assert.equal(deskThemeCookie('evening'), 'own_desk_theme=evening; path=/; max-age=31536000; samesite=lax');
});
