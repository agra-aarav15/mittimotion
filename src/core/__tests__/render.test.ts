import { describe, expect, it } from 'vitest';
import { CanvasFrameRenderer, renderFrame } from '../render/compositor';
import { createClip, createProject } from '../project';
import { DEFAULT_TRACKS } from '../types';
import type { Clip, Project } from '../types';
import type { FrameSize, FrameSource } from '../renderer';
import { DEFAULT_CAPTION_STYLE, DEFAULT_TEXT_STYLE } from '../project';
import {
  DEFAULT_FRAME,
  FakeCanvasContext,
  RecordingFrameSource,
  RecordingMotionDrawer,
  TEST_MEDIA,
  TRACK_IDS,
} from './testUtils';

const renderer = new CanvasFrameRenderer();

function projectWith(clips: Clip[], settings: FrameSize = DEFAULT_FRAME): Project {
  return createProject({
    name: 'Render fixture',
    settings: { width: settings.width, height: settings.height },
    tracks: DEFAULT_TRACKS.map((track) => ({ ...track })),
    media: [{ ...TEST_MEDIA }],
    clips,
  });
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
  return createClip({
    id: 'clip-video',
    trackId: TRACK_IDS.video,
    kind: 'video',
    mediaId: TEST_MEDIA.id,
    start: 0,
    duration: 6,
    ...overrides,
  });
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
