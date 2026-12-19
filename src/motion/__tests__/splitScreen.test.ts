import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_CLIP, type Clip, type MotionInstance, type Project } from '@/core/types';
import { createClip, createDefaultProject } from '@/core/project';
import { renderFrame } from '@/core/render/compositor';
import type { FrameSource } from '@/core/renderer';
import type { MotionSize } from '@/motion/types';
import { motionDrawer } from '@/motion/drawer';
import { motionRegistry } from '@/motion/registry';
import { TEST_MEDIA, RecordingFrameSource } from '@/core/__tests__/testUtils';
import {
  PixelCanvasContext,
  hashPixels,
  installPixelScratchFactory,
  pixelAt,
  TestFrame,
} from '@/core/__tests__/pixelCanvas';
import {
  SPLIT_SCREEN_PRESETS,
  buildSplitScreenInstance,
  captionWordTimes,
  resetSplitScreenWarnings,
  splitScreen,
  splitScreenLayout,
  splitScreenPresetFor,
  splitScreenWarnedSizes,
  type SplitScreenWord,
} from '../templates/split-screen';

const SIZE = { width: 960, height: 540 };

const WORDS: SplitScreenWord[] = [
  { start: 0, word: 'So' },
  { start: 1.2, word: 'retention' },
  { start: 2.5, word: 'holds' },
  { start: 3.9, word: 'at' },
  { start: 4.6, word: 'sixty' },
  { start: 5.1, word: 'eight' },
];

function splitInstance(overrides: Parameters<typeof buildSplitScreenInstance>[0] = {}): MotionInstance {
  return buildSplitScreenInstance({
    words: WORDS,
    visualAt: 'word#2',
    captionAt: 'retention',
    scrim: false,
    ...overrides,
  });
}

