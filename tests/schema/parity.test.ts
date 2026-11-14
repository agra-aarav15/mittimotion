/**
 * Contract parity test: src/core/schema.ts (zod) vs src/core/types.ts.
 *
 * The zod schemas are the trust boundary for project files and AI output, so
 * this test pins the parts that must never drift:
 *   1. a Project built through the contract factories validates,
 *   2. every TS union member has a zod counterpart (and unknown values are rejected),
 *   3. defaults / normalisation still satisfy the schema,
 *   4. malformed AI plans are rejected with readable paths (and the 200-op cap holds),
 *   5. extValid JSON extraction from chatty model output behaves as documented.
 *
 * It only imports contracts + pure factories: no DOM, no store, no media.
 */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CLIP,
  DEFAULT_SETTINGS,
  DEFAULT_TRACKS,
  type AnimatableProp,
  type CaptionCue,
  type CaptionPresetId,
  type CaptionStyle,
  type Clip,
  type ClipKind,
  type ColorAdjust,
  type EaseName,
  type EditOp,
  type EditPlan,
  type MediaAsset,
  type MediaKind,
  type MotionInstance,
  type Project,
  type TextStyle,
  type Track,
  type TrackKind,
  type Transition,
  type TransitionType,
} from '../../src/core/types';
import {
  clipSchema,
  editPlanSchema,
  extractJsonObject,
  mediaSchema,
  parseEditPlan,
  parseProject,
  projectSchema,
  safeParseProject,
  trackSchema,
} from '../../src/core/schema';
import {
  DEFAULT_CAPTION_STYLE,
  DEFAULT_TEXT_STYLE,
  createClip,
  createDefaultProject,
  createEmptyProject,
  createProject,
  createSampleProject,
  createTrack,
  normaliseSettings,
  serializeProject,
} from '../../src/core/project';

// ---------------------------------------------------------------------------
// exhaustive TS union members (Record makes the compiler fail if one is missed)
// ---------------------------------------------------------------------------

const ALL_TRACK_KINDS: Record<TrackKind, true> = {
  video: true,
  overlay: true,
  audio: true,
  caption: true,
  text: true,
};

const ALL_CLIP_KINDS: Record<ClipKind, true> = {
  video: true,
  image: true,
  audio: true,
  text: true,
  shape: true,
  caption: true,
  motion: true,
};

const ALL_MEDIA_KINDS: Record<MediaKind, true> = { video: true, audio: true, image: true };

const ALL_TRANSITION_TYPES: Record<TransitionType, true> = {
  cut: true,
  fade: true,
  dip: true,
  'wipe-left': true,
  'wipe-right': true,
  'slide-up': true,
  'zoom-in': true,
};

const ALL_EASES: Record<EaseName, true> = {
  linear: true,
  easeIn: true,
  easeOut: true,
  easeInOut: true,
  spring: true,
  hold: true,
};

const ALL_ANIMATABLE_PROPS: Record<AnimatableProp, true> = {
  x: true,
  y: true,
  scale: true,
  rotation: true,
  opacity: true,
  volume: true,
  brightness: true,
  contrast: true,
  saturation: true,
  fontSize: true,
};

const ALL_CAPTION_PRESETS: Record<CaptionPresetId, true> = {
  clean: true,
  bold: true,
  boxed: true,
  karaoke: true,
  minimal: true,
};

const ALL_OP_NAMES: Record<EditOp['op'], true> = {
  add_clip: true,
  update_clip: true,
  remove_clip: true,
  move_clip: true,
  split_clip: true,
  set_transition: true,
  add_motion: true,
  add_captions: true,
  set_audio: true,
  apply_style: true,
  add_track: true,
  set_project_settings: true,
  apply_grade: true,
  add_effect: true,
  remove_effect: true,
  set_mask: true,
  set_chroma: true,
  set_blend: true,
  set_speed_ramp: true,
  add_title: true,
  add_shape: true,
  split_screen: true,
  set_track_audio: true,
  apply_vibe: true,
};

const kinds = <T extends Record<string, true>>(record: T): (keyof T)[] =>
  Object.keys(record) as (keyof T)[];

// ---------------------------------------------------------------------------
// fixtures built from the contract's own defaults
// ---------------------------------------------------------------------------

