/**
 * Render smoke test for the Inspector.
 *
 * Runs the component through react-dom/server so the tab strip, the panel
 * switch and the empty state are exercised for real. Effects (canvas painting)
 * do not run under renderToString, so this proves structure and prop
 * correctness, not pixels.
 */
import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { createElement } from 'react';
import { Inspector } from '../Inspector';
import { ToastProvider } from '@/ui/primitives';
import { createClip } from '@/core/project';
import type { Clip } from '@/core/types';

function clipFixture(overrides: Partial<Clip> = {}): Clip {
  return {
    ...createClip({
      id: 'clip-1',
      trackId: 'video',
      kind: 'video',
      mediaId: 'media-1',
      start: 1,
      duration: 4,
    }),
    ...overrides,
  };
}

function render(clip?: Clip | null): string {
  return renderToString(
    createElement(
      ToastProvider,
      null,
      createElement(Inspector, { clip: clip ?? undefined, playhead: 2, fps: 30 }),
    ),
  );
}

describe('Inspector render', () => {
  it('renders the sequence stats when no clip is selected', () => {
    const html = render(null);
    expect(html).toContain('Sequence properties');
    expect(html).toContain('No clip selected');
    expect(html).toContain('1080');
    expect(html).not.toContain('role="tablist"');
  });

  it('renders the tab strip and the clip header for a selected clip', () => {
    const html = render(clipFixture());
    expect(html).toContain('role="tablist"');
    for (const label of ['Video', 'Color', 'Speed', 'Anim', 'Audio', 'Mask']) {
      expect(html).toContain(label);
    }
    expect(html).toContain('starts');
    // The playhead (2s) sits inside the clip (1s + 4s), so split stays enabled.
    expect(html).toContain('Split');
    expect(html).not.toContain('mm-btn--ghost mm-btn--sm" disabled');
  });

  it('opens on the video tab with transform controls', () => {
    const html = render(clipFixture());
    expect(html).toContain('Reset transform');
    expect(html).toContain('Blend mode');
    expect(html).toContain('aria-label="Position X"');
  });

  it('renders the clip actions footer', () => {
    const html = render(clipFixture());
    expect(html).toContain('Split');
    expect(html).toContain('Duplicate');
    expect(html).toContain('Delete');
  });
});