describe('split-screen geometry', () => {
  it('defines a 16:9 and a 9:16 preset, all sizes in one place', () => {
    expect(Object.keys(SPLIT_SCREEN_PRESETS)).toEqual(['16x9', '9x16']);
    expect(SPLIT_SCREEN_PRESETS['16x9'].width).toBe(1920);
    expect(SPLIT_SCREEN_PRESETS['16x9'].height).toBe(1080);
    expect(SPLIT_SCREEN_PRESETS['9x16'].width).toBe(1080);
    expect(SPLIT_SCREEN_PRESETS['9x16'].height).toBe(1920);
    expect(splitScreenPresetFor({ width: 1920, height: 1080 })).toBe('16x9');
    expect(splitScreenPresetFor({ width: 1280, height: 720 })).toBe('16x9');
    // a portrait export with the 9:16 aspect picks 9x16 silently
    expect(splitScreenPresetFor({ width: 1080, height: 1920 })).toBe('9x16');
    expect(splitScreenPresetFor({ width: 608, height: 1080 })).toBe('9x16');
  });

  it('warns once and falls back to 16:9 for a size with no preset', () => {
    resetSplitScreenWarnings();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const layout = splitScreenLayout({ width: 1080, height: 1080 });
      expect(layout.presetId).toBe('16x9');
      expect(layout.fallback).toBe(true);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).toContain('1080x1080');
      expect(String(warn.mock.calls[0][0])).toContain('falling back');
      expect(splitScreenWarnedSizes()).toEqual(['1080x1080']);
      // 4:3 sits 0.444 in aspect away from 16:9: past the tolerance, so it warns
      expect(splitScreenLayout({ width: 1440, height: 1080 }).fallback).toBe(true);
      expect(warn).toHaveBeenCalledTimes(2);
      // the square output warns once even when asked again
      expect(splitScreenLayout({ width: 1080, height: 1080 }).fallback).toBe(true);
      expect(warn).toHaveBeenCalledTimes(2);
      // the 9:16 export is a real preset now, so it does not warn
      const portrait = splitScreenLayout({ width: 1080, height: 1920 });
      expect(portrait.presetId).toBe('9x16');
      expect(portrait.fallback).toBe(false);
      expect(warn).toHaveBeenCalledTimes(2);
    } finally {
      warn.mockRestore();
    }
  });

  it('solves the eye line with the reference video_top = eyeAnchor - eye_y rule', () => {
    const layout = splitScreenLayout({ width: 1920, height: 1080 }, { eyeY: 280 });
    expect(layout.eyeLineY).toBe(690);
    expect(layout.speakerVideoTop).toBe(410);
    // eyes land eyeLead below the seam, whatever the measured eye position is
    expect(layout.speakerVideoTop + 280).toBe(layout.eyeLineY);
    expect(layout.eyeLineY - layout.seamY).toBe(150);
    const taller = splitScreenLayout({ width: 1920, height: 1080 }, { eyeY: 400 });
    expect(taller.speakerVideoTop + 400).toBe(690);
  });

  it('fills the top half with the card and never crosses the seam', () => {
    const layout = splitScreenLayout({ width: 1920, height: 1080 });
    expect(layout.card.x).toBeGreaterThan(0);
    expect(layout.card.x * 2 + layout.card.width).toBeCloseTo(layout.width, 6);
    // the card spans most of its own half...
    expect(layout.card.height).toBeGreaterThan(layout.seamY * 0.6);
    expect(layout.card.height).toBeLessThan(layout.seamY);
    // ...and ends above the seam, clear of the pill
    const pillTop = layout.seamY - layout.captionBand.height / 2;
    expect(layout.card.y + layout.card.height).toBeLessThanOrEqual(pillTop);
    expect(layout.card.y).toBeGreaterThanOrEqual(0);
    // 16:9 stays a symmetric band: equal air above the card and below it to the pill
    expect(layout.card.y).toBeCloseTo(layout.seamY - (layout.card.y + layout.card.height), 6);
  });

  it('solves the 9:16 seam and eye line to the agreed vertical numbers', () => {
    const portrait = { width: 1080, height: 1920 };
    const layout = splitScreenLayout(portrait);
    expect(layout.presetId).toBe('9x16');
    expect(layout.fallback).toBe(false);
    expect(layout.seamY).toBe(960);
    expect(layout.eyeLineY).toBe(1044.375);
    // speakerVideoTop = eyeAnchor - eyeY, with eyeAnchor the eye line: the frame
    // top moves up by exactly the measured eye position, so the eyes stay put
    const preset = SPLIT_SCREEN_PRESETS['9x16'];
    expect(layout.speakerVideoTop + preset.defaultEyeY * layout.heightScale).toBe(layout.eyeLineY);
    expect(layout.speakerVideoTop).toBe(822.75);
    expect(splitScreenLayout(portrait, { eyeY: 400 }).speakerVideoTop + 400).toBe(1044.375);
    // the speaker window is the whole bottom half, still clear of the card
    expect(layout.speaker).toEqual({ x: 0, y: 960, width: 1080, height: 960 });
    expect(layout.eyeLineY - layout.seamY).toBeCloseTo(84.375, 6);
    expect(layout.card.y + layout.card.height).toBeLessThan(layout.seamY - layout.captionBand.height / 2);
  });

  it('scales every size with the output height in portrait', () => {
    const full = splitScreenLayout({ width: 1080, height: 1920 });
    const half = splitScreenLayout({ width: 540, height: 960 });
    expect(half.presetId).toBe('9x16');
    expect(half.scale).toBeCloseTo(0.5, 6);
    expect(half.seamY).toBe(480);
    expect(half.eyeLineY).toBeCloseTo(522.1875, 6);
    expect(half.card).toEqual({
      x: full.card.x / 2,
      y: full.card.y / 2,
      width: full.card.width / 2,
      height: full.card.height / 2,
    });
  });

  it('scales every size with the output width in landscape', () => {
    const full = splitScreenLayout({ width: 1920, height: 1080 });
    const half = splitScreenLayout({ width: 960, height: 540 });
    expect(half.scale).toBeCloseTo(0.5, 6);
    expect(half.seamY).toBe(full.seamY / 2);
    expect(half.card).toEqual({
      x: full.card.x / 2,
      y: full.card.y / 2,
      width: full.card.width / 2,
      height: full.card.height / 2,
    });
    expect(half.captionBand.y).toBe(full.captionBand.y / 2);
    expect(half.captionBand.height).toBe(full.captionBand.height / 2);
    expect(half.eyeLineRatio).toBeCloseTo(full.eyeLineRatio, 6);
  });
});