function fullTextStyle(): TextStyle {
  return {
    text: 'Everything here is being rebuilt.',
    fontFamily: "'Bricolage Grotesque Variable', system-ui, sans-serif",
    fontSize: 96,
    fontWeight: 600,
    align: 'center',
    color: '#f2f0ea',
    lineHeight: 1.08,
    letterSpacing: -1,
    background: null,
    padding: 12,
    shadow: true,
    uppercase: false,
  };
}

function fullCaptionStyle(): CaptionStyle {
  return {
    preset: 'clean',
    fontSize: 64,
    color: '#f2f0ea',
    background: '#080808',
    highlightColor: '#f2f0ea',
    positionY: 0.86,
    uppercase: false,
  };
}

function mediaAsset(overrides: Partial<MediaAsset> = {}): MediaAsset {
  return {
    id: 'media_1',
    kind: 'video',
    name: 'Test clip',
    fileName: 'test-10s.mp4',
    path: 'F:\\Projects\\mittimotion\\tests\\fixtures\\test-10s.mp4',
    duration: 10,
    width: 1280,
    height: 720,
    fps: 30,
    videoCodec: 'h264',
    audioCodec: 'aac',
    hasAudio: true,
    sampleRate: 48_000,
    channels: 2,
    peaks: [0, 0.25, 1, 0.5],
    thumbnailDataUrl: 'data:image/png;base64,AAAA',
    importedAt: 1_700_000_000_000,
    ...overrides,
  };
}

/** A project that uses every part of the model at least once. */
function kitchenSinkProject(): Project {
  const overlayTrack = DEFAULT_TRACKS.find((t) => t.kind === 'overlay')!;
  const videoTrack = DEFAULT_TRACKS.find((t) => t.kind === 'video')!;
  const audioTrack = DEFAULT_TRACKS.find((t) => t.kind === 'audio')!;
  const captionTrack = DEFAULT_TRACKS.find((t) => t.kind === 'caption')!;
  const textTrack = createTrack('text');

  const base = createProject({
    name: 'Parity — kitchen sink',
    tracks: [...DEFAULT_TRACKS.map((t) => ({ ...t })), textTrack],
    media: [
      mediaAsset(),
      mediaAsset({ id: 'media_img', kind: 'image', name: 'Still', fileName: 'test-image.png', duration: 1 }),
      mediaAsset({ id: 'media_wav', kind: 'audio', name: 'Tone', fileName: 'test-audio.wav', duration: 5 }),
    ],
    markers: [{ id: 'marker_1', time: 1.5, label: 'beat' }],
    meta: { sample: true, nested: { anything: [1, 'two', false] } },
  });

  const clips: Clip[] = [
    createClip({ trackId: videoTrack.id, kind: 'video', mediaId: 'media_1', start: 0, duration: 4 }),
    createClip({ trackId: videoTrack.id, kind: 'image', mediaId: 'media_img', start: 4, duration: 2 }),
    createClip({ trackId: audioTrack.id, kind: 'audio', mediaId: 'media_wav', start: 0, duration: 5 }),
    createClip({ trackId: overlayTrack.id, kind: 'text', start: 0.5, duration: 3, text: fullTextStyle() }),
    createClip({ trackId: overlayTrack.id, kind: 'shape', start: 1, duration: 2 }),
    createClip({
      trackId: captionTrack.id,
      kind: 'caption',
      start: 0,
      duration: 4,
      caption: {
        cues: [
          {
            start: 0.25,
            end: 1.5,
            text: 'No accounts.',
            words: [
              { start: 0.25, end: 0.6, text: 'No' },
              { start: 0.6, end: 1.5, text: 'accounts.' },
            ],
          },
        ],
        style: fullCaptionStyle(),
      },
    }),
    createClip({
      trackId: textTrack.id,
      kind: 'motion',
      start: 2,
      duration: 3,
      motion: {
        templateId: 'kinetic-title',
        params: { text: 'Rebuilt', count: 2, staggered: true },
        in: 'easeOut',
        out: 'easeInOut',
        style: { accent: '#f2f0ea', weight: 600 },
      },
    }),
    createClip({
      trackId: overlayTrack.id,
      kind: 'text',
      start: 6,
      duration: 2,
      // colour, fades, transitions and keyframes on every animatable prop
      color: { brightness: 1.1, contrast: 1.05, saturation: 0.9 },
      opacity: 0.8,
      volume: 0.5,
      muted: false,
      fadeIn: 0.3,
      fadeOut: 0.4,
      transitionIn: { type: 'fade', duration: 0.4 },
      transitionOut: { type: 'zoom-in', duration: 0.25 },
      keyframes: Object.fromEntries(
        kinds(ALL_ANIMATABLE_PROPS).map((prop) => [
          prop,
          [
            { t: 0, v: 0, ease: 'easeOut' as EaseName },
            { t: 1, v: 1, ease: 'hold' as EaseName },
          ],
        ]),
      ),
    }),
  ];

  return { ...base, clips };
}

