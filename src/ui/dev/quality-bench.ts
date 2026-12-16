/**
 * Dev-only visual quality benchmark harness.
 *
 * Renders five bench projects through the production compositor and motion
 * drawer at real export resolution (1920x1080 landscape, 1080x1920 portrait)
 * at 30 fps, measures render time, returns full-size MP4 frame JPEGs plus a
 * contact sheet. Beat cuts and the signature transition come from the real
 * src/motion/craft.ts primitives. Driven by scripts/quality-bench.mjs.
 */
import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/jetbrains-mono';
import { renderFrame } from '@/core/render/compositor';
import { motionDrawer } from '@/motion/drawer';
import { createClip, createDefaultProject } from '@/core/project';
import { DEFAULT_CLIP, type Clip, type MediaAsset, type Project } from '@/core/types';
import type { FrameSource } from '@/core/renderer';
import { analyzePcmChannels } from '@/ai/analysis/audio';
import { buildSplitScreenInstance } from '@/motion/templates/split-screen';
import { planBeatCuts, transitionForCut } from '@/motion/craft';
import type { MotionWord } from '@/core/renderer';

interface SourceData {
  kind: 'video' | 'image';
  width: number;
  height: number;
  fps: number;
  frames: string[];
}

interface BenchConfig {
  capture: boolean;
  sources: Record<string, SourceData>;
  words: MotionWord[];
}

interface BenchClipResult {
  name: string;
  width: number;
  height: number;
  frames: number;
  totalMs: number;
  avgMs: number;
  captureMs: number;
  jpegs?: string[];
  sheetPng?: string;
}

type LoadedSource = {
  kind: 'video' | 'image';
  width: number;
  height: number;
  fps: number;
  images: HTMLImageElement[];
};

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = (error) => reject(error);
    image.src = src;
  });
}

class BenchFrameSource implements FrameSource {
  constructor(private readonly sources: Record<string, LoadedSource>) {}

  getFrame(clip: Clip, sourceTime: number): CanvasImageSource | null {
    const source = clip.mediaId ? this.sources[clip.mediaId] : undefined;
    if (!source || source.images.length === 0) return null;
    if (source.kind === 'image') return source.images[0];
    const index = Math.max(0, Math.round(sourceTime * source.fps));
    return source.images[Math.min(source.images.length - 1, index)];
  }
}

const FPS = 30;
const DURATION = 4;
// Real export sizes (portrait 1080x1920, landscape 1920x1080), 30 fps.
const LANDSCAPE = { width: 1920, height: 1080 };
const PORTRAIT = { width: 1080, height: 1920 };

function wordCues(words: MotionWord[], start: number, end: number) {
  const inRange = words.filter((word) => word.start >= start && word.start < end);
  return {
    start,
    end,
    text: inRange.map((word) => word.word).join(' '),
    words: inRange.map((word, index) => {
      const next = inRange[index + 1];
      return {
        start: word.start,
        end: next ? next.start : Math.min(end, word.start + 0.45),
        text: word.word,
      };
    }),
  };
}

function baseProject(name: string, width: number, height: number): Project {
  const project = createDefaultProject(name);
  project.settings.width = width;
  project.settings.height = height;
  project.settings.fps = FPS;
  project.settings.background = '#0c0b0a';
  return project;
}

function mediaAsset(id: string, source: LoadedSource, duration: number, name: string): MediaAsset {
  return {
    id,
    kind: source.kind,
    name,
    fileName: `${id}.mp4`,
    duration,
    width: source.width,
    height: source.height,
    fps: source.fps,
    importedAt: 1_700_000_000_000,
  };
}

function addCaptionClip(
  project: Project,
  projectWords: MotionWord[],
  id: string,
  start = 0,
  end = DURATION,
  options: { fontSize?: number; positionY?: number } = {},
): void {
  project.clips.push(
    createClip({
      id,
      trackId: 'caption',
      kind: 'caption',
      start,
      duration: end - start,
      caption: {
        cues: [wordCues(projectWords, start, end)],
        style: {
          preset: 'karaoke',
          fontSize: options.fontSize ?? 40,
          color: '#f6f1e8',
          background: 'rgba(8,7,6,0.55)',
          highlightColor: '#ff6a1a',
          positionY: options.positionY ?? 0.86,
          uppercase: false,
        },
      },
    }) as Clip,
  );
}

