/**
 * Studio Theme Switcher.
 *
 * Three calibrated darkroom themes persisted in localStorage (`mittimotion.theme`)
 * and applied via `data-theme` on `<html>` (`document.documentElement`):
 *   - obsidian      : Graphite Studio (#0a0a0b) + Studio Amber (#f5a524)
 *   - davinci-slate : Neutral Calibrated Charcoal (#141417) + Warm Amber (#f59e0b)
 *   - warm-ink      : Deep Espresso Paper (#131110) + Terracotta (#e07a4f)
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
    name: 'Graphite Studio',
    subtitle: 'Neutral graphite dark with studio amber accent',
    bgHex: '#0a0a0b',
    surfaceHex: '#131315',
    accentHex: '#f5a524',
  },
  {
    id: 'davinci-slate',
    name: 'DaVinci Slate',
    subtitle: 'Calibrated neutral charcoal with warm amber',
    bgHex: '#141417',
    surfaceHex: '#1c1c20',
    accentHex: '#f59e0b',
  },
  {
    id: 'warm-ink',
    name: 'Warm Ink',
    subtitle: 'Deep espresso paper with sunlit terracotta',
    bgHex: '#131110',
    surfaceHex: '#1c1816',
    accentHex: '#e07a4f',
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