// ---------------------------------------------------------------------------
// 1. Projects built from the contract defaults validate
// ---------------------------------------------------------------------------

describe('projectSchema accepts the contract model', () => {
  it('accepts an empty project and a default project', () => {
    expect(safeParseProject(createEmptyProject())).toMatchObject({ ok: true });
    const result = safeParseProject(createDefaultProject('Parity'));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.project.tracks).toHaveLength(DEFAULT_TRACKS.length);
  });

  it('accepts the sample project (text/shape/caption clips with keyframes)', () => {
    const sample = createSampleProject();
    const parsed = parseProject(sample);
    expect(parsed.clips).toHaveLength(sample.clips.length);
    expect(parsed.meta).toMatchObject({ sample: true });
  });

  it('accepts a kitchen-sink project covering every clip kind, transition and animatable prop', () => {
    const project = kitchenSinkProject();
    const parsed = parseProject(project);
    expect(parsed.clips).toHaveLength(project.clips.length);
    // JSON round-trip through the schema preserves structure (serialize -> parse -> deep equal)
    const roundTripped = parseProject(JSON.parse(serializeProject(project)));
    expect(JSON.stringify(roundTripped)).toBe(JSON.stringify(project));
  });

  it('rejects schemaVersion != 2 (v1 projects must go through migration, not this schema)', () => {
    const project = { ...createDefaultProject(), schemaVersion: 1 } as unknown;
    expect(projectSchema.safeParse(project).success).toBe(false);
    expect(safeParseProject(project).ok).toBe(false);
  });

  it('strips unknown keys instead of failing (documented repair behaviour)', () => {
    const project = { ...createDefaultProject(), rogue: { injected: true } } as unknown as Project;
    const parsed = parseProject(project);
    expect('rogue' in parsed).toBe(false);
  });

  it('reports readable issue paths for malformed projects (<= 20 issues)', () => {
    const bad = {
      ...createDefaultProject(),
      settings: { ...DEFAULT_SETTINGS, width: -100 },
      clips: [createClip({ trackId: 'video', kind: 'video' })],
    };
    bad.clips[0].duration = 0;
    const result = safeParseProject(bad);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.length).toBeGreaterThan(0);
      expect(result.issues.length).toBeLessThanOrEqual(20);
      expect(result.issues.join('\n')).toMatch(/settings\.width/);
      expect(result.issues.join('\n')).toMatch(/clips\.0\.duration/);
    }
  });
});

// ---------------------------------------------------------------------------
// 2. TS unions have zod counterparts
// ---------------------------------------------------------------------------

describe('track schema parity', () => {
  it('accepts every TrackKind and rejects unknown kinds', () => {
    for (const kind of kinds(ALL_TRACK_KINDS)) {
      const track: Track = createTrack(kind);
      expect(trackSchema.safeParse(track).success, `track kind ${kind}`).toBe(true);
    }
    // createTrack always sets `kind` from its argument, so force the invalid value explicitly.
    expect(trackSchema.safeParse({ ...createTrack('video'), kind: 'subtitle' }).success).toBe(false);
  });

  it('rejects non-positive heights and empty ids', () => {
    expect(trackSchema.safeParse({ ...createTrack('video'), height: 0 }).success).toBe(false);
    expect(trackSchema.safeParse({ ...createTrack('video'), height: -10 }).success).toBe(false);
    expect(trackSchema.safeParse({ ...createTrack('video'), id: '' }).success).toBe(false);
  });
});