describe('split-screen word anchors', () => {
  it('resolves the card and caption cues against the transcript', () => {
    const instance = splitInstance();
    expect(instance.templateId).toBe('split-screen');
    expect(instance.params.visualAt).toBe(1.2);
    expect(instance.params.captionAt).toBe(1.2);
  });

  it('accepts offsets, ordinals and numeric seconds', () => {
    expect(splitInstance({ visualAt: 'word#2+0.4' }).params.visualAt).toBe(1.6);
    expect(splitInstance({ visualAt: 2.25 }).params.visualAt).toBe(2.25);
    expect(splitInstance({ captionAt: 'holds+0.15' }).params.captionAt).toBe(2.65);
    expect(splitInstance({ visualAt: 'word#99' }).params.visualAt).toBe(0);
  });

  it('computes per-word caption reveal times from the matched words', () => {
    expect(captionWordTimes('retention holds', WORDS, 1.2)).toEqual([0, 1.3]);
    expect(captionWordTimes('at sixty eight', WORDS, 3.9)).toEqual([0, 0.7, 1.2]);
    // a word the transcript does not contain still gets a deterministic stagger
    expect(captionWordTimes('unknown token', [], 0)).toEqual([0, 0.2]);
  });

  it('stores the reveal times on the instance for the drawer', () => {
    const instance = splitInstance({ caption: 'retention holds' });
    expect(instance.params.__captionTimes).toBe('0,1.3');
  });
});

describe('split-screen rendering', () => {
  it('registers beside the other templates', () => {
    const template = motionRegistry.get('split-screen');
    expect(template?.category).toBe('overlay');
    expect(template?.params.some((param) => param.key === 'caption')).toBe(true);
  });

  it('draws the card and seam pill but leaves the speaker window clear', () => {
    const ctx = new PixelCanvasContext(SIZE.width, SIZE.height);
    const instance = splitInstance() as MotionInstance;
    // the compositor puts the origin at the frame centre before calling the drawer
    ctx.translate(SIZE.width / 2, SIZE.height / 2);
    motionDrawer.draw(ctx as unknown as CanvasRenderingContext2D, instance, 3, SIZE);

    const card = pixelAt(ctx, 480, 120);
    expect(card.a).toBeGreaterThan(200);
    expect(card.r).toBeGreaterThan(200); // ivory card

    const pill = pixelAt(ctx, 480, 270);
    expect(pill.a).toBeGreaterThan(200);
    // The seam caption is warm accent furniture, not a charcoal UI slab.
    // #ff6a1a over the stage: full red, mid green, near-zero blue.
    expect(pill.r).toBeGreaterThan(200);
    expect(pill.g).toBeGreaterThan(60);
    expect(pill.g).toBeLessThan(170);
    expect(pill.b).toBeLessThan(90);

    const speaker = pixelAt(ctx, 480, 480);
    expect(speaker.a).toBe(0);
  });
});

/** A meeting: the speaker footage on the video track, the graphic above it. */
function meetingProject(instance: MotionInstance, size: MotionSize = SIZE): Project {
  const project = createDefaultProject('Test meeting');
  project.settings.width = size.width;
  project.settings.height = size.height;
  project.media = [{ ...TEST_MEDIA, width: size.width, height: size.height }];
  project.clips = [
    createClip({
      id: 'speaker',
      trackId: 'video',
      kind: 'video',
      mediaId: TEST_MEDIA.id,
      start: 0,
      duration: 6,
    }),
    {
      ...DEFAULT_CLIP,
      id: 'split',
      trackId: 'overlay',
      kind: 'motion',
      motion: instance,
      start: 0,
      duration: 6,
      label: 'Split screen',
    },
  ];
  return project;
}