/** Detect real beat onsets from a click track with the app's beat detector. */
function detectBenchBeats(): number[] {
  const sampleRate = 48000;
  const duration = DURATION;
  const length = sampleRate * duration;
  const samples = new Float32Array(length);
  const hits = [0.62, 1.21, 1.94, 2.58, 3.17];
  for (const hit of hits) {
    const from = Math.round(hit * sampleRate);
    for (let index = 0; index < sampleRate * 0.09 && from + index < length; index += 1) {
      const t = index / sampleRate;
      const env = Math.exp(-t * 34);
      samples[from + index] +=
        env * (Math.sin(2 * Math.PI * 160 * t) * 0.7 + Math.sin(2 * Math.PI * 820 * t) * 0.3);
    }
  }
  const analysis = analyzePcmChannels([samples], sampleRate, { minBeatGapSeconds: 0.25 });
  return analysis.beats.filter((beat) => beat > 0.35 && beat < duration - 0.6).sort((a, b) => a - b);
}

function buildHookProject(
  sources: Record<string, LoadedSource>,
  projectWords: MotionWord[],
  width: number,
  height: number,
  mode: 'landscape' | 'vertical',
): Project {
  const videoId = mode === 'landscape' ? 'bench-landscape' : 'bench-vertical';
  const source = sources[videoId];
  const project = baseProject(`Hook ${mode}`, width, height);
  project.media = [mediaAsset(videoId, source, DURATION, 'Bench footage')];
  project.clips = [
    createClip({
      id: 'footage',
      trackId: 'video',
      kind: 'video',
      mediaId: videoId,
      start: 0,
      duration: DURATION,
      transitionIn: { type: 'cut', duration: 0 },
      transitionOut: { type: 'cut', duration: 0 },
    }),
    createClip({
      id: 'title',
      trackId: 'overlay',
      kind: 'motion',
      start: 0,
      duration: DURATION,
      transitionIn: { type: 'cut', duration: 0 },
      transitionOut: { type: 'cut', duration: 0 },
      motion: {
        templateId: 'kinetic-title',
        params: {
          text: 'CUT ON THE BEAT',
          subtext: 'A studio-grade edit, in one pass',
          eyebrow: 'EPISODE 04 / SIDE A',
          align: 'left',
          position: mode === 'vertical' ? 'top' : 'center',
        },
        in: 'spring',
        out: 'easeIn',
      },
    }),
  ];
  addCaptionClip(project, projectWords, 'captions', 0, DURATION, {
    fontSize: mode === 'vertical' ? 46 : 40,
    positionY: mode === 'vertical' ? 0.9 : 0.86,
  });
  return project;
}

function buildSplitProject(
  sources: Record<string, LoadedSource>,
  projectWords: MotionWord[],
  width: number,
  height: number,
): Project {
  const videoId = 'bench-real';
  const source = sources[videoId];
  const project = baseProject('Split screen', width, height);
  project.media = [mediaAsset(videoId, source, DURATION, 'Bench footage')];
  const instance = buildSplitScreenInstance({
    words: projectWords,
    visualAt: 'word#1',
    captionAt: 'word#1',
    headline: 'Retention holds at 68%',
    body: 'Week 4 cohort · 1,240 users · +12 pts vs. control',
    caption: 'THIS IS THE HOOK THAT STOPS THE SCROLL',
    kind: 'slide',
    scrim: true,
  });
  const footage = createClip({
    id: 'footage',
    trackId: 'video',
    kind: 'video',
    mediaId: videoId,
    start: 0,
    duration: DURATION,
    transitionIn: { type: 'cut', duration: 0 },
    transitionOut: { type: 'cut', duration: 0 },
  });
  // Keep the raw source dim under the overlay: the template's two panels show
  // the frame at full strength while the stage behind them stays dark.
  footage.opacity = 0.07;
  project.clips = [
    footage,
    { ...DEFAULT_CLIP, id: 'split', trackId: 'overlay', kind: 'motion', motion: instance, start: 0, duration: DURATION, label: 'Split screen' },
  ];
  return project;
}

