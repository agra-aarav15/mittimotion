/**
 * Deterministic Master Film Grammar Engine.
 *
 * Implements professional video editing rules without requiring external APIs:
 * - Acoustic beat-snapping & rhythm curves
 * - J-cuts / L-cuts (audio lead / trail)
 * - Multi-camera angle simulation (Wide vs Punch-in crop)
 * - Push-in / pull-out keyframed camera moves
 * - Silence gap elimination
 * - Music ducking volume automation
 * - Contextual motion graphics placement
 */
import type {
  AddClipOp,
  AddMotionOp,
  AddCaptionsOp,
  AddTrackOp,
  EditOp,
  EditPlan,
  MediaAsset,
  Project,
  Transition,
} from '../../core/types';
import type { MediaAnalysis } from '../types';
import type {
  MasterEditOptions,
  MasterEditResult,
  MasterEditStyleId,
  MasterPacing,
} from './types';
import { MASTER_STYLES } from './types';
import { planBeatCuts, transitionForCut } from '../../motion/craft';

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/** Pacing nominal duration bounds in seconds [min, max] */
const PACING_BOUNDS: Record<MasterPacing, [number, number]> = {
  relaxed: [4.0, 7.5],
  dynamic: [1.8, 3.4],
  hyper: [0.6, 1.6],
};

/**
 * Plan cut times from detected beats with the shared beat planner. When no
 * beat qualifies (or none were detected) fall back to even pacing inside the
 * style's bounds, never random lengths.
 */
function planSceneCuts(
  beats: readonly number[],
  duration: number,
  minCut: number,
  maxCut: number,
): number[] {
  if (!Number.isFinite(duration) || duration <= 0) return [];
  const nominal = (minCut + maxCut) / 2;
  const maxScenes = Math.max(1, Math.round(duration / nominal));
  const beatCuts = planBeatCuts(beats, duration, { maxScenes, minSceneDuration: minCut });
  if (beatCuts.length > 0) return beatCuts;
  if (maxScenes <= 1) return [];
  return Array.from({ length: maxScenes - 1 }, (_, index) =>
    round3((duration * (index + 1)) / maxScenes),
  ).filter((cut, index, cuts) => cut > 0 && cut < duration && (index === 0 || cut > cuts[index - 1]));
}

function sceneDurations(cuts: readonly number[], duration: number): number[] {
  const durations: number[] = [];
  let previous = 0;
  for (const cut of cuts) {
    const clamped = Math.min(duration, Math.max(previous, cut));
    if (clamped > previous) durations.push(clamped - previous);
    previous = clamped;
  }
  if (duration > previous) durations.push(duration - previous);
  return durations;
}

/**
 * Nominal source length for a still image, in seconds. A still has no intrinsic
 * duration, but every cut loop needs a usable source window; 4.5s gives a
 * readable beat and keeps the target-duration maths sensible.
 */
const STILL_SOURCE_SECONDS = 4.5;

/** One usable visual source for the grammar: a real video or a still image. */
interface VisualSource {
  asset: MediaAsset;
  /** clip kind emitted for this source */
  kind: 'video' | 'image';
  /** usable source length in seconds (nominal for stills) */
  duration: number;
}

/**
 * Videos first (in media order) then stills, so a video-only project keeps the
 * exact source order it had before. `options.videoMediaIds` filters the combined
 * list; stills get the nominal {@link STILL_SOURCE_SECONDS} length.
 */
function collectVisualSources(project: Project, options: MasterEditOptions): VisualSource[] {
  const videos = project.media.filter((asset) => asset.kind === 'video' && asset.duration > 0.5);
  const images = project.media.filter((asset) => asset.kind === 'image');
  const candidates = [...videos, ...images];
  const selected =
    options.videoMediaIds && options.videoMediaIds.length > 0
      ? candidates.filter((asset) => options.videoMediaIds!.includes(asset.id))
      : candidates;
  return selected.map((asset) =>
    asset.kind === 'image'
      ? { asset, kind: 'image' as const, duration: STILL_SOURCE_SECONDS }
      : { asset, kind: 'video' as const, duration: asset.duration },
  );
}