function render(
  project: Project,
  size: MotionSize,
  time: number,
  source: FrameSource = new RecordingFrameSource(px(sourceFrame())),
): PixelCanvasContext {
  const ctx = new PixelCanvasContext(size.width, size.height);
  renderFrame(ctx as unknown as CanvasRenderingContext2D, {
    project,
    time,
    size,
    source,
    motion: motionDrawer,
    showGuides: false,
  });
  return ctx;
}

describe('split-screen through the compositor', () => {
  it('renders the card on the compositor before and during the cue', () => {
    const teardown = installPixelScratchFactory();
    try {
      const project = meetingProject(splitInstance(), SIZE);
      const video = new VideoFrameSource(30);
      // visualAt and captionAt both resolve to the word "retention" at 1.2 s
      const early = render(project, SIZE, 0.4, video);
      const late = render(project, SIZE, 3.5, video);
      // the card carries the speaker's footage (blue centre column), not a mock
      expect(pixelAt(late, 480, 120).a).toBeGreaterThan(200);
      expect(pixelAt(late, 480, 120).b).toBeGreaterThan(pixelAt(late, 480, 120).r);
      // before the cue the card is not there yet: the same footage shows through
      // un-carded, so the point holds footage at both times but differs
      expect(pixelAt(early, 480, 120).b).toBeGreaterThan(pixelAt(early, 480, 120).r);
      expect(hashPixels(late)).not.toBe(hashPixels(early));
      // and the render is a pure function of (project, time, source frame)
      expect(hashPixels(render(project, SIZE, 3.5, video))).toBe(hashPixels(late));
    } finally {
      teardown();
    }
  });

  it('feeds a real video clip into the card, and the card frames change over time', () => {
    const teardown = installPixelScratchFactory();
    try {
      const project = meetingProject(splitInstance(), SIZE);
      // A 30 fps test video: one frame per frame number, so a card that really
      // shows the clip must follow the decoded frames rather than repeat a mock.
      const video = new VideoFrameSource(30);
      const card = splitScreenLayout(SIZE).card;
      const cardMid = Math.round(card.y + card.height / 2);
      const frames = [1.5, 2.5, 3.5, 4.5].map((time) => render(project, SIZE, time, video));

      // the compositor asked for the video clip at each timeline time
      for (const time of [1.5, 2.5, 3.5, 4.5]) {
        expect(video.calls.some((call) => call.clipId === 'speaker' && call.sourceTime === time)).toBe(true);
      }
      // every frame in the card differs from the one before it
      for (let index = 1; index < frames.length; index += 1) {
        const previous = pixelAt(frames[index - 1], 480, cardMid);
        const current = pixelAt(frames[index], 480, cardMid);
        expect(current.a).toBe(255);
        expect(current).not.toEqual(previous);
      }
      // re-rendering the same time reproduces the same card exactly
      expect(hashPixels(render(project, SIZE, 3.5, video))).toBe(hashPixels(frames[2]));
    } finally {
      teardown();
    }
  });

  it('resolves word anchors from the project transcript on the real render path', () => {
    const teardown = installPixelScratchFactory();
    try {
      // Raw template params, as the Motion panel and inspector create them:
      // visualAt/captionAt stay strings until the draw path resolves them.
      const params: Record<string, string | number | boolean> = {};
      for (const param of splitScreen.params) params[param.key] = param.default;
      params.visualAt = 'word#2';
      params.captionAt = 'retention';
      params.caption = 'retention holds';
      params.scrim = false;
      const rawInstance: MotionInstance = {
        templateId: 'split-screen',
        params,
        in: 'easeOut',
        out: 'easeIn',
      };
      const project = createDefaultProject('Word anchor render');
      project.settings.width = SIZE.width;
      project.settings.height = SIZE.height;
      project.media = [{ ...TEST_MEDIA, width: SIZE.width, height: SIZE.height }];
      project.clips = [
        createClip({
          id: 'speaker',
          trackId: 'video',
          kind: 'video',
          mediaId: TEST_MEDIA.id,
          start: 0,
          duration: 6,
        }),
        createClip({
          id: 'captions',
          trackId: 'caption',
          kind: 'caption',
          start: 0,
          duration: 6,
          caption: {
            cues: [
              {
                start: 0,
                end: 6,
                text: WORDS.map((word) => word.word).join(' '),
                words: WORDS.map((word) => ({
                  start: word.start,
                  end: word.start + 0.3,
                  text: word.word,
                })),
              },
            ],
          },
        }),
        {
          ...DEFAULT_CLIP,
          id: 'split',
          trackId: 'overlay',
          kind: 'motion',
          motion: rawInstance,
          start: 0,
          duration: 6,
          label: 'Split screen',
        },
      ];
      const video = new VideoFrameSource(30);
      const bare: Project = { ...project, clips: project.clips.filter((clip) => clip.id !== 'split') };
      const seam = Math.round(splitScreenLayout(SIZE).seamY);
      const before = render(project, SIZE, 0.4, video);
      const beforeBare = render(bare, SIZE, 0.4, video);
      const during = render(project, SIZE, 3.5, video);
      const duringBare = render(bare, SIZE, 3.5, video);
      // before the anchored cues (word#2 / "retention" at 1.2 s) the graphic
      // has not drawn anything yet: the frame matches the bare timeline
      expect(hashPixels(before)).toBe(hashPixels(beforeBare));
      // after the anchors resolve, the graphic draws and its ink caption pill
      // sits on the seam
      expect(hashPixels(during)).not.toBe(hashPixels(duringBare));
      let darkest = 255;
      for (let x = 320; x <= 640; x += 8) {
        const pixel = pixelAt(during, x, seam);
        if (pixel.a > 200) darkest = Math.min(darkest, pixel.r);
      }
      expect(darkest).toBeLessThan(60);
    } finally {
      teardown();
    }
  });

  it('resolves word anchors in clip-local time for a split clip that starts at 4s', () => {
    const teardown = installPixelScratchFactory();
    try {
      const params: Record<string, string | number | boolean> = {};
      for (const param of splitScreen.params) params[param.key] = param.default;
      params.visualAt = 'word#2';
      params.captionAt = 'retention';
      params.caption = 'retention holds';
      params.scrim = false;
      const rawInstance: MotionInstance = {
        templateId: 'split-screen',
        params,
        in: 'easeOut',
        out: 'easeIn',
      };
      const project = createDefaultProject('Shifted word anchor');
      project.settings.width = SIZE.width;
      project.settings.height = SIZE.height;
      project.media = [{ ...TEST_MEDIA, width: SIZE.width, height: SIZE.height }];
      // Timeline-absolute words: word#2 starts 0.42s into the 4s clip.
      const shiftedWords = [
        { start: 4.0, word: 'So' },
        { start: 4.42, word: 'retention' },
        { start: 4.9, word: 'holds' },
      ];
      project.clips = [
        createClip({
          id: 'speaker',
          trackId: 'video',
          kind: 'video',
          mediaId: TEST_MEDIA.id,
          start: 0,
          duration: 8,
        }),
        createClip({
          id: 'captions',
          trackId: 'caption',
          kind: 'caption',
          start: 4,
          duration: 4,
          caption: {
            cues: [
              {
                start: 4,
                end: 8,
                text: shiftedWords.map((word) => word.word).join(' '),
                words: shiftedWords.map((word) => ({
                  start: word.start,
                  end: word.start + 0.3,
                  text: word.word,
                })),
              },
            ],
          },
        }),
        {
          ...DEFAULT_CLIP,
          id: 'split',
          trackId: 'overlay',
          kind: 'motion',
          motion: rawInstance,
          start: 4,
          duration: 4,
          label: 'Split screen',
        },
      ];
      const video = new VideoFrameSource(30);
      const bare: Project = { ...project, clips: project.clips.filter((clip) => clip.id !== 'split') };
      // Timeline 4.1s is local 0.1s, before word#2 (local 0.42s).
      const before = render(project, SIZE, 4.1, video);
      const beforeBare = render(bare, SIZE, 4.1, video);
      expect(hashPixels(before)).toBe(hashPixels(beforeBare));
      // Timeline 4.8s is local 0.8s, after word#2 (local 0.42s).
      const during = render(project, SIZE, 4.8, video);
      const duringBare = render(bare, SIZE, 4.8, video);
      expect(hashPixels(during)).not.toBe(hashPixels(duringBare));
      const seam = Math.round(splitScreenLayout(SIZE).seamY);
      let darkest = 255;
      for (let x = 320; x <= 640; x += 8) {
        const pixel = pixelAt(during, x, seam);
        if (pixel.a > 200) darkest = Math.min(darkest, pixel.r);
      }
      expect(darkest).toBeLessThan(60);
    } finally {
      teardown();
    }
  });
});

