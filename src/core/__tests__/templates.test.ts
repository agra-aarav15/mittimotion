/**
 * Starter templates must produce real, schema-valid projects.
 *
 * The contract: every template builds a project with the aspect preset's frame,
 * the template's fps, the standard tracks, and exactly one title clip that comes
 * from the real title catalog. Nothing else — no media, no placeholder clips.
 */
import { describe, expect, it } from 'vitest';
import {
  STARTER_TEMPLATES,
  TEMPLATE_FAMILY_LABELS,
  TEMPLATE_FAMILY_ORDER,
  buildTemplateProject,
  findTemplate,
  type StarterTemplate,
} from '@/core/templates';
import { ASPECT_PRESETS, type Project } from '@/core/types';
import { TITLES } from '@/core/catalog/titles';
import { DEFAULT_TRACKS } from '@/core/types';
import { safeParseProject } from '@/core/schema';

const presetFor = (template: StarterTemplate) =>
  ASPECT_PRESETS.find((preset) => preset.id === template.aspect)!;

function expectValid(project: Project): void {
  const parsed = safeParseProject(project);
  if (!parsed.ok) throw new Error(`schema rejected the project: ${parsed.issues.join('; ')}`);
  expect(parsed.ok).toBe(true);
}

describe('starter templates', () => {
  it('ships exactly 8 templates with unique ids', () => {
    expect(STARTER_TEMPLATES).toHaveLength(8);
    expect(new Set(STARTER_TEMPLATES.map((template) => template.id)).size).toBe(8);
  });

  it('has a name, family, note and real title for every template', () => {
    for (const template of STARTER_TEMPLATES) {
      expect(template.name.trim().length).toBeGreaterThan(0);
      expect(TEMPLATE_FAMILY_ORDER).toContain(template.family);
      expect(TEMPLATE_FAMILY_LABELS[template.family].length).toBeGreaterThan(0);
      expect(template.note.trim().length).toBeGreaterThan(0);
      expect(
        TITLES.some((title) => title.id === template.titleId),
        `${template.id} title "${template.titleId}" is not in the catalog`,
      ).toBe(true);
      expect(template.titleDurationSec).toBeGreaterThan(0);
    }
  });

  it('covers the social, youtube, film, business and event families', () => {
    const families = new Set(STARTER_TEMPLATES.map((template) => template.family));
    for (const family of TEMPLATE_FAMILY_ORDER) expect(families.has(family)).toBe(true);
  });

  it('uses every aspect preset at least once', () => {
    const aspects = new Set(STARTER_TEMPLATES.map((template) => template.aspect));
    for (const preset of ASPECT_PRESETS) expect(aspects.has(preset.id)).toBe(true);
  });

  it('builds a schema-valid project with the preset frame and the template fps', () => {
    for (const template of STARTER_TEMPLATES) {
      const project = template.build(template.name);
      expectValid(project);

      const preset = presetFor(template);
      expect(project.settings.width, `${template.id} width`).toBe(preset.width);
      expect(project.settings.height, `${template.id} height`).toBe(preset.height);
      expect(project.settings.fps, `${template.id} fps`).toBe(template.fps);
      expect(project.name).toBe(template.name);
    }
  });

  it('carries the default tracks, unmodified', () => {
    for (const template of STARTER_TEMPLATES) {
      const project = buildTemplateProject(template);
      expect(project.tracks).toHaveLength(DEFAULT_TRACKS.length);
      expect(project.tracks.map((track) => track.id)).toEqual(DEFAULT_TRACKS.map((track) => track.id));
      expect(project.tracks.map((track) => track.kind)).toEqual(DEFAULT_TRACKS.map((track) => track.kind));
    }
  });

  it('holds exactly one clip: an opening title from the catalog, and no media', () => {
    for (const template of STARTER_TEMPLATES) {
      const project = template.build(template.name);
      expect(project.clips, `${template.id} clip count`).toHaveLength(1);

      const clip = project.clips[0];
      expect(clip.kind).toBe('text');
      expect(clip.start).toBe(0);
      expect(clip.duration).toBe(template.titleDurationSec);

      // It sits on a track that actually exists and accepts text clips.
      const track = project.tracks.find((item) => item.id === clip.trackId);
      expect(track, `${template.id} clip track`).toBeDefined();
      expect(['overlay', 'text']).toContain(track!.kind);

      // The copy and type come from the real catalog entry.
      const title = TITLES.find((entry) => entry.id === template.titleId)!;
      expect(clip.text?.text).toBe(title.sampleText);
      expect(clip.text?.fontFamily).toBe(title.textStyle.fontFamily);
      expect(clip.text?.fontSize).toBe(title.textStyle.fontSize);
      expect(clip.label).toBe(title.name);
      if (title.animation.motionId) {
        expect(clip.motion?.templateId).toBe(title.animation.motionId);
        expect(clip.motion?.in).toBe(title.animation.in);
        expect(clip.motion?.out).toBe(title.animation.out);
      } else {
        expect(clip.motion).toBeUndefined();
      }

      // Templates never invent media or markers.
      expect(project.media).toHaveLength(0);
      expect(project.markers).toHaveLength(0);
    }
  });

  it('builds an independent project every call (fresh id, no shared clips)', () => {
    const template = STARTER_TEMPLATES[0];
    const first = template.build('First');
    const second = template.build('Second');
    expect(first.id).not.toBe(second.id);
    expect(first.clips[0].id).not.toBe(second.clips[0].id);
    expect(first.name).toBe('First');
    expect(second.name).toBe('Second');
  });

  it('honours a custom name through the builder', () => {
    const template = findTemplate('youtube-longform-16x9')!;
    expect(template).toBeDefined();
    const project = buildTemplateProject(template, 'Client cut');
    expect(project.name).toBe('Client cut');
    expectValid(project);
  });
});