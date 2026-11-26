/**
 * Code Studio starters must actually render.
 *
 * "New code scene" used to insert a module whose entry used `import ... from`,
 * which the sandbox's CommonJS-lite bundler cannot resolve — so the clip painted
 * an empty frame and the user had no idea why. These tests run the real Stage-4
 * validator over each starter, so a starter that cannot draw fails the build.
 */
import { describe, expect, it } from 'vitest';
import {
  CUSTOM_COMPONENT_TEMPLATE_ID,
  CUSTOM_SCENE_TEMPLATE_ID,
  CUSTOM_SCRIPT_TEMPLATE_ID,
  type MotionInstance,
} from '@/core/types';
import { validateMotionInstance } from '@/ai/motionCompiler';
import {
  STARTER_COMPONENT_SVG,
  STARTER_SCENE_MODULE,
  STARTER_SCENE_SPEC,
} from '@/ui/editor/panels/CodeStudioPanel';

function options() {
  return { duration: 5, width: 1080, height: 1920, sampleProgress: [0.05, 0.25, 0.5, 0.75, 0.95] };
}

function instanceOf(payload: Partial<MotionInstance>): MotionInstance {
  return { templateId: '', params: {}, in: 'easeOut', out: 'easeIn', ...payload };
}

describe('Code Studio starter scenes', () => {
  it('the Mode 2 starter is a valid, drawable multi-file module', () => {
    const instance = instanceOf({
      templateId: CUSTOM_SCRIPT_TEMPLATE_ID,
      scriptModule: STARTER_SCENE_MODULE,
      params: { headline: 'New code scene', accent: '#ff6a1a', speed: 1 },
    });
    const report = validateMotionInstance(instance, options());
    expect(report.diagnostics, report.diagnostics).toBe('');
    expect(report.ok, JSON.stringify(report.issues)).toBe(true);
  });

  it('the Mode 2 starter resolves its module graph with require(), not import', () => {
    const paths = STARTER_SCENE_MODULE.files.map((file) => file.path);
    expect(paths).toEqual(['theme.js', 'helpers.js', 'scenes/scene1.js', 'masterComposition.js']);
    const code = STARTER_SCENE_MODULE.files.map((file) => file.code).join('\n');
    expect(code).not.toMatch(/^\s*import\s/m);
    expect(code).toContain('module.exports');
    expect(code).toContain('require(');
  });

  it('the Mode 1 starter draws', () => {
    const report = validateMotionInstance(
      instanceOf({ templateId: CUSTOM_SCENE_TEMPLATE_ID, sceneSpec: STARTER_SCENE_SPEC }),
      options(),
    );
    expect(report.ok, JSON.stringify(report.issues)).toBe(true);
  });

  it('the Mode 3 SVG starter draws and exposes live parameters', () => {
    const instance = instanceOf({
      templateId: CUSTOM_COMPONENT_TEMPLATE_ID,
      componentHtml: STARTER_COMPONENT_SVG,
      params: { accent: '#ff6a1a', r: 220 },
    });
    const report = validateMotionInstance(instance, options());
    expect(report.ok, JSON.stringify(report.issues)).toBe(true);
    expect(STARTER_COMPONENT_SVG.paramSchema?.map((entry) => entry.key)).toEqual(['accent', 'r']);
    // The document animates through the renderer's progress placeholder.
    expect(STARTER_COMPONENT_SVG.html).toContain('{{progress}}');
  });
});