/** The 9:16 output: the preset's own size, so nothing is cover-fitted twice. */
const PORTRAIT = { width: 1080, height: 1920 };

describe('split-screen 9:16', () => {
  it('builds the instance at 9:16 and renders the real clip into the card', { timeout: 120_000 }, () => {
    const teardown = installPixelScratchFactory();
    try {
      // the same builder call as 16:9: the preset follows the output size
      const instance = buildSplitScreenInstance({
        words: WORDS,
        visualAt: 'word#2',
        captionAt: 'retention',
        kind: 'slide',
      });
      const project = meetingProject(instance, PORTRAIT);
      const layout = splitScreenLayout(PORTRAIT);
      expect(layout.presetId).toBe('9x16');
      expect(layout.seamY).toBe(960);
      expect(layout.eyeLineY).toBe(1044.375);
      // the real test clip, decoded frame by frame
      const video = new VideoFrameSource(30);
      const frames = [1.5, 2.5, 3.5].map((time) => render(project, PORTRAIT, time, video));

      // the compositor asked for the underlying video clip at each time
      for (const time of [1.5, 2.5, 3.5]) {
        expect(video.calls.some((call) => call.clipId === 'speaker' && call.sourceTime === time)).toBe(true);
      }

      // the card's pixels change from frame to frame
      const card = layout.card;
      expect(card.y + card.height).toBeLessThan(layout.seamY);
      const probes = [
        { x: Math.round(card.x + card.width / 2), y: Math.round(card.y + card.height * 0.25) },
        { x: Math.round(card.x + card.width * 0.25), y: Math.round(card.y + card.height * 0.75) },
      ];
      const signatures = frames.map((frame) =>
        probes.map((probe) => pixelAt(frame, probe.x, probe.y)).map((pixel) => `${pixel.r},${pixel.g},${pixel.b},${pixel.a}`).join('|'),
      );
      expect(new Set(signatures).size).toBe(3);
      for (const frame of frames) {
        for (const probe of probes) expect(pixelAt(frame, probe.x, probe.y).a).toBe(255);
      }
      const cardHashes = frames.map((frame) => hashPixels(frame));
      expect(new Set(cardHashes).size).toBe(3);
      // and re-rendering a time reproduces that frame exactly
      expect(hashPixels(render(project, PORTRAIT, 3.5, video))).toBe(cardHashes[2]);

      // the speaker window below the seam stays clear: the same clip, rendered
      // without the graphic, is bit-for-bit what shows under the card
      const speakerOnly = { ...project, clips: project.clips.filter((entry) => entry.kind !== 'motion') };
      const bare = render(speakerOnly, PORTRAIT, 3.5, new VideoFrameSource(30));
      for (const y of [1000, 1300, 1600, 1900]) {
        for (const x of [120, 540, 960]) {
          const under = pixelAt(frames[2], x, y);
          // no white card, no ink pill, no alpha hole over the window
          expect(under.a).toBe(255);
          expect(under.r + under.g + under.b).toBeLessThan(600);
        }
      }
      // the window is the clip and only the clip: the template's default speaker
      // dim is a per-clip grade the compositor runs on the clip's own layer, so it
      // is measured with the dim off, where the two renders must match exactly
      const clear = buildSplitScreenInstance({
        words: WORDS,
        visualAt: 'word#2',
        captionAt: 'retention',
        kind: 'slide',
        scrim: false,
      });
      const undimmed = render(meetingProject(clear, PORTRAIT), PORTRAIT, 3.5, new VideoFrameSource(30));
      for (const y of [1000, 1300, 1600, 1900]) {
        for (const x of [120, 540, 960]) {
          expect(pixelAt(undimmed, x, y)).toEqual(pixelAt(bare, x, y));
        }
      }
      // the pill is the only thing on the seam, and it sits on the seam
      expect(pixelAt(frames[2], 540, Math.round(layout.seamY)).a).toBeGreaterThan(200);
    } finally {
      teardown();
    }
  });
});

