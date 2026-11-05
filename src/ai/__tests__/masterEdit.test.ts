import { describe, expect, it } from 'vitest';
import {
  buildMasterFilmGrammarPlan,
  runMasterAutoEdit,
  MASTER_STYLES,
  type MasterEditOptions,
} from '../masterEdit';
import { makeProject } from './testUtils';

describe('Master Auto-Editor — Film Grammar Engine', () => {
  it('exposes the 4 master styles with descriptors', () => {
    expect(MASTER_STYLES['viral-beat-sync']).toBeDefined();
    expect(MASTER_STYLES['cinematic-documentary']).toBeDefined();
    expect(MASTER_STYLES['talking-head-jump']).toBeDefined();
    expect(MASTER_STYLES['hype-trailer']).toBeDefined();
  });

  it('cuts a Viral Beat-Sync project with punch-in keyframes and kinetic title', () => {
    const project = makeProject();
    const options: MasterEditOptions = {
      styleId: 'viral-beat-sync',
      pacing: 'dynamic',
      targetDurationSec: 15,
      hookText: 'CRACK THE CODE',
    };
    const result = buildMasterFilmGrammarPlan(project, options, {
      audio: { beats: [1.2, 2.4, 3.6, 5.0, 7.2, 9.5, 12.0], loudness: [], silence: [] },
    });

    expect(result.styleId).toBe('viral-beat-sync');
    expect(result.stats.totalCuts).toBeGreaterThanOrEqual(3);
    expect(result.plan.ops.length).toBeGreaterThan(0);
    expect(result.techniques).toContain('Acoustic beat-snapping on musical transients');

    const videoClips = result.plan.ops.filter((op) => op.op === 'add_clip' && op.kind === 'video');
    expect(videoClips.length).toBeGreaterThanOrEqual(3);

    const kineticTitle = result.plan.ops.find(
      (op) => op.op === 'add_motion' && op.templateId === 'kinetic-title',
    );
    expect(kineticTitle).toBeDefined();
    if (kineticTitle && kineticTitle.op === 'add_motion') {
      expect(kineticTitle.params?.text).toBe('CRACK THE CODE');
    }
  });

  it('cuts a Cinematic Documentary with J-Cuts and push-in keyframes', () => {
    const project = makeProject();
    const options: MasterEditOptions = {
      styleId: 'cinematic-documentary',
      pacing: 'relaxed',
      targetDurationSec: 20,
      topicText: 'THE LOST TAPES',
      authorName: 'AARAV AGRAWAL',
    };
    const result = buildMasterFilmGrammarPlan(project, options);

    expect(result.styleId).toBe('cinematic-documentary');
    expect(result.techniques).toContain('Professional J-Cuts (audio leads picture by 0.35s)');

    const chapterMarker = result.plan.ops.find(
      (op) => op.op === 'add_motion' && op.templateId === 'chapter-marker',
    );
    expect(chapterMarker).toBeDefined();

    const lowerThird = result.plan.ops.find(
      (op) => op.op === 'add_motion' && op.templateId === 'lower-third',
    );
    expect(lowerThird).toBeDefined();

    // Check project settings is 16:9 for documentary
    const settingsOp = result.plan.ops.find((op) => op.op === 'set_project_settings');
    expect(settingsOp).toBeDefined();
    if (settingsOp && settingsOp.op === 'set_project_settings') {
      expect(settingsOp.settings?.width).toBe(1920);
      expect(settingsOp.settings?.height).toBe(1080);
    }
  });

  it('cuts a Talking-Head Jump-Cut with angle alternation and anti-pop smoothing', () => {
    const project = makeProject();
    const options: MasterEditOptions = {
      styleId: 'talking-head-jump',
      pacing: 'dynamic',
      targetDurationSec: 12,
      hookText: 'INTERVIEW BREAKDOWN',
    };
    const result = buildMasterFilmGrammarPlan(project, options, {
      audio: {
        beats: [],
        loudness: [],
        silence: [
          { start: 2.5, end: 3.2 },
          { start: 6.0, end: 6.8 },
        ],
      },
    });

    expect(result.styleId).toBe('talking-head-jump');
    expect(result.techniques).toContain('Automatic silence removal (gaps >0.35s eliminated)');
    expect(result.techniques).toContain(
      'Simulated multi-cam angle alternation (1.0x Wide vs 1.18x Punch-in)',
    );

    const clips = result.plan.ops.filter((op) => op.op === 'add_clip' && op.kind === 'video');
    expect(clips.length).toBeGreaterThanOrEqual(2);
  });

  it('cuts a Hype Trailer Montage with an accelerating 4-phase pacing curve', () => {
    const project = makeProject();
    const options: MasterEditOptions = {
      styleId: 'hype-trailer',
      pacing: 'hyper',
      targetDurationSec: 15,
      hookText: 'SEASON FINALE',
    };
    const result = buildMasterFilmGrammarPlan(project, options);

    expect(result.styleId).toBe('hype-trailer');
    expect(result.techniques).toContain(
      '4-phase acceleration curve (Atmosphere → Riser → Climax → Drop)',
    );

    const freezeZoom = result.plan.ops.find(
      (op) => op.op === 'add_motion' && op.templateId === 'freeze-zoom-callout',
    );
    expect(freezeZoom).toBeDefined();
  });

  it('handles empty media bins honestly with a readable question', () => {
    const emptyProject = makeProject({ media: [] });
    const result = buildMasterFilmGrammarPlan(emptyProject, { styleId: 'viral-beat-sync' });
    expect(result.stats.totalCuts).toBe(0);
    expect(result.plan.questions?.length).toBeGreaterThan(0);
  });

  it('runMasterAutoEdit falls back to local grammar when offline or dual-engine is selected without key', async () => {
    const project = makeProject();
    const result = await runMasterAutoEdit(project, {
      styleId: 'viral-beat-sync',
      targetDurationSec: 10,
    });
    expect(result.engineUsed).toBe('local-grammar');
    expect(result.plan.ops.length).toBeGreaterThan(0);
  });
});
