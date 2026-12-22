/**
 * Studio Theme Switcher.
 *
 * Three calibrated darkroom themes persisted in localStorage (`mittimotion.theme`)
 * and applied via `data-theme` on `<html>` (`document.documentElement`):
 *   - obsidian      : Studio Bay — Obsidian (#0a0a0b) + Terracotta (#d97757)
 *   - davinci-slate : Slate Bay — Slate (#101013) + Terracotta (#d97757)
 *   - warm-ink      : Ember Bay — Espresso (#12100f) + Terracotta (#d97757)
 * Terracotta is the only accent in every theme.
 */

export type StudioThemeId = 'obsidian' | 'davinci-slate' | 'warm-ink';

export const THEME_STORAGE_KEY = 'mittimotion.theme';
export const THEME_CHANGE_EVENT = 'mittimotion:theme-change';
export const DEFAULT_THEME: StudioThemeId = 'obsidian';

export interface StudioThemeDef {
  id: StudioThemeId;
  name: string;
  subtitle: string;
  bgHex: string;
  surfaceHex: string;
  accentHex: string;
}

export const STUDIO_THEMES: readonly StudioThemeDef[] = [
  {
    id: 'obsidian',
    name: 'Studio Bay',
    subtitle: 'Obsidian bay with terracotta accent',
    bgHex: '#0a0a0b',
    surfaceHex: '#141416',
    accentHex: '#d97757',
  },
  {
    id: 'davinci-slate',
    name: 'Slate Bay',
    subtitle: 'Calibrated slate with terracotta accent',
    bgHex: '#101013',
    surfaceHex: '#16161a',
    accentHex: '#d97757',
  },
  {
    id: 'warm-ink',
    name: 'Ember Bay',
    subtitle: 'Warm espresso with terracotta accent',
    bgHex: '#12100f',
    surfaceHex: '#1a1715',
    accentHex: '#d97757',
  },
] as const;

export function isStudioThemeId(value: unknown): value is StudioThemeId {
  return value === 'obsidian' || value === 'davinci-slate' || value === 'warm-ink';
}

export function readStoredTheme(): StudioThemeId {
  if (typeof window === 'undefined') return DEFAULT_THEME;
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isStudioThemeId(raw) ? raw : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

export function applyStudioTheme(theme: StudioThemeId): StudioThemeId {
  const valid = isStudioThemeId(theme) ? theme : DEFAULT_THEME;
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', valid);
  }
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, valid);
    } catch {
      // Blocked storage: attribute is still applied for the active session.
    }
    try {
      window.dispatchEvent(new CustomEvent<StudioThemeId>(THEME_CHANGE_EVENT, { detail: valid }));
    } catch {
      // Ignore in restricted environments.
    }
  }
  return valid;
}

export function initStudioTheme(): StudioThemeId {
  const theme = readStoredTheme();
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', theme);
  }
  return theme;
}

// Apply persisted theme on first module evaluation in browser/desktop contexts.
initStudioTheme();
