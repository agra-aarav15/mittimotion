/**
 * Library entry mapping. The launcher/library badge must name the frame the
 * project really is — including the 4:5 portrait frame the New Project flow
 * offers, which used to fall through to "Vertical 9:16".
 */
import { describe, expect, it } from 'vitest';
import { toEntry } from '../library';
import { createDefaultProject } from '../project';
import { buildTestProject } from './testUtils';

/** A project whose only meaningful field is its frame shape. */
function frame(width: number, height: number) {
  const project = createDefaultProject('Ratio fixture');
  return { ...project, settings: { ...project.settings, width, height } };
}

describe('toEntry aspect label', () => {
  const cases: Array<[number, number, string]> = [
    [1920, 1080, 'Landscape 16:9'],
    [1080, 1920, 'Vertical 9:16'],
    [1080, 1080, 'Square 1:1'],
    [1080, 1350, 'Portrait 4:5'],
  ];

  for (const [width, height, label] of cases) {
    it(`names ${width}x${height} "${label}"`, () => {
      const entry = toEntry(frame(width, height));
      expect(entry.aspectLabel).toBe(label);
      expect(entry.resolution).toBe(`${width} × ${height}`);
    });
  }

  it('keeps the 4:5 tolerance band narrow', () => {
    // 1080x1346 is 0.8023: still inside the 0.02 band, still 4:5.
    expect(toEntry(frame(1080, 1346)).aspectLabel).toBe('Portrait 4:5');
    // 1080x1400 is 0.7714: outside the band, so it stays an honest 9:16.
    expect(toEntry(frame(1080, 1400)).aspectLabel).toBe('Vertical 9:16');
  });
});

describe('toEntry passthrough', () => {
  it('reports the real id, counts, duration and fps', () => {
    const project = buildTestProject();
    const entry = toEntry(project);
    expect(entry.id).toBe(project.id);
    expect(entry.name).toBe(project.name);
    expect(entry.updatedAt).toBe(project.updatedAt);
    expect(entry.clipCount).toBe(1);
    expect(entry.mediaCount).toBe(1);
    expect(entry.durationSec).toBeGreaterThan(0);
    expect(entry.fps).toBe(project.settings.fps);
  });
});
