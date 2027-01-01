'use client';

import { createContext, useContext } from 'react';
import type { DeskTheme } from './desk-theme';

export interface DeskThemeControl {
  theme: DeskTheme;
  toggleTheme: () => void;
}

/** Shared by the app chrome toggles and the landing Day light / Evening switch. */
export const DeskThemeContext = createContext<DeskThemeControl | null>(null);

export function useDeskTheme() {
  return useContext(DeskThemeContext);
}
