import { describe, expect, it } from 'vitest';
import { blendCompositeOperation, CanvasFrameRenderer, panBlurAmount, renderFrame } from '../render/compositor';
import { createClip, createProject } from '../project';
import { DEFAULT_TRACKS } from '../types';
import type { Clip, Project } from '../types';
import type { FrameSize, FrameSource } from '../renderer';
import { DEFAULT_CAPTION_STYLE, DEFAULT_TEXT_STYLE } from '../project';
import { IDENTITY_EFFECT, type TransitionEffect } from '../transitions';
import {
  DEFAULT_FRAME,
  FakeCanvasContext,
  FramesByClip,
  RecordingFrameSource,
  RecordingMotionDrawer,
  TEST_MEDIA,
  TRACK_IDS,
} from './testUtils';
import { hashPixels, installPixelScratchFactory, PixelCanvasContext, pixelAt, TestFrame } from './pixelCanvas';

const renderer = new CanvasFrameRenderer();

function projectWith(clips: Clip[], settings: FrameSize = DEFAULT_FRAME): Project {
  const project = createProject({
    name: 'Render fixture',
    settings: { width: settings.width, height: settings.height },
    tracks: DEFAULT_TRACKS.map((track) => ({ ...track })),
    media: [{ ...TEST_MEDIA }],
    clips,
  });
  // createProject normalises tiny sizes up to its 16px floor; pixel tests need
  // the authoring resolution to match the render size they ask for.
  project.settings.width = settings.width;
  project.settings.height = settings.height;
  return project;
}

function textClip(overrides: Partial<Clip> = {}): Clip {
  return createClip({
    id: 'clip-title',
    trackId: TRACK_IDS.overlay,
    kind: 'text',
    start: 0,
    duration: 3,
    text: { text: 'HELLO WORLD', fontSize: 96 },
    ...overrides,
  });
}

function captionClip(overrides: Partial<Clip> = {}): Clip {
  return createClip({
    id: 'clip-caption',
    trackId: TRACK_IDS.caption,
    kind: 'caption',
    start: 0,
    duration: 4,
    caption: {
      style: { ...DEFAULT_CAPTION_STYLE },
      cues: [
        {
          start: 0.5,
          end: 3,
          text: 'ONE TWO',
          words: [
            { start: 0.5, end: 1.5, text: 'ONE' },
            { start: 1.5, end: 2.5, text: 'TWO' },
          ],
        },
      ],
    },
    ...overrides,
  });
}

function videoClip(overrides: Partial<Clip> = {}): Clip {
  const clip = createClip({
    id: 'clip-video',
    trackId: TRACK_IDS.video,
    kind: 'video',
    mediaId: TEST_MEDIA.id,
    start: 0,
    duration: 6,
  });
  // `createClip` in project.ts does not carry the extended per-clip fields yet,
  // so pixel fixtures attach them after construction.
  const extended: Partial<Clip> = {};
  if (overrides.mask) extended.mask = overrides.mask;
  if (overrides.chroma) extended.chroma = overrides.chroma;
  if (overrides.blend) extended.blend = overrides.blend;
  if (overrides.grade) extended.grade = overrides.grade;
  if (overrides.effects) extended.effects = overrides.effects;
  if (overrides.speedRamp) extended.speedRamp = overrides.speedRamp;
  return { ...clip, ...overrides, ...extended };
}

function render(
  project: Project,
  time: number,
  options: { source?: RecordingFrameSource; showGuides?: boolean; size?: FrameSize } = {},
) {
  const ctx = new FakeCanvasContext();
  const source = options.source ?? new RecordingFrameSource();
  const motion = new RecordingMotionDrawer();
  renderer.render(ctx.asCtx(), {
    project,
    time,
    size: options.size ?? DEFAULT_FRAME,
    source,
    motion,
    showGuides: options.showGuides,
  });
  return { ctx, source, motion };
}

