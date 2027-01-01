/**
 * The Drafting Room theme for the signed-in Desk. The choice is stored in one
 * cookie so every page (landing, Work, Projects, Studio and the rest) follows
 * it, and the landing Day light / Evening switch matches the menu toggle.
 */

export type DeskTheme = 'evening' | 'day';

export const DESK_THEME_COOKIE = 'own_desk_theme';

/** Evening (dark) is the default; only an explicit Day light choice is light. */
export function resolveDeskTheme(value: string | null | undefined): DeskTheme {
  return value === 'day' ? 'day' : 'evening';
}

export function deskThemeCookie(theme: DeskTheme) {
  return `${DESK_THEME_COOKIE}=${theme}; path=/; max-age=31536000; samesite=lax`;
}