function buildBeatCutProject(
  sources: Record<string, LoadedSource>,
  projectWords: MotionWord[],
  width: number,
  height: number,
): Project {
  const videoId = 'bench-landscape';
  const source = sources[videoId];
  const project = baseProject('Beat cuts', width, height);
  project.media = [mediaAsset(videoId, source, 10, 'Scene footage')];
  const beats = detectBenchBeats();
  // Real planner from craft.ts: cuts land on detected beats only.
  const cutTimes = planBeatCuts(beats, DURATION, { maxScenes: 3, minSceneDuration: 0.45 });
  const boundaries = [0, ...cutTimes, DURATION];
  const segmentDefs = [
    { title: 'ONE TAKE', eyebrow: 'SCENE 01', sub: 'The hook lands in 1.5 seconds' },
    { title: 'ON THE BEAT', eyebrow: 'SCENE 02', sub: 'Every cut rides a real beat' },
    { title: 'CUT AND HOLD', eyebrow: 'SCENE 03', sub: 'One signature whip pan' },
  ];
  project.clips = [];
  segmentDefs.forEach((segment, index) => {
    const start = boundaries[index];
    const end = boundaries[index + 1] ?? DURATION;
    if (!(end > start)) return;
    const duration = end - start;
    // Signature transition comes from craft.ts (one whip pan, rest hard cuts).
    const transitionIn = transitionForCut(index - 1, cutTimes.length);
    project.clips.push(
      createClip({
        id: `scene-${index + 1}`,
        trackId: 'video',
        kind: 'video',
        mediaId: videoId,
        start,
        duration,
        in: 0,
        transitionIn,
        transitionOut: { type: 'cut', duration: 0 },
      }),
    );
    project.clips.push(
      createClip({
        id: `scene-title-${index + 1}`,
        trackId: 'overlay',
        kind: 'motion',
        start,
        duration,
        transitionIn,
        transitionOut: { type: 'cut', duration: 0 },
        motion: {
          templateId: 'kinetic-title',
          params: {
            text: segment.title,
            subtext: segment.sub,
            eyebrow: segment.eyebrow,
            align: 'left',
            position: 'center',
          },
          in: 'spring',
          out: 'easeIn',
        },
      }),
    );
    project.clips.push(
      createClip({
        id: `scene-captions-${index + 1}`,
        trackId: 'caption',
        kind: 'caption',
        start,
        duration,
        transitionIn,
        transitionOut: { type: 'cut', duration: 0 },
        caption: {
          cues: [wordCues(projectWords, start, end)],
          style: {
            preset: 'karaoke',
            fontSize: 38,
            color: '#f6f1e8',
            background: 'rgba(8,7,6,0.55)',
            highlightColor: '#ff6a1a',
            positionY: 0.86,
            uppercase: false,
          },
        },
      }),
    );
  });
  return project;
}

function buildLowerThirdProject(
  sources: Record<string, LoadedSource>,
  projectWords: MotionWord[],
  width: number,
  height: number,
): Project {
  const imageId = 'bench-image';
  const source = sources[imageId];
  const project = baseProject('Portrait lower third', width, height);
  project.media = [mediaAsset(imageId, source, 0, 'Bench still')];
  project.clips = [
    createClip({
      id: 'still',
      trackId: 'video',
      kind: 'image',
      mediaId: imageId,
      start: 0,
      duration: DURATION,
      transitionIn: { type: 'cut', duration: 0 },
      transitionOut: { type: 'cut', duration: 0 },
    }),
    createClip({
      id: 'lower',
      trackId: 'overlay',
      kind: 'motion',
      start: 0,
      duration: DURATION,
      transitionIn: { type: 'cut', duration: 0 },
      transitionOut: { type: 'cut', duration: 0 },
      motion: {
        templateId: 'lower-third',
        params: {
          text: 'Maya Fernandes',
          subtext: 'Director of Photography',
          eyebrow: 'On set',
          align: 'left',
          position: 'bottom',
          width: 72,
        },
        in: 'spring',
        out: 'easeIn',
      },
    }),
  ];
  addCaptionClip(project, projectWords, 'captions', 0, DURATION, { fontSize: 50, positionY: 0.14 });
  return project;
}

function buildClips(
  sources: Record<string, LoadedSource>,
  words: MotionWord[],
): Array<{ name: string; width: number; height: number; project: Project }> {
  return [
    { name: '01-hook-landscape', ...LANDSCAPE, project: buildHookProject(sources, words, LANDSCAPE.width, LANDSCAPE.height, 'landscape') },
    { name: '02-hook-vertical', ...PORTRAIT, project: buildHookProject(sources, words, PORTRAIT.width, PORTRAIT.height, 'vertical') },
    { name: '03-split-screen', ...PORTRAIT, project: buildSplitProject(sources, words, PORTRAIT.width, PORTRAIT.height) },
    { name: '04-beat-cuts', ...LANDSCAPE, project: buildBeatCutProject(sources, words, LANDSCAPE.width, LANDSCAPE.height) },
    { name: '05-lower-third', ...PORTRAIT, project: buildLowerThirdProject(sources, words, PORTRAIT.width, PORTRAIT.height) },
  ];
}