describe('layer order and timing', () => {
  it('draws tracks bottom-to-top: video, overlay text, captions', () => {
    const project = projectWith([videoClip(), textClip(), captionClip()]);
    const { ctx } = render(project, 1);
    expect(renderer.activeClips(project, 1).map((clip) => clip.id)).toEqual([
      'clip-video',
      'clip-title',
      'clip-caption',
    ]);
    const imageIndex = ctx.firstOpIndex('drawImage');
    const textOps = ctx.opsOfType('fillText');
    expect(imageIndex).toBeGreaterThan(-1);
    // title (96px) is drawn before the caption (64px)
    expect(textOps[0].state.font).toContain('96px');
    expect(textOps[textOps.length - 1].state.font).toContain('64px');
  });

  it('fills the project background first', () => {
    const project = projectWith([videoClip()]);
    const { ctx } = render(project, 2);
    expect(ctx.ops[0].op).toBe('fillRect');
    expect(ctx.ops[0].args).toEqual([0, 0, 1080, 1920]);
  });

  it('skips hidden tracks but keeps muted ones visible', () => {
    const muted = projectWith([videoClip()]);
    muted.tracks = muted.tracks.map((track) =>
      track.id === TRACK_IDS.video ? { ...track, muted: true } : track,
    );
    expect(render(muted, 1).ctx.firstOpIndex('drawImage')).toBeGreaterThan(-1);

    const hidden = projectWith([videoClip()]);
    hidden.tracks = hidden.tracks.map((track) =>
      track.id === TRACK_IDS.video ? { ...track, hidden: true } : track,
    );
    expect(render(hidden, 1).ctx.firstOpIndex('drawImage')).toBe(-1);
  });

  it('does not render audio clips', () => {
    const project = projectWith([
      createClip({ id: 'clip-audio', trackId: TRACK_IDS.audio, kind: 'audio', mediaId: TEST_MEDIA.id, duration: 6 }),
    ]);
    const { ctx } = render(project, 1);
    expect(ctx.opsOfType('drawImage')).toHaveLength(0);
  });
});

describe('media compositing', () => {
  it('cover-fits a 16:9 source into a 9:16 frame', () => {
    const { ctx } = render(projectWith([videoClip()]), 2);
    const draw = ctx.opsOfType('drawImage')[0];
    const width = draw.args[3] as number;
    const height = draw.args[4] as number;
    expect(width).toBeCloseTo((1920 * 1920) / 1080, 2);
    expect(height).toBeCloseTo(1920, 2);
  });

  it('passes the correct source time for speed and in-point', () => {
    const clip = videoClip({ in: 2, speed: 2 });
    const { source } = render(projectWith([clip]), 1.5);
    expect(source.calls[0].sourceTime).toBeCloseTo(2 + 1.5 * 2, 6);
  });

  it('applies opacity and fades', () => {
    const faded = videoClip({ opacity: 0.8, fadeIn: 1 });
    const draw = render(projectWith([faded]), 0.5).ctx.opsOfType('drawImage')[0];
    expect(draw.state.globalAlpha).toBeCloseTo(0.4, 5);

    const fadingOut = videoClip({ opacity: 0.8, fadeOut: 1 });
    const outDraw = render(projectWith([fadingOut]), 5.5).ctx.opsOfType('drawImage')[0];
    expect(outDraw.state.globalAlpha).toBeCloseTo(0.4, 5);
  });

  it('applies a colour filter only when the clip has colour adjustment', () => {
    const neutral = videoClip();
    expect(render(projectWith([neutral]), 1).ctx.opsOfType('drawImage')[0].state.filter).toBe('none');

    const graded = videoClip({ color: { brightness: 1.2, contrast: 0.9, saturation: 1.5 } });
    const filter = render(projectWith([graded]), 1).ctx.opsOfType('drawImage')[0].state.filter;
    expect(filter).toContain('brightness(1.2)');
    expect(filter).toContain('saturate(1.5)');
  });

  it('does not throw when the source has no frame yet', () => {
    const { ctx } = render(projectWith([videoClip()]), 1, { source: new RecordingFrameSource(null) });
    expect(ctx.opsOfType('drawImage')).toHaveLength(0);
    expect(ctx.opsOfType('fillRect').length).toBeGreaterThan(0);
  });
});