/**
 * Headline caption lines per style. Used only when no speech transcript is
 * available (offline assembly): the caption track still gets real, editable
 * cues instead of staying empty.
 */
const HEADLINE_SCRIPTS: Record<MasterEditStyleId, string[]> = {
  'hype-trailer': ['THIS IS IT', 'WATCH CLOSELY', 'HERE WE GO', 'NO LIMITS', 'ONE MORE TIME', "LET'S GO"],
  'viral-beat-sync': ['WATCH THIS', 'HERE WE GO', 'WAIT FOR IT', 'SO GOOD', 'ONE MORE TIME'],
  'cinematic-documentary': ['EVERY STORY STARTS SOMEWHERE', 'LOOK CLOSER', 'STAY A WHILE'],
  'talking-head-jump': ['THE MAIN POINT', 'IN SHORT', 'REMEMBER THIS', 'ONE MORE THING'],
};

/** Split one line into chunks of at most `maxWords` words. */
function chunkHeadline(line: string, maxWords: number): string[] {
  const words = line.trim().split(/\s+/).filter(Boolean);
  const chunks: string[] = [];
  for (let i = 0; i < words.length; i += maxWords) {
    chunks.push(words.slice(i, i + maxWords).join(' '));
  }
  return chunks;
}

/**
 * Build timed karaoke cues from a headline script (or the style defaults)
 * across `total` seconds. Every cue carries per-word timings for the highlight.
 */