/** A small portrait source frame with real pixels: red edges, a blue centre column. */
function sourceFrame(): TestFrame {
  return new TestFrame(180, 320, ['#c81e1e', '#1e64c8', '#c81e1e']);
}

/** Cast a test frame to the drawable type the renderer accepts. */
function px(frame: TestFrame): CanvasImageSource {
  return frame as unknown as CanvasImageSource;
}

/**
 * A decoded video, in test form: one distinctive frame per frame number of a
 * `fps` clip, so asking for a later source time yields visibly different pixels.
 * Red edges and a blue centre column, like `sourceFrame`, with the centre
 * column's blue stepped by the frame number.
 */
class VideoFrameSource implements FrameSource {
  readonly calls: Array<{ clipId: string; sourceTime: number }> = [];

  constructor(private readonly fps: number) {}

  getFrame(clip: Clip, sourceTime: number): CanvasImageSource {
    const frame = Math.max(0, Math.round(sourceTime * this.fps));
    const blue = `#1e${(0x40 + ((frame * 7) % 0x80)).toString(16).padStart(2, '0')}c8`;
    this.calls.push({ clipId: clip.id, sourceTime });
    return px(new TestFrame(180, 320, ['#c81e1e', blue, '#c81e1e']));
  }
}

describe('split-screen card media', () => {
  /** Draw the template on `ctx`, centred the way the drawer does it. */
  function drawCard(ctx: PixelCanvasContext, time: number, media?: CanvasImageSource | null): void {
    const centered = ctx as unknown as CanvasRenderingContext2D;
    centered.translate(ctx.canvas.width / 2, ctx.canvas.height / 2);
    splitScreen.draw(centered, splitInstance(), time, 6, { width: ctx.canvas.width, height: ctx.canvas.height }, media);
  }

  it('cover-fits the frame into the card at 16:9, keeping the card rect', () => {
    const card = splitScreenLayout({ width: 1920, height: 1080 }).card;
    // the card is solved from the frame: inset from the sides, resting above the seam
    expect(card.y).toBeCloseTo(86.4, 5);
    expect(card.width).toBeGreaterThan(1600);
    // it fills the top half and never crosses the seam
    expect(card.y + card.height).toBeLessThanOrEqual(1080 * 0.5);
    expect(card.height).toBeGreaterThan(300);
    const ctx = new PixelCanvasContext(1920, 1080);
    drawCard(ctx, 3, px(sourceFrame()));
    const midY = Math.round(card.y + card.height / 2);
    // source is 9:16, card is wide: cover scales to width, so the centre column
    // survives and the frame's red edges are cropped away.
    expect(pixelAt(ctx, 960, midY).b).toBeGreaterThan(pixelAt(ctx, 960, midY).r);
    // and the card is painted edge to edge, not just in the middle
    expect(pixelAt(ctx, Math.round(card.x + 20), midY).a).toBe(255);
    expect(pixelAt(ctx, Math.round(card.x + card.width - 20), midY).a).toBe(255);
    // the card rect stays the layout's: a point under it is clear
    expect(pixelAt(ctx, 960, Math.round(card.y + card.height) + 2).a).toBe(0);
  });

  it('keeps the designed card when no media is passed', () => {
    const withMedia = new PixelCanvasContext(960, 540);
    const without = new PixelCanvasContext(960, 540);
    drawCard(withMedia, 3, px(sourceFrame()));
    drawCard(without, 3);
    // above the type band, clear of the card's own text
    // Inside panel 1, between two placeholder bars: the panel is what differs
    // between the two draws, so the probe must land on panel, not on a bar
    // drawn over it. On a 540px canvas the bars sit at y≈106 and y≈120.
    const at = { x: 300, y: 115 };
    // no media: the slide card is still ivory, so the frame stays light
    expect(pixelAt(without, at.x, at.y).r).toBeGreaterThan(200);
    expect(pixelAt(without, at.x, at.y).g).toBeGreaterThan(200);
    expect(pixelAt(without, at.x, at.y).b).toBeGreaterThan(200);
    // media present: the footage is there instead of the ivory mock
    expect(pixelAt(withMedia, at.x, at.y).r).not.toBe(pixelAt(without, at.x, at.y).r);
    expect(pixelAt(withMedia, at.x, at.y).r).toBeGreaterThan(60);
  });

  it('draws the same card when the drawer is given no media at all', () => {
    const five = new PixelCanvasContext(960, 540);
    const six = new PixelCanvasContext(960, 540);
    for (const ctx of [five, six]) ctx.translate(480, 270);
    motionDrawer.draw(five as unknown as CanvasRenderingContext2D, splitInstance(), 3.5, SIZE);
    motionDrawer.draw(six as unknown as CanvasRenderingContext2D, splitInstance(), 3.5, SIZE, 6, null);
    expect(hashPixels(six)).toBe(hashPixels(five));
  });

  it('hands the compositor frame to the card, from the clip underneath', () => {
    const teardown = installPixelScratchFactory();
    try {
      const project = createDefaultProject('Media probe');
      project.settings.width = SIZE.width;
      project.settings.height = SIZE.height;
      project.media = [{ ...TEST_MEDIA, width: SIZE.width, height: SIZE.height }];
      project.clips = [
        createClip({
          id: 'speaker',
          trackId: 'video',
          kind: 'video',
          mediaId: TEST_MEDIA.id,
          start: 0,
          duration: 6,
        }),
        {
          ...DEFAULT_CLIP,
          id: 'split',
          trackId: 'overlay',
          kind: 'motion',
          motion: splitInstance(),
          start: 0,
          duration: 6,
          label: 'Split screen',
        },
      ];
      const source = new RecordingFrameSource(px(sourceFrame()));
      const ctx = new PixelCanvasContext(SIZE.width, SIZE.height);
      renderFrame(ctx as unknown as CanvasRenderingContext2D, {
        project,
        time: 3,
        size: SIZE,
        source,
        motion: motionDrawer,
        showGuides: false,
      });
      // the motion clip asked for the media clip's frame, at the timeline time
      expect(source.calls.some((call) => call.clipId === 'speaker' && call.sourceTime === 3)).toBe(true);
      // and the card shows that frame instead of the ivory mock
      const card = splitScreenLayout(SIZE).card;
      const probe = pixelAt(ctx, 300, Math.round(card.y + card.height * 0.35));
      expect(probe.a).toBe(255);
      expect(probe.r).toBeLessThan(220);
    } finally {
      teardown();
    }
  });
});
