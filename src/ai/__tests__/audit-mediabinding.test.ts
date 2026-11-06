import { describe, expect, it } from 'vitest';
import { createDefaultProject } from '@/core/project';
import { useEditorStore } from '@/core/store';
import { buildMasterFilmGrammarPlan } from '@/ai/masterEdit';

function projectWithMedia() {
  const project = createDefaultProject('audit2');
  return {
    ...project,
    media: [
      { id: 'm1', kind: 'video' as const, name: 'a', fileName: 'a.mp4', duration: 20, width: 1280, height: 720, fps: 30, hasAudio: true, importedAt: 0, url: 'blob:x' },
    ],
  };
}

describe('audit: clips keep their media binding', () => {
  it('video clips reference an existing media asset', () => {
    useEditorStore.getState().reset(projectWithMedia());
    const built = buildMasterFilmGrammarPlan(useEditorStore.getState().project, { styleId: 'viral-beat-sync' });
    const outcome = useEditorStore.getState().applyEditPlan(built.plan);
    expect(outcome.ok).toBe(true);

    const clips = useEditorStore.getState().project.clips.filter((c) => c.kind === 'video');
    console.log('\nvideo clips:', clips.length, 'with mediaId:', clips.filter((c) => c.mediaId).length);
    expect(clips.length).toBeGreaterThan(0);
    expect(clips.every((c) => typeof c.mediaId === 'string' && c.mediaId.length > 0)).toBe(true);
  });
});