describe('clip schema parity', () => {
  it('accepts every ClipKind and rejects unknown kinds', () => {
    for (const kind of kinds(ALL_CLIP_KINDS)) {
      const clip = createClip({ trackId: 'track_any', kind, start: 0, duration: 1 });
      expect(clipSchema.safeParse(clip).success, `clip kind ${kind}`).toBe(true);
    }
    const bogus = { ...createClip({ trackId: 't', kind: 'video' }), kind: 'gif' };
    expect(clipSchema.safeParse(bogus).success).toBe(false);
  });

  it('accepts every TransitionType on both edges and rejects bad durations/types', () => {
    for (const type of kinds(ALL_TRANSITION_TYPES)) {
      const transition: Transition = { type, duration: 0.4 };
      const clip: Clip = createClip({ trackId: 't', kind: 'video', transitionIn: transition, transitionOut: transition });
      expect(clipSchema.safeParse(clip).success, `transition ${type}`).toBe(true);
    }
    expect(
      clipSchema.safeParse({
        ...createClip({ trackId: 't', kind: 'video' }),
        transitionIn: { type: 'fade', duration: 0 },
      }).success,
    ).toBe(false);
    expect(
      clipSchema.safeParse({
        ...createClip({ trackId: 't', kind: 'video' }),
        transitionIn: { type: 'spin', duration: 0.2 },
      }).success,
      'spin is a contract transition now',
    ).toBe(true);
    expect(
      clipSchema.safeParse({
        ...createClip({ trackId: 't', kind: 'video' }),
        transitionIn: { type: 'not-a-transition', duration: 0.4 },
      }).success,
    ).toBe(false);
  });

  it('accepts every ease in keyframes and rejects unknown eases', () => {
    for (const ease of kinds(ALL_EASES)) {
      const clip = createClip({ trackId: 't', kind: 'text', keyframes: { opacity: [{ t: 0, v: 0, ease }] } });
      expect(clipSchema.safeParse(clip).success, `ease ${ease}`).toBe(true);
    }
    expect(
      clipSchema.safeParse({
        ...createClip({ trackId: 't', kind: 'text' }),
        keyframes: { opacity: [{ t: 0, v: 0, ease: 'bounce' }] },
      }).success,
    ).toBe(false);
  });

  it('accepts all keyframed props used by the renderer', () => {
    const clip = createClip({
      trackId: 't',
      kind: 'text',
      keyframes: Object.fromEntries(kinds(ALL_ANIMATABLE_PROPS).map((prop) => [prop, [{ t: 0, v: 0 }]])),
    });
    expect(clipSchema.safeParse(clip).success).toBe(true);
  });

  it('known parity gap (documented): zod does not restrict keyframe property names', () => {
    // types.ts limits keys to AnimatableProp; schema.ts uses z.record(...) so an
    // AI plan could smuggle an unknown key. Harmless (ignored at render) but
    // recorded here so the gap is visible rather than assumed.
    const clip = {
      ...createClip({ trackId: 't', kind: 'text' }),
      keyframes: { notAProp: [{ t: 0, v: 1 }] },
    };
    expect(clipSchema.safeParse(clip).success).toBe(true);
  });

  it('accepts every caption preset and rejects unknown presets', () => {
    for (const preset of kinds(ALL_CAPTION_PRESETS)) {
      const clip = createClip({
        trackId: 't',
        kind: 'caption',
        start: 0,
        duration: 2,
        caption: { cues: [], style: { ...fullCaptionStyle(), preset } },
      });
      expect(clipSchema.safeParse(clip).success, `preset ${preset}`).toBe(true);
    }
    const bogus = {
      ...createClip({ trackId: 't', kind: 'caption' }),
      caption: { cues: [], style: { ...fullCaptionStyle(), preset: 'kinetic' } },
    };
    expect(clipSchema.safeParse(bogus).success).toBe(false);
  });

  it('validates text styles (align enum, positive fontSize, nullable background)', () => {
    const clean = createClip({ trackId: 't', kind: 'text', text: fullTextStyle() });
    expect(clipSchema.safeParse(clean).success).toBe(true);

    const badAlign = { ...clean, text: { ...fullTextStyle(), align: 'justify' } };
    expect(clipSchema.safeParse(badAlign).success).toBe(false);

    const badSize = { ...clean, text: { ...fullTextStyle(), fontSize: 0 } };
    expect(clipSchema.safeParse(badSize).success).toBe(false);

    const badBackground = { ...clean, text: { ...fullTextStyle(), background: 42 } };
    expect(clipSchema.safeParse(badBackground).success).toBe(false);

    const nullBackground = { ...clean, text: { ...fullTextStyle(), background: null } };
    expect(clipSchema.safeParse(nullBackground).success).toBe(true);
  });

  it('validates motion instances (template id required, params primitive-only)', () => {
    const valid: MotionInstance = {
      templateId: 'lower-third',
      params: { name: 'Aarav', duration: 2.5, uppercase: false },
      in: 'easeOut',
      out: 'easeIn',
    };
    expect(clipSchema.safeParse(createClip({ trackId: 't', kind: 'motion', motion: valid })).success).toBe(true);

    const objectParam = { ...valid, params: { nested: { no: true } } };
    expect(
      clipSchema.safeParse({ ...createClip({ trackId: 't', kind: 'motion' }), motion: objectParam }).success,
    ).toBe(false);

    const nullParam = { ...valid, params: { maybe: null } };
    expect(
      clipSchema.safeParse({ ...createClip({ trackId: 't', kind: 'motion' }), motion: nullParam }).success,
    ).toBe(false);

    const missingTemplate = { ...valid, templateId: undefined };
    expect(
      clipSchema.safeParse({ ...createClip({ trackId: 't', kind: 'motion' }), motion: missingTemplate }).success,
    ).toBe(false);
  });

  it('rejects negative start / in, zero duration and zero speed', () => {
    const clip = createClip({ trackId: 't', kind: 'video' });
    for (const patch of [{ start: -1 }, { in: -1 }, { duration: 0 }, { duration: -2 }, { speed: 0 }]) {
      expect(clipSchema.safeParse({ ...clip, ...patch }).success, JSON.stringify(patch)).toBe(false);
    }
  });

  it('accepts a colour adjust on a clip and rejects missing channels', () => {
    const color: ColorAdjust = { brightness: 1, contrast: 1, saturation: 1 };
    expect(clipSchema.safeParse(createClip({ trackId: 't', kind: 'video', color })).success).toBe(true);
    expect(
      clipSchema.safeParse({ ...createClip({ trackId: 't', kind: 'video' }), color: { brightness: 1 } }).success,
    ).toBe(false);
  });
});