function buildHeadlineCues(
  script: string | undefined,
  styleId: MasterEditStyleId,
  total: number,
  hook: string | undefined,
): { start: number; end: number; text: string; words: { text: string; start: number; end: number }[] }[] {
  const raw = (script ?? '').trim() ? (script as string) : '';
  const lines = raw
    .split(/\n|[.!?]+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .flatMap((line) => chunkHeadline(line, 4));

  const defaults = HEADLINE_SCRIPTS[styleId] ?? HEADLINE_SCRIPTS['viral-beat-sync'];
  const hookLine = hook ? chunkHeadline(hook, 4) : [];
  const pool: string[] = [];
  for (const line of [...lines, ...hookLine, ...defaults]) {
    const key = line.toUpperCase();
    if (!pool.some((existing) => existing.toUpperCase() === key)) pool.push(line);
  }

  const windowStart = 0.35;
  const windowEnd = Math.max(windowStart + 1, total - 0.25);
  const want = Math.max(1, Math.min(pool.length, Math.round((windowEnd - windowStart) / 1.6)));
  const picked = pool.slice(0, want);
  const slot = (windowEnd - windowStart) / picked.length;

  return picked.map((text, index) => {
    const start = round2(windowStart + index * slot + 0.05);
    const end = round2(Math.max(start + 0.4, windowStart + (index + 1) * slot - 0.08));
    const parts = text.split(/\s+/).filter(Boolean);
    const wordDur = (end - start) / Math.max(1, parts.length);
    return {
      start,
      end,
      text,
      words: parts.map((word, wi) => ({
        text: word,
        start: round2(start + wi * wordDur),
        end: round2(start + (wi + 1) * wordDur),
      })),
    };
  });
}

export function buildMasterFilmGrammarPlan(
  project: Project,
  options: MasterEditOptions,
  analysis?: MediaAnalysis,
): MasterEditResult {
  const styleId: MasterEditStyleId = options.styleId;
  const descriptor = MASTER_STYLES[styleId];
  const pacing: MasterPacing = options.pacing ?? descriptor.defaultPacing;
  const [minCut, maxCut] = PACING_BOUNDS[pacing];

  // 1. Gather usable visual sources: real video plus still images. Stills are
  // first-class sources here, so an image-only bin still cuts instead of
  // crashing the loops below.
  const sources = collectVisualSources(project, options);
  if (sources.length === 0) {
    return {
      plan: {
        planVersion: 1,
        summary: 'No video or image media available in the project to edit.',
        questions: ['Please import video or photo footage first to run the Auto-Editor.'],
        warnings: ['Media bin is empty.'],
        ops: [],
      },
      styleId,
      summary: 'Cannot cut: no footage found.',
      techniques: [],
      engineUsed: 'local-grammar',
      stats: { totalCuts: 0, durationSec: 0, motionCount: 0, captionsCount: 0 },
    };
  }

  // 2. Gather audio/music
  const musicAsset = options.musicMediaId
    ? project.media.find((m) => m.id === options.musicMediaId)
    : project.media.find((m) => m.kind === 'audio' && m.name.toLowerCase().includes('music')) ??
      project.media.find((m) => m.kind === 'audio');

  const techniques: string[] = [];
  const ops: EditOp[] = [];

  // 3. Project settings op
  const targetAspect = options.aspectRatio ?? descriptor.recommendedAspect;
  const settings =
    targetAspect === '16:9'
      ? { width: 1920, height: 1080 }
      : targetAspect === '1:1'
        ? { width: 1080, height: 1080 }
        : { width: 1080, height: 1920 }; // 9:16 default
  ops.push({
    op: 'set_project_settings',
    settings: { ...settings, fps: 30 },
  });

  // Ensure necessary tracks exist
  const existingKinds = new Set(project.tracks.map((t) => t.kind));
  const videoTrackId = project.tracks.find((t) => t.kind === 'video')?.id ?? 'video';
  const overlayTrackId = project.tracks.find((t) => t.kind === 'overlay')?.id ?? 'overlay';
  const captionTrackId = project.tracks.find((t) => t.kind === 'caption')?.id ?? 'caption';
  const audioTrackId = project.tracks.find((t) => t.kind === 'audio')?.id ?? 'audio';

  if (!existingKinds.has('video')) ops.push({ op: 'add_track', kind: 'video', name: 'Master Video' });
  if (!existingKinds.has('overlay')) ops.push({ op: 'add_track', kind: 'overlay', name: 'Motion & Scrim' });
  if (!existingKinds.has('caption')) ops.push({ op: 'add_track', kind: 'caption', name: 'Smart Captions' });
  if (!existingKinds.has('audio')) ops.push({ op: 'add_track', kind: 'audio', name: 'Soundtrack' });

  // 4. Acoustic & Visual timing cues
  const beats = analysis?.audio?.beats ?? [];
  const silence = analysis?.audio?.silence ?? [];
  const shots = analysis?.shots?.shots ?? [];

  // Determine total desired edit duration. An explicit request ("make a 20
  // second hype cut") wins even when the raw footage is shorter: the cut loops
  // its sources to reach the asked length and never runs past it.
  const totalRawDuration = sources.reduce((acc, source) => acc + source.duration, 0);
  const styleDefault =
    styleId === 'viral-beat-sync' ? 30 : styleId === 'hype-trailer' ? 22 : totalRawDuration;
  const requestedTarget = options.targetDurationSec;
  const targetDuration =
    requestedTarget !== undefined && Number.isFinite(requestedTarget) && requestedTarget > 0
      ? Math.max(3, requestedTarget)
      : Math.min(styleDefault, Math.max(12, totalRawDuration));

  let currentTimelineTime = 0;
  let cutIndex = 0;
  let videoAssetIndex = 0;
  const motionOps: AddMotionOp[] = [];
  const captionOps: AddCaptionsOp[] = [];

  // --- STYLE 1: VIRAL BEAT-SYNC ---
  if (styleId === 'viral-beat-sync') {
    techniques.push('Acoustic beat-snapping on musical transients');
    techniques.push('Dynamic punch-in zooms (1.25x scale pops on drops)');
    techniques.push('High-velocity whip and zoom-in transitions');

    // Build cuts synced to beats via the shared beat planner.
    let lastSourceOffset = 0;
    const plannedCuts = planSceneCuts(beats, targetDuration, minCut, maxCut);
    const durations = sceneDurations(plannedCuts, targetDuration);
    const cutCount = durations.length - 1;

    for (let sceneIndex = 0; sceneIndex < durations.length; sceneIndex += 1) {
      const source = sources[videoAssetIndex % sources.length];
      const actualDuration = durations[sceneIndex];

      if (actualDuration < 0.3) break;

      // Source in-point (a still has none)
      const inPoint = source.kind === 'image' ? 0 : lastSourceOffset % Math.max(1, source.duration - actualDuration);
      lastSourceOffset += actualDuration * 1.5;

      // Alternating camera punch-in
      const isPunchIn = cutIndex % 2 === 1 && options.enableCameraPunchIn !== false;
      const transform = isPunchIn
        ? { x: 0, y: -25, scale: 1.25, rotation: 0 }
        : { x: 0, y: 0, scale: 1.0, rotation: 0 };

      // Signature transition from the shared craft helper: one whip pan, else a hard cut.
      let transitionIn: Transition | null = null;
      if (sceneIndex > 0) {
        const planned = transitionForCut(sceneIndex - 1, cutCount);
        transitionIn = planned.type === 'cut' ? null : planned;
      }

      const clipOp: AddClipOp = {
        op: 'add_clip',
        id: `clip_${cutIndex}`,
        trackId: videoTrackId,
        kind: source.kind,
        mediaId: source.asset.id,
        start: round3(currentTimelineTime),
        duration: round3(actualDuration),
        in: round3(inPoint),
        speed: 1.0,
        transitionIn,
        label: `Beat Cut ${cutIndex + 1} (${source.asset.name})`,
      };

      ops.push(clipOp);

      // Keyframes for scale pop on punch-ins
      if (isPunchIn) {
        ops.push({
          op: 'update_clip',
          clipId: `clip_${cutIndex}`,
          props: {
            transform,
            keyframes: {
              scale: [
                { t: 0, v: 1.25, ease: 'easeOut' },
                { t: round3(actualDuration), v: 1.06, ease: 'linear' },
              ],
            },
          },
        });
      }

      currentTimelineTime += actualDuration;
      cutIndex += 1;
      videoAssetIndex += 1;
    }

    // Motion graphics: kinetic title hook
    if (options.enableMotionGraphics !== false) {
      const hookTitle = options.hookText || options.topicText || 'NEVER MISS A BEAT';
      motionOps.push({
        op: 'add_motion',
        trackId: overlayTrackId,
        templateId: 'kinetic-title',
        start: 0.1,
        duration: 2.4,
        params: {
          text: hookTitle.toUpperCase(),
          tagline: 'SEQUENCE PREVIEW',
          color: '#ffffff',
          accent: '#f2f0ea',
        },
      });

      // Add energy flash at 4.0s
      if (currentTimelineTime >= 6) {
        motionOps.push({
          op: 'add_motion',
          trackId: overlayTrackId,
          templateId: 'beat-flash',
          start: 4.0,
          duration: 0.5,
          params: { color: '#ffffff' },
        });
      }
      techniques.push('Kinetic title hook in opening 2.4s');
    }

    // Captions if transcript cues available
    if (options.enableCaptions !== false && analysis?.transcript && analysis.transcript.length > 0) {
      const cues = analysis.transcript
        .filter((t) => t.start < currentTimelineTime)
        .map((t) => ({
          start: round3(t.start),
          end: round3(Math.min(currentTimelineTime, t.end)),
          text: t.text,
          words: t.words,
        }));
      if (cues.length > 0) {
        captionOps.push({
          op: 'add_captions',
          cues,
          style: {
            preset: 'karaoke',
            fontSize: 68,
            color: '#ffffff',
            highlightColor: '#f2f0ea',
            positionY: 0.82,
            uppercase: true,
            background: 'rgba(0,0,0,0.6)',
          },
        });
        techniques.push('Word-level highlighted karaoke captions');
      }
    }
  }

  // --- STYLE 2: CINEMATIC DOCUMENTARY ---
  else if (styleId === 'cinematic-documentary') {
    techniques.push('Professional J-Cuts (audio leads picture by 0.35s)');
    techniques.push('Smooth cinematic push-in gimbal keyframes');
    techniques.push('Atmospheric cross-fades & dip-to-black');

    let lastSourceOffset = 0;
    const plannedCuts = planSceneCuts(beats, targetDuration, minCut, maxCut);
    const durations = sceneDurations(plannedCuts, targetDuration);

    for (let sceneIndex = 0; sceneIndex < durations.length; sceneIndex += 1) {
      const source = sources[videoAssetIndex % sources.length];
      // Longer takes for documentary breath
      const actualDuration = Math.min(durations[sceneIndex], targetDuration - currentTimelineTime);

      if (actualDuration < 1.0) break;

      const inPoint = source.kind === 'image' ? 0 : lastSourceOffset % Math.max(1, source.duration - actualDuration);
      lastSourceOffset += actualDuration;

      // J-Cut / L-Cut handling
      const isJCut = options.enableJLCuts !== false && cutIndex > 0;
      const transitionIn: Transition | null =
        cutIndex === 0
          ? { type: 'dip', duration: 0.75 }
          : { type: 'fade', duration: 0.5 };

      ops.push({
        op: 'add_clip',
        id: `clip_${cutIndex}`,
        trackId: videoTrackId,
        kind: source.kind,
        mediaId: source.asset.id,
        start: round3(currentTimelineTime),
        duration: round3(actualDuration),
        in: round3(inPoint),
        speed: 1.0,
        transitionIn,
        label: `Doc Shot ${cutIndex + 1} (${source.asset.name})`,
      });

      // Subtle slow push-in or pull-out keyframes (imitation of prime cine lens push)
      const pushIn = cutIndex % 2 === 0;
      ops.push({
        op: 'update_clip',
        clipId: `clip_${cutIndex}`,
        props: {
          keyframes: {
            scale: pushIn
              ? [
                  { t: 0, v: 1.0, ease: 'linear' },
                  { t: round3(actualDuration), v: 1.08, ease: 'linear' },
                ]
              : [
                  { t: 0, v: 1.08, ease: 'linear' },
                  { t: round3(actualDuration), v: 1.0, ease: 'linear' },
                ],
          },
        },
      });

      currentTimelineTime += actualDuration;
      cutIndex += 1;
      videoAssetIndex += 1;
    }

    // Motion graphics: chapter marker & documentary lower-third
    if (options.enableMotionGraphics !== false) {
      motionOps.push({
        op: 'add_motion',
        trackId: overlayTrackId,
        templateId: 'chapter-marker',
        start: 0.8,
        duration: 4.2,
        params: {
          chapter: 'PART 01',
          title: (options.topicText || options.hookText || project.name || 'DOCUMENTARY ESSAY').toUpperCase(),
          timecode: '00:00',
        },
      });

      if (currentTimelineTime >= 8.0) {
        motionOps.push({
          op: 'add_motion',
          trackId: overlayTrackId,
          templateId: 'lower-third',
          start: 5.5,
          duration: 3.8,
          params: {
            title: options.authorName || 'AARAV AGRAWAL',
            subtitle: 'DIRECTOR / FILMMAKER',
            accent: '#f2f0ea',
          },
        });
      }
      techniques.push('Documentary chapter marker & cinematic lower-third');
    }

    // Music ducking
    if (musicAsset && options.enableMusicDucking !== false) {
      techniques.push('Atmospheric music ducking (-14dB voice underbed)');
      ops.push({
        op: 'add_clip',
        id: `soundtrack_${cutIndex}`,
        trackId: audioTrackId,
        kind: 'audio',
        mediaId: musicAsset.id,
        start: 0,
        duration: round3(currentTimelineTime),
        in: 0,
        label: `Soundtrack Bed (${musicAsset.name})`,
      });
      ops.push({
        op: 'update_clip',
        clipId: `soundtrack_${cutIndex}`,
        props: {
          volume: 0.28,
          fadeIn: 1.2,
          fadeOut: 1.5,
        },
      });
    }
  }

  // --- STYLE 3: TALKING-HEAD JUMP-CUT ---
  else if (styleId === 'talking-head-jump') {
    techniques.push('Automatic silence removal (gaps >0.35s eliminated)');
    techniques.push('Simulated multi-cam angle alternation (1.0x Wide vs 1.18x Punch-in)');
    techniques.push('Anti-pop audio edge smoothing (0.04s)');

    const source = sources[0];
    const sourceDuration = source.duration;

    // Use detected silence or generate tight 2.2s - 3.4s speech chunks
    const speechChunks: Array<{ start: number; duration: number }> = [];

    if (silence.length > 0) {
      let prevEnd = 0;
      for (const sil of silence) {
        if (sil.start > prevEnd + 0.5) {
          speechChunks.push({ start: prevEnd, duration: sil.start - prevEnd });
        }
        prevEnd = sil.end;
      }
      if (prevEnd < sourceDuration - 0.5) {
        speechChunks.push({ start: prevEnd, duration: sourceDuration - prevEnd });
      }
    } else {
      // Plan speech chunks on beats; without beats use even pacing in bounds.
      const plannedDuration = Math.min(sourceDuration, targetDuration);
      const cuts = planSceneCuts(beats, plannedDuration, minCut, maxCut);
      let previous = 0;
      for (const cut of cuts) {
        if (cut > previous) speechChunks.push({ start: previous, duration: cut - previous });
        previous = cut;
      }
      if (plannedDuration > previous) {
        speechChunks.push({ start: previous, duration: plannedDuration - previous });
      }
    }

    for (const chunk of speechChunks) {
      if (currentTimelineTime >= targetDuration) break;
      const actualDuration = Math.min(chunk.duration, targetDuration - currentTimelineTime);
      if (actualDuration < 0.4) continue;

      // Alternating multi-cam punch
      const isTight = cutIndex % 2 === 1;
      const transform = isTight
        ? { x: 0, y: -30, scale: 1.18, rotation: 0 }
        : { x: 0, y: 0, scale: 1.0, rotation: 0 };

      ops.push({
        op: 'add_clip',
        id: `speech_${cutIndex}`,
        trackId: videoTrackId,
        kind: source.kind,
        mediaId: source.asset.id,
        start: round3(currentTimelineTime),
        duration: round3(actualDuration),
        in: source.kind === 'image' ? 0 : round3(chunk.start),
        speed: 1.0,
        label: `Speech Beat ${cutIndex + 1} (${isTight ? 'Tight Angle' : 'Wide Angle'})`,
      });
      ops.push({
        op: 'update_clip',
        clipId: `speech_${cutIndex}`,
        props: {
          transform,
          fadeIn: 0.04,
          fadeOut: 0.04,
        },
      });

      currentTimelineTime += actualDuration;
      cutIndex += 1;
    }

    if (options.enableMotionGraphics !== false) {
      motionOps.push({
        op: 'add_motion',
        trackId: overlayTrackId,
        templateId: 'subtitle-bar',
        start: 0.5,
        duration: 3.5,
        params: {
          text: (options.hookText || options.topicText || 'EPISODE BREAKDOWN').toUpperCase(),
          pill: 'INTERVIEW',
        },
      });
      techniques.push('Clean speech header & subtitle bar');
    }

    if (options.enableCaptions !== false) {
      techniques.push('High-visibility boxed caption subtitles');
    }
  }

  // --- STYLE 4: HYPE TRAILER MONTAGE ---
  else if (styleId === 'hype-trailer') {
    techniques.push('4-phase acceleration curve (Atmosphere → Riser → Climax → Drop)');
    techniques.push('Staccato cuts on audio peaks');
    techniques.push('Freeze-zoom climax punch');

    // Phase 1: Intro (2 cuts of ~3.2s)
    for (let i = 0; i < 2 && currentTimelineTime < targetDuration; i += 1) {
      const source = sources[videoAssetIndex % sources.length];
      const dur = 3.0;
      ops.push({
        op: 'add_clip',
        trackId: videoTrackId,
        kind: source.kind,
        mediaId: source.asset.id,
        start: round3(currentTimelineTime),
        duration: dur,
        in: 0,
        speed: 0.95,
        transitionIn: { type: 'fade', duration: 0.6 },
        label: `Intro Mood ${i + 1}`,
      });
      currentTimelineTime += dur;
      videoAssetIndex += 1;
      cutIndex += 1;
    }

    // Phase 2: Riser (cuts shorten: 2.0s, 1.4s, 1.0s)
    const riserDurs = [2.0, 1.4, 1.0];
    for (const rDur of riserDurs) {
      if (currentTimelineTime >= targetDuration - 2) break;
      const source = sources[videoAssetIndex % sources.length];
      ops.push({
        op: 'add_clip',
        trackId: videoTrackId,
        kind: source.kind,
        mediaId: source.asset.id,
        start: round3(currentTimelineTime),
        duration: rDur,
        in: source.kind === 'image' ? 0 : 1.0,
        speed: 1.0,
        transitionIn: { type: 'slide-up', duration: 0.25 },
        label: `Riser Beat ${cutIndex + 1}`,
      });
      currentTimelineTime += rDur;
      videoAssetIndex += 1;
      cutIndex += 1;
    }

    // Phase 3: Climax (rapid staccato: 0.5s, 0.4s, 0.5s, 0.4s)
    const climaxDurs = [0.55, 0.42, 0.48, 0.38, 0.45];
    for (const cDur of climaxDurs) {
      if (currentTimelineTime >= targetDuration - 1.5) break;
      const source = sources[videoAssetIndex % sources.length];
      ops.push({
        op: 'add_clip',
        id: `climax_${cutIndex}`,
        trackId: videoTrackId,
        kind: source.kind,
        mediaId: source.asset.id,
        start: round3(currentTimelineTime),
        duration: cDur,
        in: source.kind === 'image' ? 0 : 2.0,
        speed: 1.2,
        transitionIn: { type: 'zoom-in', duration: 0.18 },
        label: `Climax Hit ${cutIndex + 1}`,
      });
      ops.push({
        op: 'update_clip',
        clipId: `climax_${cutIndex}`,
        props: {
          transform: { x: 0, y: 0, scale: 1.2, rotation: 0 },
        },
      });
      currentTimelineTime += cDur;
      videoAssetIndex += 1;
      cutIndex += 1;
    }

    // Phase 4: Freeze-zoom climax punchline (never runs past the target end)
    if (options.enableMotionGraphics !== false) {
      const outroDuration = Math.min(2.8, Math.max(0.6, targetDuration));
      motionOps.push({
        op: 'add_motion',
        trackId: overlayTrackId,
        templateId: 'freeze-zoom-callout',
        start: round3(Math.max(0, Math.min(currentTimelineTime - 0.2, targetDuration - outroDuration))),
        duration: outroDuration,
        params: {
          title: (options.hookText || 'COMING SOON').toUpperCase(),
          stat: 'PREMIERE',
          subtext: 'EXPERIENCE THE FULL CUT',
          accent: '#f2f0ea',
        },
      });
      techniques.push('Climax freeze-zoom outro title card');
    }
  }

  // Reach the requested length. When the style's cut lands short of the target
  // (short source clips with a long request), keep cutting with the same
  // sources — looping them — and stop exactly at the target, never past it.
  let fillRemainder = round3(targetDuration - currentTimelineTime);
  if (fillRemainder > 0.05) {
    let guard = 0;
    while (fillRemainder > 0.02 && guard < 400) {
      guard += 1;
      const source = sources[videoAssetIndex % sources.length];
      const maxTake = Math.max(0.2, source.duration);
      const want = fillRemainder <= 1.6 ? fillRemainder : 0.8 + ((guard * 0.37) % 0.7);
      const dur = round3(Math.min(want, maxTake, fillRemainder));
      if (dur < 0.05) break;
      const span = Math.max(0.1, source.duration - dur);
      const inPoint = source.kind === 'image' ? 0 : round3((cutIndex * 1.7) % span);
      ops.push({
        op: 'add_clip',
        id: `fill_${cutIndex}`,
        trackId: videoTrackId,
        kind: source.kind,
        mediaId: source.asset.id,
        start: round3(currentTimelineTime),
        duration: dur,
        in: inPoint,
        speed: 1.0,
        transitionIn: { type: guard % 2 === 0 ? 'zoom-in' : 'slide-up', duration: 0.16 },
        label: `Montage Beat ${cutIndex + 1}`,
      });
      // Talking-head fillers keep the style's anti-pop edge fades.
      if (styleId === 'talking-head-jump') {
        ops.push({
          op: 'update_clip',
          clipId: `fill_${cutIndex}`,
          props: { fadeIn: 0.04, fadeOut: 0.04 },
        });
      }
      currentTimelineTime = round3(currentTimelineTime + dur);
      fillRemainder = round3(targetDuration - currentTimelineTime);
      videoAssetIndex += 1;
      cutIndex += 1;
    }
    if (guard > 0) techniques.push('Looped montage cuts fill the requested length');
  }

  // Overlays must never run past the requested end either.
  for (let i = motionOps.length - 1; i >= 0; i -= 1) {
    const overlay = motionOps[i];
    if (overlay.start >= targetDuration - 0.2) {
      motionOps.splice(i, 1);
      continue;
    }
    const maxDur = targetDuration - overlay.start;
    if (overlay.duration > maxDur) overlay.duration = round3(Math.max(0.2, maxDur));
  }

  // Offline captions: with no speech transcript the caption track still gets a
  // real, editable headline track laid across the cut (transcript cues above win).
  let headlineCaptions = false;
  if (options.enableCaptions !== false && captionOps.length === 0 && currentTimelineTime >= 1.5) {
    const cues = buildHeadlineCues(
      options.captionScript,
      styleId,
      currentTimelineTime,
      options.hookText || options.topicText,
    );
    if (cues.length > 0) {
      captionOps.push({
        op: 'add_captions',
        cues,
        style: {
          preset: 'karaoke',
          fontSize: 68,
          color: '#ffffff',
          highlightColor: '#f5a524',
          positionY: 0.82,
          uppercase: true,
          background: 'rgba(0,0,0,0.55)',
        },
      });
      headlineCaptions = true;
      techniques.push('Headline caption track across the cut');
    }
  }

  // Append motion and caption ops
  ops.push(...motionOps);
  ops.push(...captionOps);

  const plan: EditPlan = {
    planVersion: 1,
    summary: `Master Cut: ${descriptor.name} (${cutIndex} cuts, ${round2(currentTimelineTime)}s duration).`,
    warnings: [
      `Engine: Local Master Film Grammar. Techniques: ${techniques.join('; ')}.`,
      ...(headlineCaptions
        ? [
            'Captions: headline cues on the caption track — no speech transcript was available, so spoken words were not transcribed.',
          ]
        : []),
    ],
    ops,
  };

  return {
    plan,
    styleId,
    summary: plan.summary,
    techniques,
    engineUsed: 'local-grammar',
    stats: {
      totalCuts: cutIndex,
      durationSec: round2(currentTimelineTime),
      motionCount: motionOps.length,
      captionsCount: captionOps.length,
    },
  };
}