describe('transitions', () => {
  it('clips a wipe to the revealed region', () => {
    const clip = videoClip({ transitionIn: { type: 'wipe-right', duration: 1 } });
    const { ctx } = render(projectWith([clip]), 0.5);
    const rect = ctx.opsOfType('rect')[0];
    expect(rect.args).toEqual([0, 0, 540, 1920]);
    expect(ctx.opsOfType('clip')).toHaveLength(1);
  });

  it('fades the clip in and out', () => {
    const clip = videoClip({ transitionIn: { type: 'fade', duration: 1 } });
    expect(render(projectWith([clip]), 0.5).ctx.opsOfType('drawImage')[0].state.globalAlpha).toBeCloseTo(0.5, 5);

    const out = videoClip({ transitionOut: { type: 'fade', duration: 1 } });
    expect(render(projectWith([out]), 5.5).ctx.opsOfType('drawImage')[0].state.globalAlpha).toBeCloseTo(0.5, 5);
  });

  it('zooms the media during a zoom-in transition', () => {
    const clip = videoClip({ transitionIn: { type: 'zoom-in', duration: 1 } });
    const { ctx } = render(projectWith([clip]), 0.5);
    const scaleOp = ctx.opsOfType('scale')[0];
    expect(scaleOp.args[0] as number).toBeCloseTo(1.175, 2);
  });
});

describe('text clips', () => {
  it('renders uppercase multi-line text with the text style font', () => {
    const clip = textClip({
      text: { ...DEFAULT_TEXT_STYLE, text: 'line one\nline two', fontSize: 80, uppercase: true },
    });
    const { ctx } = render(projectWith([clip]), 1);
    const texts = ctx.opsOfType('fillText').map((op) => op.args[0]);
    expect(texts).toEqual(['LINE ONE', 'LINE TWO']);
    expect(ctx.opsOfType('fillText')[0].state.font).toContain('80px');
  });

  it('draws a background box when the style has one', () => {
    const clip = textClip({ text: { ...DEFAULT_TEXT_STYLE, text: 'Boxed', background: '#080808' } });
    const { ctx } = render(projectWith([clip]), 1);
    const box = ctx.ops.filter((op) => op.op === 'fillRect' && op.state.fillStyle === '#080808');
    expect(box).toHaveLength(1);
  });

  it('animates font size with keyframes', () => {
    const clip = textClip({
      keyframes: { fontSize: [{ t: 0, v: 40 }, { t: 2, v: 120 }] },
    });
    expect(render(projectWith([clip]), 1).ctx.opsOfType('fillText')[0].state.font).toContain('80px');
  });

  it('skips empty text', () => {
    const clip = textClip({ text: { ...DEFAULT_TEXT_STYLE, text: '   ' } });
    expect(render(projectWith([clip]), 1).ctx.opsOfType('fillText')).toHaveLength(0);
  });
});

describe('caption clips', () => {
  it('highlights the active word', () => {
    const project = projectWith([
      captionClip({
        caption: {
          style: { ...DEFAULT_CAPTION_STYLE, highlightColor: '#e8c07a' },
          cues: [
            {
              start: 0.5,
              end: 3,
              text: 'ONE TWO',
              words: [
                { start: 0.5, end: 1.5, text: 'ONE' },
                { start: 1.5, end: 2.5, text: 'TWO' },
              ],
            },
          ],
        },
      }),
    ]);
    const { ctx } = render(project, 2);
    const one = ctx.opsOfType('fillText').find((op) => op.args[0] === 'ONE');
    const two = ctx.opsOfType('fillText').find((op) => op.args[0] === 'TWO');
    expect(one?.state.fillStyle).toBe('#f2f0ea');
    expect(two?.state.fillStyle).toBe('#e8c07a');
  });

  it('does not draw cues outside their time window', () => {
    const project = projectWith([captionClip()]);
    expect(render(project, 3.5).ctx.opsOfType('fillText')).toHaveLength(0);
  });

  it('draws a caption background when the style has one', () => {
    const project = projectWith([
      captionClip({
        caption: {
          style: { ...DEFAULT_CAPTION_STYLE, background: '#080808' },
          cues: [{ start: 0.5, end: 3, text: 'BOXED' }],
        },
      }),
    ]);
    const { ctx } = render(project, 1);
    expect(ctx.ops.filter((op) => op.op === 'fillRect' && op.state.fillStyle === '#080808')).toHaveLength(1);
  });
});