describe('media schema parity', () => {
  it('accepts every MediaKind with minimal and full assets', () => {
    for (const kind of kinds(ALL_MEDIA_KINDS)) {
      const minimal: MediaAsset = {
        id: `media_${kind}`,
        kind,
        name: 'Fixture',
        fileName: 'fixture.bin',
        duration: 1,
        importedAt: 0,
      };
      expect(mediaSchema.safeParse(minimal).success, `media kind ${kind}`).toBe(true);
      expect(mediaSchema.safeParse(mediaAsset({ kind })).success, `full media kind ${kind}`).toBe(true);
    }
    expect(mediaSchema.safeParse({ ...mediaAsset(), kind: 'subtitle' }).success).toBe(false);
  });

  it('requires importedAt and rejects negative durations', () => {
    const { importedAt: _dropped, ...withoutImportedAt } = mediaAsset();
    expect(mediaSchema.safeParse(withoutImportedAt).success).toBe(false);
    expect(mediaSchema.safeParse(mediaAsset({ duration: -1 })).success).toBe(false);
  });
});

describe('defaults are schema-valid', () => {
  it('DEFAULT_SETTINGS and normalised settings validate', () => {
    const settings = { ...DEFAULT_SETTINGS };
    expect(projectSchema.shape.settings.safeParse(settings).success).toBe(true);
    // normaliseSettings clamps absurd input into the schema's bounds
    expect(projectSchema.shape.settings.safeParse(normaliseSettings({ width: 1, height: -5, fps: 0 })).success).toBe(
      true,
    );
  });

  it('DEFAULT_TRACKS all validate', () => {
    for (const track of DEFAULT_TRACKS) expect(trackSchema.safeParse(track).success).toBe(true);
  });

  it('DEFAULT_TEXT_STYLE / DEFAULT_CAPTION_STYLE validate inside a clip', () => {
    const textClip = createClip({ trackId: 't', kind: 'text', text: { ...DEFAULT_TEXT_STYLE } });
    const captionClip = createClip({
      trackId: 't',
      kind: 'caption',
      caption: { cues: [], style: { ...DEFAULT_CAPTION_STYLE } },
    });
    expect(clipSchema.safeParse(textClip).success).toBe(true);
    expect(clipSchema.safeParse(captionClip).success).toBe(true);
  });

  it('DEFAULT_CLIP merge via createClip validates for every kind', () => {
    for (const kind of kinds(ALL_CLIP_KINDS)) {
      const clip = { ...createClip({ trackId: 't', kind }), ...DEFAULT_CLIP };
      expect(clipSchema.safeParse(clip).success, `defaults + ${kind}`).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// 3. AI edit-plan validation (the untrusted trust boundary)
// ---------------------------------------------------------------------------

function validPlanWithEveryOp(): EditPlan {
  const ops: EditOp[] = [
    {
      op: 'add_clip',
      trackId: 'video',
      kind: 'video',
      mediaId: 'media_1',
      start: 0,
      duration: 2,
      in: 0.5,
      speed: 1,
      label: 'Opening',
      transitionIn: { type: 'fade', duration: 0.3 },
    },
    { op: 'update_clip', clipId: 'clip_1', props: { opacity: 0.5, label: 'Renamed' } },
    { op: 'remove_clip', clipId: 'clip_2' },
    { op: 'move_clip', clipId: 'clip_3', start: 1.5, trackId: 'overlay' },
    { op: 'split_clip', clipId: 'clip_4', at: 1.25 },
    { op: 'set_transition', clipId: 'clip_5', edge: 'in', transition: { type: 'dip', duration: 0.2 } },
    { op: 'set_transition', clipId: 'clip_6', edge: 'out', transition: null },
    {
      op: 'add_motion',
      templateId: 'kinetic-title',
      start: 0,
      duration: 3,
      params: { text: 'Rebuilt', count: 2, staggered: true },
      trackId: 'text',
    },
    {
      op: 'add_captions',
      cues: [
        {
          start: 0,
          end: 1,
          text: 'No cloud.',
          words: [{ start: 0, end: 0.5, text: 'No' }],
        },
      ],
      style: { preset: 'bold', fontSize: 48 },
    },
    { op: 'set_audio', clipId: 'clip_7', volume: 0.4, muted: false },
    { op: 'apply_style', styleId: 'clean', options: { font: 'Bricolage' } },
    { op: 'add_track', kind: 'text', name: 'Titles' },
    { op: 'set_project_settings', settings: { width: 1080, height: 1920, fps: 30 } },
    {
      op: 'apply_grade',
      clipId: 'clip_7',
      grade: {
        temperature: 0.25,
        contrast: 1.15,
        lift: { r: 1.05, g: 1, b: 0.95 },
        vignette: 0.2,
        look: 'teal-ember',
      },
      merge: true,
    },
    { op: 'add_effect', clipId: 'clip_7', effectId: 'grain', amount: 0.35, params: { size: 1.2 } },
    { op: 'remove_effect', clipId: 'clip_7', effectId: 'glitch' },
    {
      op: 'set_mask',
      clipId: 'clip_7',
      mask: {
        shape: 'ellipse',
        x: 0.5,
        y: 0.5,
        w: 0.6,
        h: 0.6,
        feather: 0.2,
        roundness: 0,
        rotation: 0,
        angle: 0,
        invert: false,
      },
    },
    {
      op: 'set_chroma',
      clipId: 'clip_7',
      chroma: { enabled: true, color: 'green', custom: '#00ff00', tolerance: 0.4, softness: 0.2, spill: 0.3, choke: 0.1 },
    },
    { op: 'set_blend', clipId: 'clip_7', blend: 'screen' },
    {
      op: 'set_speed_ramp',
      clipId: 'clip_7',
      points: [
        { t: 0, v: 0.5 },
        { t: 2, v: 2, ease: 'easeInOut' },
      ],
    },
    { op: 'add_title', titleId: 'bold-slam', start: 0, duration: 3, text: 'WE BUILD IN PUBLIC' },
    {
      op: 'add_shape',
      shape: { kind: 'progress', fill: '#45c8de', progress: 0.6 },
      start: 0,
      duration: 3,
      label: 'Progress bar',
    },
    { op: 'split_screen', layoutId: 'side-by-side', clipIds: ['clip_7', 'clip_8'] },
    { op: 'set_track_audio', trackId: 'audio', audio: { volume: 0.8, duck: true, duckAmount: 0.7 } },
    { op: 'apply_vibe', vibeId: 'dreamy-travel-film', options: { intensity: 0.8, targetDurationSec: 30 } },
  ];
  return {
    planVersion: 1,
    summary: 'One operation of each kind.',
    questions: ['Should the captions be burned in?'],
    warnings: ['No provider key was used to generate this plan.'],
    ops,
  };
}

describe('parseEditPlan: valid plans', () => {
  it('accepts a plan containing every EditOp variant', () => {
    const plan = validPlanWithEveryOp();
    const result = parseEditPlan(plan);
    expect(result.ok).toBe(true);
    if (result.ok) {
      const typed: EditPlan = result.plan;
      expect(typed.planVersion).toBe(1);
      expect(typed.ops).toHaveLength(25);
      expect(new Set(typed.ops.map((op) => op.op))).toEqual(new Set(kinds(ALL_OP_NAMES)));
    }
  });

  it('accepts a minimal plan (summary + one op, no optional fields)', () => {
    expect(parseEditPlan({ planVersion: 1, summary: 'ok', ops: [{ op: 'remove_clip', clipId: 'x' }] })).toMatchObject(
      { ok: true },
    );
  });

  it('accepts add_clip text/motion partials (partial update of defaults)', () => {
    const result = parseEditPlan({
      planVersion: 1,
      summary: 'partials',
      ops: [
        { op: 'add_clip', trackId: 'overlay', kind: 'text', start: 0, duration: 2, text: { text: 'Hi' } },
        { op: 'add_clip', trackId: 'overlay', kind: 'motion', start: 0, duration: 2, motion: { templateId: 'end-card' } },
      ],
    });
    expect(result.ok).toBe(true);
  });

  it('enforces the 200-op cap at the boundary (200 ok, 201 rejected)', () => {
    const make = (count: number) => ({
      planVersion: 1,
      summary: 'cap',
      ops: Array.from({ length: count }, (_, i) => ({ op: 'remove_clip', clipId: `clip_${i}` })),
    });
    expect(parseEditPlan(make(200)).ok).toBe(true);
    expect(parseEditPlan(make(201)).ok).toBe(false);
  });
});

describe('parseEditPlan: malformed AI output is rejected', () => {
  const cases: Array<[string, unknown]> = [
    ['null response', null],
    ['empty object', {}],
    ['array instead of plan', []],
    ['wrong planVersion', { planVersion: 2, summary: 'x', ops: [] }],
    ['missing summary', { planVersion: 1, ops: [] }],
    ['ops not an array', { planVersion: 1, summary: 'x', ops: 'later' }],
    ['null op entry', { planVersion: 1, summary: 'x', ops: [null] }],
    ['unknown op name', { planVersion: 1, summary: 'x', ops: [{ op: 'delete_everything' }] }],
    [
      'add_clip negative start',
      { planVersion: 1, summary: 'x', ops: [{ op: 'add_clip', trackId: 'video', kind: 'video', start: -1, duration: 2 }] },
    ],
    [
      'add_clip zero duration',
      { planVersion: 1, summary: 'x', ops: [{ op: 'add_clip', trackId: 'video', kind: 'video', start: 0, duration: 0 }] },
    ],
    [
      'add_clip invalid kind',
      { planVersion: 1, summary: 'x', ops: [{ op: 'add_clip', trackId: 'video', kind: 'gif', start: 0, duration: 2 }] },
    ],
    [
      'add_clip negative speed',
      { planVersion: 1, summary: 'x', ops: [{ op: 'add_clip', trackId: 'video', kind: 'video', start: 0, duration: 2, speed: -1 }] },
    ],
    [
      'add_clip transition zero duration',
      {
        planVersion: 1,
        summary: 'x',
        ops: [
          { op: 'add_clip', trackId: 'video', kind: 'video', start: 0, duration: 2, transitionIn: { type: 'fade', duration: 0 } },
        ],
      },
    ],
    [
      'add_clip non-primitive motion param',
      {
        planVersion: 1,
        summary: 'x',
        ops: [
          {
            op: 'add_clip',
            trackId: 'overlay',
            kind: 'motion',
            start: 0,
            duration: 2,
            motion: { templateId: 'end-card', params: { nested: { a: 1 } } },
          },
        ],
      },
    ],
    ['update_clip props is an array', { planVersion: 1, summary: 'x', ops: [{ op: 'update_clip', clipId: 'c', props: [] }] }],
    ['move_clip string start', { planVersion: 1, summary: 'x', ops: [{ op: 'move_clip', clipId: 'c', start: 'later' }] }],
    ['split_clip missing at', { planVersion: 1, summary: 'x', ops: [{ op: 'split_clip', clipId: 'c' }] }],
    [
      'set_transition bad edge',
      { planVersion: 1, summary: 'x', ops: [{ op: 'set_transition', clipId: 'c', edge: 'middle', transition: null }] },
    ],
    ['add_motion zero duration', { planVersion: 1, summary: 'x', ops: [{ op: 'add_motion', templateId: 't', start: 0, duration: 0 }] }],
    [
      'add_captions cue missing text',
      { planVersion: 1, summary: 'x', ops: [{ op: 'add_captions', cues: [{ start: 0, end: 1 }] }] },
    ],
    ['set_audio volume string', { planVersion: 1, summary: 'x', ops: [{ op: 'set_audio', clipId: 'c', volume: 'loud' }] }],
    ['apply_style missing styleId', { planVersion: 1, summary: 'x', ops: [{ op: 'apply_style' }] }],
    ['add_track invalid kind', { planVersion: 1, summary: 'x', ops: [{ op: 'add_track', kind: 'subtitle' }] }],
    [
      'set_project_settings negative width',
      { planVersion: 1, summary: 'x', ops: [{ op: 'set_project_settings', settings: { width: -100 } }] },
    ],
    ['add_clip NaN start', { planVersion: 1, summary: 'x', ops: [{ op: 'add_clip', trackId: 'v', kind: 'video', start: NaN, duration: 2 }] }],
    ['questions not an array', { planVersion: 1, summary: 'x', questions: 'why?', ops: [] }],
    ['warnings not an array', { planVersion: 1, summary: 'x', warnings: [1, 2], ops: [] }],
  ];

  it.each(cases)('rejects %s', (_label, value) => {
    const result = parseEditPlan(value);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(Array.isArray(result.issues)).toBe(true);
      expect(result.issues.length).toBeGreaterThan(0);
      expect(result.issues.length).toBeLessThanOrEqual(20);
      for (const issue of result.issues) expect(typeof issue).toBe('string');
    }
  });

  it('reports a readable path for the failing op field', () => {
    const result = parseEditPlan({
      planVersion: 1,
      summary: 'x',
      ops: [{ op: 'add_clip', trackId: 'video', kind: 'video', start: -1, duration: 2 }],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues.join('\n')).toMatch(/ops\.0\.start/);
  });

  it('editPlanSchema is exported for direct use and matches parseEditPlan', () => {
    expect(editPlanSchema.safeParse(validPlanWithEveryOp()).success).toBe(true);
    expect(editPlanSchema.safeParse({ planVersion: 3, summary: '', ops: [] }).success).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 4. extractJsonObject: chatty model output handling
// ---------------------------------------------------------------------------

describe('extractJsonObject', () => {
  const plan = { planVersion: 1, summary: 'cut', ops: [] };

  it('parses a plain JSON object', () => {
    expect(extractJsonObject(JSON.stringify(plan))).toEqual(plan);
  });

  it('strips ```json fences', () => {
    expect(extractJsonObject('```json\n' + JSON.stringify(plan) + '\n```')).toEqual(plan);
    expect(extractJsonObject('```\n' + JSON.stringify(plan) + '\n```')).toEqual(plan);
  });

  it('extracts the object out of surrounding prose', () => {
    expect(extractJsonObject(`Sure — here is the plan:\n${JSON.stringify(plan)}\nLet me know!`)).toEqual(plan);
    expect(extractJsonObject(`\`\`\`json\n${JSON.stringify(plan)}\n\`\`\`\nThat should do it.`)).toEqual(plan);
  });

  it('handles nested objects and braces inside strings', () => {
    const nested = { planVersion: 1, summary: 'a { b }', ops: [{ op: 'add_captions', cues: [] }] };
    expect(extractJsonObject(JSON.stringify(nested))).toEqual(nested);
    expect(extractJsonObject(`plan: ${JSON.stringify(nested)} end`)).toEqual(nested);
  });

  it('returns null for output with no parseable object', () => {
    expect(extractJsonObject('')).toBeNull();
    expect(extractJsonObject('I cannot help with that.')).toBeNull();
    expect(extractJsonObject('{ broken json ')).toBeNull();
    expect(extractJsonObject('{"a": 1} then { curly braces }')).toBeNull();
  });

  it('documents quirk: a bare JSON array is returned unchanged (direct-parse path)', () => {
    expect(extractJsonObject('[1, 2, 3]')).toEqual([1, 2, 3]);
  });

  it('feeds parseEditPlan end-to-end from fenced output', () => {
    const fenced = '```json\n' + JSON.stringify(validPlanWithEveryOp()) + '\n```';
    const extracted = extractJsonObject(fenced);
    expect(extracted).not.toBeNull();
    expect(parseEditPlan(extracted).ok).toBe(true);
  });
});
