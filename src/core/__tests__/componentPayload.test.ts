/**
 * Mode 3 (SVG component) payload plumbing.
 *
 * A clip's programmatic payload must survive every hop from an AI plan to the
 * stored clip: the op -> `normaliseMotion` -> `createClip`'s whitelist ->
 * `normaliseClip`. `createClip` used to whitelist only Mode 1 and Mode 2, so an
 * SVG scene was accepted by validation and then stored with no payload at all —
 * a clip that renders nothing, with no error anywhere.
 */
import { describe, expect, it } from 'vitest';
import { applyEditOp } from '../commands';
import { createClip } from '../project';
import { CUSTOM_COMPONENT_TEMPLATE_ID, DEFAULT_TRACKS, type Project } from '../types';
import { sanitiseComponentHtml } from '../programmatic';

const SVG = '<svg viewBox="0 0 10 10"><rect width="10" height="10" fill="#ff0000"/></svg>';

function blankProject(): Project {
  return {
    id: 'p1',
    name: 'payload plumbing',
    version: 1,
    settings: { width: 1080, height: 1920, fps: 30, sampleRate: 48_000, background: '#000000' },
    tracks: DEFAULT_TRACKS.map((track) => ({ ...track })),
    clips: [],
    media: [],
    markers: [],
    createdAt: 0,
    updatedAt: 0,
  } as unknown as Project;
}

describe('Mode 3 payload plumbing', () => {
  it('sanitises an SVG document and keeps its parameters', () => {
    const payload = sanitiseComponentHtml({
      version: 1,
      title: 'Scene',
      html: SVG,
      paramSchema: [{ key: 'accent', label: 'Accent', type: 'color', default: '#ff6a1a' }],
    });
    expect(payload?.html).toBe(SVG);
    expect(payload?.paramSchema?.[0].key).toBe('accent');
  });

  it('refuses an empty document instead of storing an undrawable payload', () => {
    expect(sanitiseComponentHtml({ title: 'x', html: '   ' })).toBeUndefined();
    expect(sanitiseComponentHtml({ title: 'x' })).toBeUndefined();
  });

  it('createClip keeps componentHtml (the whitelist gap)', () => {
    const clip = createClip({
      trackId: 'overlay',
      kind: 'motion',
      motion: { templateId: CUSTOM_COMPONENT_TEMPLATE_ID, componentHtml: { version: 1, title: 'Scene', html: SVG } },
    });
    expect(clip.motion?.componentHtml?.html).toBe(SVG);
  });

  it('an add_motion op stores a drawable SVG clip', () => {
    const result = applyEditOp(blankProject(), {
      op: 'add_motion',
      templateId: CUSTOM_COMPONENT_TEMPLATE_ID,
      start: 0,
      duration: 5,
      params: { accent: '#ff6a1a' },
      componentHtml: { version: 1, title: 'Scene', html: SVG, width: 1080, height: 1920 },
      label: 'SVG scene',
    });
    expect(result.changed).toBe(true);
    const clip = result.project.clips[0];
    expect(clip.motion?.componentHtml?.html).toBe(SVG);
    expect(clip.label).toBe('SVG scene');
  });
});