describe('motion + shapes', () => {
  it('delegates motion clips to the injected MotionDrawer', () => {
    const motionClip = createClip({
      id: 'clip-motion',
      trackId: TRACK_IDS.overlay,
      kind: 'motion',
      start: 3,
      duration: 3,
      motion: { templateId: 'lower-third', params: { text: 'Name' } },
    });
    const { motion } = render(projectWith([motionClip]), 4);
    expect(motion.calls).toEqual([{ templateId: 'lower-third', localTime: 1 }]);
  });

  it('draws shape clips as marked blocks', () => {
    const shape = createClip({
      id: 'clip-shape',
      trackId: TRACK_IDS.overlay,
      kind: 'shape',
      start: 0,
      duration: 2,
    });
    const { ctx } = render(projectWith([shape]), 1);
    expect(ctx.opsOfType('strokeRect')).toHaveLength(1);
  });
});

describe('guides and determinism', () => {
  it('draws safe-zone guides only when asked', () => {
    const project = projectWith([videoClip()]);
    expect(render(project, 1, { showGuides: true }).ctx.opsOfType('strokeRect')).toHaveLength(2);
    expect(render(project, 1, { showGuides: false }).ctx.opsOfType('strokeRect')).toHaveLength(0);
  });

  it('produces identical draw calls for identical input', () => {
    const project = projectWith([videoClip(), textClip(), captionClip()]);
    const first = render(project, 1.25);
    const second = render(project, 1.25);
    expect(JSON.stringify(second.ctx.ops)).toBe(JSON.stringify(first.ctx.ops));
  });

  it('renders a sample project without media or a document', () => {
    const project = createProject({ name: 'Empty', tracks: DEFAULT_TRACKS.map((track) => ({ ...track })) });
    const { ctx } = render(project, 0);
    expect(ctx.ops[0].op).toBe('fillRect');
  });

  it('exposes renderFrame() for simple call sites', () => {
    const project = projectWith([videoClip()]);
    const ctx = new FakeCanvasContext();
    renderFrame(ctx.asCtx(), {
      project,
      time: 1,
      size: DEFAULT_FRAME,
      source: new RecordingFrameSource(),
      motion: new RecordingMotionDrawer(),
    });
    expect(ctx.opsOfType('drawImage')).toHaveLength(1);
  });

  it('ignores invalid frame sizes and times', () => {
    const project = projectWith([videoClip()]);
    const ctx = new FakeCanvasContext();
    renderer.render(ctx.asCtx(), {
      project,
      time: Number.NaN,
      size: DEFAULT_FRAME,
      source: new RecordingFrameSource(),
      motion: new RecordingMotionDrawer(),
    });
    expect(ctx.ops).toHaveLength(0);

    const zero = new FakeCanvasContext();
    renderer.render(zero.asCtx(), {
      project,
      time: 1,
      size: { width: 0, height: 0 },
      source: new RecordingFrameSource(),
      motion: new RecordingMotionDrawer(),
    });
    expect(zero.ops).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// pixel-level checks (a real software canvas, no DOM)
// ---------------------------------------------------------------------------

describe('per-clip pipeline (pixels)', () => {
  it('composites a masked clip over the clip below it', () => {
    const teardown = installPixelScratchFactory();
    try {
      const base = videoClip({ id: 'clip-red', start: 0, duration: 4 });
      const overlay = videoClip({
        id: 'clip-blue',
        trackId: TRACK_IDS.overlay,
        start: 0,
        duration: 4,
        mask: {
          shape: 'ellipse',
          x: 0.5,
          y: 0.5,
          w: 0.5,
          h: 0.5,
          feather: 0,
          roundness: 0,
          rotation: 0,
          angle: 0,
          invert: false,
        },
      });
      const project = projectWith([base, overlay], { width: 4, height: 4 });
      const ctx = new PixelCanvasContext(4, 4);
      const source = new FramesByClip({ 'clip-red': new TestFrame(4, 4, ['#ff0000']), 'clip-blue': new TestFrame(4, 4, ['#0000ff']) });
      renderer.render(ctx as unknown as CanvasRenderingContext2D, {
        project,
        time: 1,
        size: { width: 4, height: 4 },
        source,
        motion: new RecordingMotionDrawer(),
      });
      const centre = pixelAt(ctx, 2, 2);
      const corner = pixelAt(ctx, 0, 0);
      expect(centre.b).toBeGreaterThan(200);
      expect(centre.r).toBeLessThan(40);
      expect(corner.r).toBeGreaterThan(200);
      expect(corner.b).toBeLessThan(40);
    } finally {
      teardown();
    }
  });

  it('keys a green screen so the clip below shows through', () => {
    const teardown = installPixelScratchFactory();
    try {
      const base = videoClip({ id: 'clip-red', start: 0, duration: 4 });
      const overlay = videoClip({
        id: 'clip-green',
        trackId: TRACK_IDS.overlay,
        start: 0,
        duration: 4,
        chroma: {
          enabled: true,
          color: 'green',
          custom: '#00b140',
          tolerance: 0.2,
          softness: 0.2,
          spill: 0.5,
          choke: 0,
        },
      });
      const project = projectWith([base, overlay], { width: 4, height: 4 });
      const ctx = new PixelCanvasContext(4, 4);
      const source = new FramesByClip({ 'clip-red': new TestFrame(4, 4, ['#ff0000']), 'clip-green': new TestFrame(4, 4, ['#00ff00']) });
      renderer.render(ctx as unknown as CanvasRenderingContext2D, {
        project,
        time: 1,
        size: { width: 4, height: 4 },
        source,
        motion: new RecordingMotionDrawer(),
      });
      const centre = pixelAt(ctx, 2, 2);
      expect(centre.r).toBeGreaterThan(200);
      expect(centre.g).toBeLessThan(60);
    } finally {
      teardown();
    }
  });

  it('maps every blend mode onto a composite operation', () => {
    const modes = [
      ['normal', 'source-over'],
      ['multiply', 'multiply'],
      ['screen', 'screen'],
      ['overlay', 'overlay'],
      ['lighten', 'lighten'],
      ['darken', 'darken'],
      ['color-dodge', 'color-dodge'],
      ['soft-light', 'soft-light'],
      ['hard-light', 'hard-light'],
      ['difference', 'difference'],
      ['exclusion', 'exclusion'],
      ['add', 'lighter'],
    ] as const;
    for (const [mode, expected] of modes) {
      expect(blendCompositeOperation(mode), mode).toBe(expected);
    }
    expect(blendCompositeOperation(undefined)).toBe('source-over');
  });

  it('blends a clip with multiply onto the layer below', () => {
    const teardown = installPixelScratchFactory();
    try {
      const base = videoClip({ id: 'clip-red', start: 0, duration: 4 });
      const overlay = videoClip({
        id: 'clip-half',
        trackId: TRACK_IDS.overlay,
        start: 0,
        duration: 4,
        blend: 'multiply',
      });
      const project = projectWith([base, overlay], { width: 4, height: 4 });
      const ctx = new PixelCanvasContext(4, 4);
      const source = new FramesByClip({ 'clip-red': new TestFrame(4, 4, ['#ff0000']), 'clip-half': new TestFrame(4, 4, ['#404040']) });
      renderer.render(ctx as unknown as CanvasRenderingContext2D, {
        project,
        time: 1,
        size: { width: 4, height: 4 },
        source,
        motion: new RecordingMotionDrawer(),
      });
      // multiply: red(255) * grey(64) / 255 = 64
      const centre = pixelAt(ctx, 2, 2);
      expect(centre.r).toBeGreaterThan(50);
      expect(centre.r).toBeLessThan(80);
      expect(centre.g).toBeLessThan(20);
    } finally {
      teardown();
    }
  });

  it('applies the grade and the effect stack on the clip layer', () => {
    const teardown = installPixelScratchFactory();
    try {
      const clip = videoClip({
        id: 'clip-graded',
        start: 0,
        duration: 4,
        grade: { exposure: -1, vignette: 1 },
        effects: [{ id: 'fx-1', effectId: 'scanlines', enabled: true, amount: 1, params: { spacing: 2 } }],
      });
      const project = projectWith([clip], { width: 8, height: 8 });
      const ctx = new PixelCanvasContext(8, 8);
      const source = new FramesByClip({ 'clip-graded': new TestFrame(8, 8, ['#ffffff']) });
      renderer.render(ctx as unknown as CanvasRenderingContext2D, {
        project,
        time: 1,
        size: { width: 8, height: 8 },
        source,
        motion: new RecordingMotionDrawer(),
      });
      // -1 exposure halves the white frame, the vignette darkens the corner further.
      const centre = pixelAt(ctx, 4, 4);
      const corner = pixelAt(ctx, 0, 0);
      expect(centre.r).toBeLessThan(255);
      expect(centre.a).toBe(255);
      expect(corner.r).toBeLessThanOrEqual(centre.r);
    } finally {
      teardown();
    }
  });

  it('samples media through clipSourceTime (speed ramp)', () => {
    // The clip spans the whole timeline so no cross-cut window is involved.
    const clip = videoClip({
      id: 'clip-ramped',
      start: 0,
      duration: 6,
      speedRamp: { points: [{ t: 0, v: 0.5 }, { t: 2, v: 0.5 }, { t: 4, v: 1 }] },
    });
    const source = new RecordingFrameSource();
    render(projectWith([clip]), 4, { source });
    expect(source.calls[0].sourceTime).toBeCloseTo(2.5, 4);
  });

  it('produces identical pixel hashes for identical project + time', () => {
    const teardown = installPixelScratchFactory();
    try {
      const project = projectWith(
        [
          videoClip({
            id: 'clip-a',
            start: 0,
            duration: 4,
            grade: { exposure: 0.3, contrast: 1.2, grain: 0.6, vignette: 0.4 },
            effects: [
              { id: 'fx-grain', effectId: 'grain', enabled: true, amount: 0.5 },
              { id: 'fx-vhs', effectId: 'vhs', enabled: true, amount: 0.6 },
            ],
            mask: {
              shape: 'rect',
              x: 0.5,
              y: 0.5,
              w: 0.8,
              h: 0.8,
              feather: 0.3,
              roundness: 0.2,
              rotation: 12,
              angle: 0,
              invert: false,
            },
          }),
          textClip({ id: 'clip-text', start: 0, duration: 4 }),
        ],
        { width: 16, height: 16 },
      );
      const run = (): string => {
        const ctx = new PixelCanvasContext(16, 16);
        const source = new FramesByClip({ 'clip-a': new TestFrame(16, 16, ['#336699', '#88cc44']) });
        renderer.render(ctx as unknown as CanvasRenderingContext2D, {
          project,
          time: 1.25,
          size: { width: 16, height: 16 },
          source,
          motion: new RecordingMotionDrawer(),
        });
        return hashPixels(ctx);
      };
      const first = run();
      expect(run()).toBe(first);
    } finally {
      teardown();
    }
  });
});

describe('whip-pan pan blur', () => {
  const effect: TransitionEffect = { ...IDENTITY_EFFECT, panBlur: 20 };

  it('gives overlay type 40% of the footage smear so the headline survives the pass', () => {
    const footage = videoClip();
    expect(panBlurAmount(footage, effect)).toBe(20);
    for (const kind of ['motion', 'text', 'caption'] as const) {
      const overlay = createClip({
        id: `clip-${kind}`,
        trackId: kind === 'caption' ? TRACK_IDS.caption : TRACK_IDS.overlay,
        kind,
        start: 0,
        duration: 2,
        ...(kind === 'text' ? { text: { text: 'HELLO', fontSize: 40 } } : {}),
      });
      expect(panBlurAmount(overlay, effect), kind).toBeCloseTo(8, 5);
    }
  });

  it('leaves an untransitioned clip unblurred', () => {
    expect(panBlurAmount(videoClip(), { ...effect, panBlur: 0 })).toBe(0);
    expect(panBlurAmount(videoClip(), { ...effect, panBlur: undefined })).toBe(0);
  });
});

describe('cross-cut transitions (pixels)', () => {
  function transitionProject(size: FrameSize = { width: 72, height: 72 }): Project {
    return projectWith(
      [
        videoClip({ id: 'clip-a', start: 0, duration: 2 }),
        videoClip({ id: 'clip-b', start: 2, duration: 2 }),
      ],
      size,
    );
  }

  function renderPixels(project: Project, time: number, size: FrameSize = { width: 72, height: 72 }) {
    const ctx = new PixelCanvasContext(size.width, size.height);
    const source = new FramesByClip({
      'clip-a': new TestFrame(size.width, size.height, ['#ff0000']),
      'clip-b': new TestFrame(size.width, size.height, ['#0000ff']),
    });
    renderer.render(ctx as unknown as CanvasRenderingContext2D, {
      project,
      time,
      size,
      source,
      motion: new RecordingMotionDrawer(),
    });
    return ctx;
  }

  it('cross-dissolves a butt cut at the midpoint instead of hard cutting', () => {
    const ctx = renderPixels(transitionProject(), 2);
    const pixel = pixelAt(ctx, 36, 36);
    // A and B are mixed: red is dimmed, blue has come up, both are visible.
    expect(pixel.r).toBeGreaterThan(45);
    expect(pixel.r).toBeLessThan(90);
    expect(pixel.b).toBeGreaterThan(100);
    expect(pixel.b).toBeLessThan(160);
  });

  it('keeps both clips visible across the whole window', () => {
    const project = transitionProject();
    const before = pixelAt(renderPixels(project, 1.8), 36, 36);
    const after = pixelAt(renderPixels(project, 2.2), 36, 36);
    // A is stronger before the cut, B after it, and both carry some of the other.
    expect(before.r).toBeGreaterThan(before.b);
    expect(after.b).toBeGreaterThan(after.r);
    expect(before.b).toBeGreaterThan(15);
    expect(after.r).toBeGreaterThan(15);
  });

  it('leaves the frame alone outside the transition window', () => {
    const project = transitionProject();
    const early = pixelAt(renderPixels(project, 1.0), 36, 36);
    expect(early.r).toBeGreaterThan(240);
    expect(early.b).toBeLessThan(15);

    const late = pixelAt(renderPixels(project, 2.6), 36, 36);
    expect(late.b).toBeGreaterThan(240);
    expect(late.r).toBeLessThan(15);
  });

  it('uses an explicit transition type when one is set', () => {
    const project = projectWith(
      [
        videoClip({ id: 'clip-a', start: 0, duration: 2, transitionOut: { type: 'wipe-right', duration: 1 } }),
        videoClip({ id: 'clip-b', start: 2, duration: 2 }),
      ],
      { width: 72, height: 72 },
    );
    const ctx = renderPixels(project, 2);
    // At the cut a wipe is half way: the left half shows B, the right half A.
    const left = pixelAt(ctx, 18, 36);
    const right = pixelAt(ctx, 54, 36);
    expect(left.b).toBeGreaterThan(200);
    expect(left.r).toBeLessThan(40);
    expect(right.r).toBeGreaterThan(200);
    expect(right.b).toBeLessThan(40);
  });

  it('freezes the boundary frame of each clip', () => {
    const project = transitionProject();
    const source = new FramesByClip({
      'clip-a': new TestFrame(72, 72, ['#ff0000']),
      'clip-b': new TestFrame(72, 72, ['#0000ff']),
    });
    const ctx = new PixelCanvasContext(72, 72);
    renderer.render(ctx as unknown as CanvasRenderingContext2D, {
      project,
      time: 2.2,
      size: { width: 72, height: 72 },
      source,
      motion: new RecordingMotionDrawer(),
    });
    // A is sampled at the cut (its end, timeline 2) and B at the cut (its head,
    // timeline 2) — never past each other's boundary.
    const times = source.calls.map((call) => call.sourceTime);
    expect(times).toContain(2);
    for (const time of times) expect(time).toBeLessThanOrEqual(2.2);
    expect(times.some((time) => time < 2)).toBe(true);
  });
});