function makeSheet(images: HTMLImageElement[], labels: string[], width: number, height: number): string {
  const sheet = document.createElement('canvas');
  const scale = Math.min(640 / width, (height > width ? 540 : 340) / height);
  const cellW = Math.round(width * scale);
  const cellH = Math.round(height * scale);
  const gap = 8;
  const cols = 2;
  const rows = Math.ceil(images.length / cols);
  sheet.width = cellW * cols + gap * (cols + 1);
  sheet.height = (cellH + 26) * rows + gap * (rows + 1);
  const ctx = sheet.getContext('2d')!;
  ctx.fillStyle = '#12100e';
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  images.forEach((image, index) => {
    const col = index % cols;
    const row = Math.floor(index / cols);
    const x = gap + col * (cellW + gap);
    const y = gap + row * (cellH + 26 + gap);
    ctx.drawImage(image, x, y, cellW, cellH);
    ctx.fillStyle = '#f3ede4';
    ctx.font = '600 16px monospace';
    ctx.fillText(labels[index] ?? '', x + 4, y + cellH + 19);
  });
  return sheet.toDataURL('image/png');
}

async function renderClip(
  name: string,
  width: number,
  height: number,
  project: Project,
  config: BenchConfig,
  source: FrameSource,
): Promise<BenchClipResult> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: false })!;
  const frameCount = FPS * DURATION;
  // Frames kept for the contact sheet: hook land, beat cuts and whip pan window.
  const contactTimes = [0, 0.5, 1.17, 1.3, 1.5, (frameCount - 1) / FPS];
  const contactIdx = contactTimes.map((time) => Math.min(frameCount - 1, Math.round(time * FPS)));
  const contactLabels = contactTimes.map((time) => `${time.toFixed(2)}s`);
  const jpegs: string[] = [];
  const contactImages: HTMLImageElement[] = [];
  const size = { width, height };

  // warmup so the first captured clip does not carry startup costs
  for (let warm = 0; warm < 4; warm += 1) {
    renderFrame(ctx, { project, time: warm / FPS, size, source, motion: motionDrawer, showGuides: false });
  }

  // Three full-length timing passes at real export size, keep the fastest.
  let totalMs = Number.POSITIVE_INFINITY;
  for (let pass = 0; pass < 3; pass += 1) {
    let passMs = 0;
    for (let frame = 0; frame < frameCount; frame += 1) {
      const time = frame / FPS;
      const started = performance.now();
      renderFrame(ctx, { project, time, size, source, motion: motionDrawer, showGuides: false });
      passMs += performance.now() - started;
    }
    totalMs = Math.min(totalMs, passMs);
  }

  let captureMs = 0;
  if (config.capture) {
    const captureStarted = performance.now();
    for (let frame = 0; frame < frameCount; frame += 1) {
      const time = frame / FPS;
      renderFrame(ctx, { project, time, size, source, motion: motionDrawer, showGuides: false });
      const jpeg = await new Promise<string | null>((resolve) =>
        canvas.toBlob(
          async (blob) => {
            if (!blob) {
              resolve(null);
              return;
            }
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.readAsDataURL(blob);
          },
          'image/jpeg',
          86 / 100,
        ),
      );
      if (jpeg) {
        jpegs.push(jpeg.split(',')[1] ?? '');
        if (contactIdx.includes(frame)) {
          contactImages.push(await loadImage(jpeg));
        }
      }
    }
    captureMs = performance.now() - captureStarted;
  }

  return {
    name,
    width,
    height,
    frames: frameCount,
    totalMs: Math.round(totalMs * 10) / 10,
    avgMs: Math.round((totalMs / frameCount) * 1000) / 1000,
    captureMs: Math.round(captureMs * 10) / 10,
    jpegs: config.capture ? jpegs : undefined,
    sheetPng: config.capture ? makeSheet(contactImages, contactLabels, width, height) : undefined,
  };
}

async function runBench(config: BenchConfig): Promise<{ clips: BenchClipResult[]; beats: number[] }> {
  await document.fonts.ready;
  const sources: Record<string, LoadedSource> = {};
  for (const [id, data] of Object.entries(config.sources)) {
    const images: HTMLImageElement[] = [];
    for (const src of data.frames) images.push(await loadImage(src));
    sources[id] = { kind: data.kind, width: data.width, height: data.height, fps: data.fps, images };
  }
  const source = new BenchFrameSource(sources);
  const beats = detectBenchBeats();
  const clips: BenchClipResult[] = [];
  for (const clip of buildClips(sources, config.words)) {
    clips.push(await renderClip(clip.name, clip.width, clip.height, clip.project, config, source));
  }
  return { clips, beats };
}

declare global {
  interface Window {
    __renderBench: (config: BenchConfig) => Promise<{ clips: BenchClipResult[]; beats: number[] }>;
    __benchReady: boolean;
  }
}

window.__renderBench = runBench;
window.__benchReady = true;
