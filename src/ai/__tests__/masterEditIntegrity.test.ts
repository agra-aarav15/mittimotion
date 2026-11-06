import { describe, expect, it } from 'vitest';
import { createDefaultProject, createClip } from '@/core/project';
import { validatePlanAgainstProject } from '@/ai/planValidate';
import { buildMasterFilmGrammarPlan } from '@/ai/masterEdit';

function seededProject() {
  const project = createDefaultProject('audit');
  const video = project.tracks.find((t) => t.kind === 'video')!;
  const audio = project.tracks.find((t) => t.kind === 'audio')!;
  const media = [
    { id: 'm1', kind: 'video' as const, name: 'a.mp4', fileName: 'a.mp4', duration: 20, width: 1080, height: 1920, fps: 30, hasAudio: true, importedAt: 0 },
    { id: 'm2', kind: 'video' as const, name: 'b.mp4', fileName: 'b.mp4', duration: 20, width: 1080, height: 1920, fps: 30, hasAudio: true, importedAt: 0 },
    { id: 'mus', kind: 'audio' as const, name: 'bed.wav', fileName: 'bed.wav', duration: 40, width: 0, height: 0, fps: 0, hasAudio: true, importedAt: 0 },
  ];
  void video; void audio;
  return { ...project, media } as typeof project;
}

describe('audit: master plan survives validation', () => {
  for (const styleId of ['viral-beat-sync', 'cinematic-documentary', 'talking-head-jump', 'hype-trailer'] as const) {
    it(`style ${styleId} keeps its styling ops`, () => {
      const project = seededProject();
      const built = buildMasterFilmGrammarPlan(project, { styleId });
      const plan = built.plan;
      const updates = plan.ops.filter((o) => o.op === 'update_clip');
      const result = validatePlanAgainstProject(plan, { project });
      const keptUpdates = result.plan.ops.filter((o) => o.op === 'update_clip');

      console.log(
        `\n[${styleId}] total=${plan.ops.length} updates=${updates.length} kept=${keptUpdates.length}`,
      );
      for (const w of result.warnings.filter((x) => x.includes('update_clip')).slice(0, 3)) {
        console.log(`   warning: ${w}`);
      }
      expect(updates.length).toBeGreaterThan(0);
      expect(keptUpdates.length).toBe(updates.length);
    });
  }
});

describe('audit: styling reaches the real project through the store', () => {
  it('documentary applies push-in keyframes and music ducking', async () => {
    const { useEditorStore } = await import('@/core/store');
    useEditorStore.getState().reset(seededProject());
    const built = buildMasterFilmGrammarPlan(useEditorStore.getState().project, {
      styleId: 'cinematic-documentary',
    });
    const outcome = useEditorStore.getState().applyEditPlan(built.plan);
    expect(outcome.ok).toBe(true);

    const clips = useEditorStore.getState().project.clips;
    const pushed = clips.filter((c) => c.keyframes?.scale && c.keyframes.scale.length > 1);
    expect(pushed.length, 'clips must carry push-in keyframes').toBeGreaterThan(0);

    const bed = clips.find((c) => c.kind === 'audio');
    expect(bed, 'a soundtrack bed must exist').toBeTruthy();
    expect(bed!.volume).toBeLessThan(0.5);
    expect(bed!.fadeIn).toBeGreaterThan(0);
  });

  it('talking head alternates punch-in scale and edge fades', async () => {
    const { useEditorStore } = await import('@/core/store');
    useEditorStore.getState().reset(seededProject());
    const built = buildMasterFilmGrammarPlan(useEditorStore.getState().project, {
      styleId: 'talking-head-jump',
    });
    const outcome = useEditorStore.getState().applyEditPlan(built.plan);
    expect(outcome.ok).toBe(true);

    const clips = useEditorStore.getState().project.clips.filter((c) => c.kind === 'video');
    expect(clips.some((c) => c.transform.scale > 1.1), 'a tight angle must exist').toBe(true);
    expect(clips.every((c) => c.fadeIn === 0.04), 'anti-pop fades must apply').toBe(true);
  });

  it('every cut keeps a binding to a real media asset', async () => {
    const { useEditorStore } = await import('@/core/store');
    useEditorStore.getState().reset(seededProject());
    const built = buildMasterFilmGrammarPlan(useEditorStore.getState().project, {
      styleId: 'viral-beat-sync',
    });
    useEditorStore.getState().applyEditPlan(built.plan);

    const state = useEditorStore.getState();
    const mediaIds = new Set(state.project.media.map((m) => m.id));
    const videoClips = state.project.clips.filter((c) => c.kind === 'video');
    expect(videoClips.length).toBeGreaterThan(0);
    expect(videoClips.every((c) => c.mediaId && mediaIds.has(c.mediaId))).toBe(true);
  });
});
