import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

function read(relative: string): string {
  return readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');
}

function declarations(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  expect(match, `${selector} rule`).not.toBeNull();
  return match?.[1] ?? '';
}

describe('home screen scrolling', () => {
  it('makes the launcher a bounded vertical scroll container', () => {
    const css = read('../HomeScreen.css');
    const rule = declarations(css, '.launch');
    expect(rule).toMatch(/height:\s*100%/);
    expect(rule).toMatch(/overflow-y:\s*auto/);
    expect(rule).toMatch(/overflow-x:\s*hidden/);
  });

  it('lets the launcher take keyboard focus for scrolling', () => {
    const tsx = read('../HomeScreen.tsx');
    expect(tsx).toMatch(/<div className="launch"[^>]*tabIndex=\{-1\}/);
    expect(tsx).toMatch(/launchRef\.current\?\.focus\(/);
  });
});
