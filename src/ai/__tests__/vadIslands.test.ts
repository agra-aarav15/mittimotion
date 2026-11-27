import { describe, expect, it } from 'vitest';
import { analyzeIslands } from '../autocut/vad';
import { buildOfflineSilenceCutPlan } from '../autocut/offlineSilenceCut';
import { createClip, createDefaultProject } from '../../core/project';
import type { Project } from '../../core/types';

const SAMPLE_RATE = 8000;

function makeSignal(durationSec: number, sampleRate = SAMPLE_RATE): Float32Array {
  return new Float32Array(Math.round(sampleRate * durationSec));
}

/** Paint a deterministic sine burst; everything outside bursts is digital silence. */
function addTone(
  samples: Float32Array,
  sampleRate: number,
  fromSec: number,
  toSec: number,
  amplitude: number,
  frequency = 220,
): void {
  const from = Math.max(0, Math.round(fromSec * sampleRate));
  const to = Math.min(samples.length, Math.round(toSec * sampleRate));
  for (let index = from; index < to; index += 1) {
    samples[index] = Math.sin((2 * Math.PI * frequency * index) / sampleRate) * amplitude;
  }
}

/** Fill the whole signal with a constant quiet tone: a recording's room tone. */
function addRoomTone(samples: Float32Array, sampleRate: number, amplitude: number, frequency = 90): void {
  addTone(samples, sampleRate, 0, samples.length / sampleRate, amplitude, frequency);
}

function makeProject(duration: number): Project {
  const project = createDefaultProject('VAD Islands Test');
  project.media = [
    {
      id: 'med_1',
      kind: 'video',
      name: 'talk.mp4',
      fileName: 'talk.mp4',
      duration,
      width: 1080,
      height: 1920,
      fps: 30,
      hasAudio: true,
      importedAt: 1_700_000_000_000,
    },
  ];
  project.clips = [
    createClip({ id: 'clip_orig', trackId: 'video', kind: 'video', mediaId: 'med_1', start: 0, duration }),
  ];
  return project;
}

function isOnFrameGrid(value: number, fps = 30): boolean {
  return Math.abs(value * fps - Math.round(value * fps)) < 1e-3;
}

describe('analyzeIslands', () => {
  it('finds speech islands and classifies a breath inside the pause as "sound"', () => {
    // speech 0.2-1.2, breath 1.4-1.48, speech 2.0-3.0, trailing room tone to 4.0
    const samples = makeSignal(4);
    addTone(samples, SAMPLE_RATE, 0.2, 1.2, 0.4);
    addTone(samples, SAMPLE_RATE, 1.4, 1.48, 0.02);
    addTone(samples, SAMPLE_RATE, 2.0, 3.0, 0.4);

    const result = analyzeIslands(samples, SAMPLE_RATE);

    expect(result.durationSec).toBeCloseTo(4, 3);
    expect(result.islands).toHaveLength(2);
    expect(result.islands[0].start).toBeCloseTo(0.2, 1);
    expect(result.islands[0].end).toBeCloseTo(1.2, 1);
    expect(result.islands[1].start).toBeCloseTo(2.0, 1);
    expect(result.islands[1].end).toBeCloseTo(3.0, 1);

    // Digital silence gives a very low measured floor; the adaptive rule still
    // finds speech because the margin is relative to that floor.
    expect(result.floorDb).toBeLessThan(-100);
    expect(result.speechFloorDb).toBeCloseTo(result.floorDb + 14, 3);

    const kinds = result.pauses.map((pause) => pause.kind);
    expect(kinds).toEqual(['silent', 'sound', 'silent']);
    const breathPause = result.pauses[1];
    expect(breathPause.start).toBeCloseTo(1.2, 1);
    expect(breathPause.duration).toBeGreaterThan(0.5);
    expect(breathPause.soundAt).toBeGreaterThanOrEqual(1.3);
    expect(breathPause.soundAt).toBeLessThanOrEqual(1.55);

    // Islands are padded into takes for cutting (0.10 s lead/tail).
    expect(result.takes).toHaveLength(2);
    expect(result.takes[0].start).toBeLessThan(result.islands[0].start);
    expect(result.takes[0].end).toBeGreaterThan(result.islands[0].end);
    expect(result.speechDurationSec).toBeCloseTo(2, 0);
  });

  it('bridges a 30 ms detected gap (a click/stop) instead of splitting the word', () => {
    const samples = makeSignal(3);
    addTone(samples, SAMPLE_RATE, 0.5, 1.2, 0.4);
    // 60 ms of true silence: after window smearing this is a ~30 ms detected gap,
    // inside the 50 ms click bridge, so the word must stay one island.
    addTone(samples, SAMPLE_RATE, 1.26, 2.0, 0.4);

    const result = analyzeIslands(samples, SAMPLE_RATE);
    expect(result.islands).toHaveLength(1);
    expect(result.pauses.some((pause) => pause.kind === 'sound')).toBe(false);
  });

  it('does not bridge a long silence, and treats an isolated click as a sound pause', () => {
    const longGap = makeSignal(3);
    addTone(longGap, SAMPLE_RATE, 0.5, 1.2, 0.4);
    addTone(longGap, SAMPLE_RATE, 1.4, 2.4, 0.4);
    expect(analyzeIslands(longGap, SAMPLE_RATE).islands).toHaveLength(2);

    // An 80 ms click in the middle of a pause is not a word: the pause stays whole
    // and is labelled "sound" so a cut can stop short of it.
    const click = makeSignal(3);
    addTone(click, SAMPLE_RATE, 0.5, 1.2, 0.4);
    addTone(click, SAMPLE_RATE, 1.5, 1.58, 0.05);
    addTone(click, SAMPLE_RATE, 1.8, 2.5, 0.4);
    const clickResult = analyzeIslands(click, SAMPLE_RATE);
    expect(clickResult.islands).toHaveLength(2);
    const pause = clickResult.pauses.find((candidate) => candidate.start > 1 && candidate.end < 2);
    expect(pause).toBeDefined();
    expect(pause!.kind).toBe('sound');
    expect(pause!.duration).toBeGreaterThan(0.5);
  });

  it('measures the floor and finds quiet speech that a fixed -38 dB gate would miss', () => {
    // Room tone at ~-65 dBFS, speech at ~-41 dBFS: below an old -38 dB line, but
    // 24 dB above this recording's own floor, so the adaptive rule hears it.
    const samples = makeSignal(4);
    addRoomTone(samples, SAMPLE_RATE, 0.0008);
    addTone(samples, SAMPLE_RATE, 0.5, 1.5, 0.012);
    addTone(samples, SAMPLE_RATE, 2.0, 3.0, 0.012);

    const result = analyzeIslands(samples, SAMPLE_RATE);
    expect(result.floorDb).toBeGreaterThan(-70);
    expect(result.floorDb).toBeLessThan(-60);
    expect(result.speechFloorDb).toBeCloseTo(result.floorDb + 14, 3);
    expect(result.islands).toHaveLength(2);
  });

  it('returns no islands for digital silence but reports the whole file as one pause', () => {
    const silence = makeSignal(2);
    const result = analyzeIslands(silence, SAMPLE_RATE);
    expect(result.islands).toHaveLength(0);
    expect(result.pauses).toHaveLength(1);
    expect(result.pauses[0]).toMatchObject({ start: 0, end: 2, kind: 'silent', edge: 'start' });
  });

  it('is deterministic', () => {
    const samples = makeSignal(4);
    addTone(samples, SAMPLE_RATE, 0.2, 1.2, 0.4);
    addTone(samples, SAMPLE_RATE, 2.0, 3.0, 0.4);
    expect(analyzeIslands(samples, SAMPLE_RATE)).toEqual(analyzeIslands(samples, SAMPLE_RATE));
  });
});

describe('offline silence cut on speech islands', () => {
  function speechPauseSpeechPcm(): Float32Array {
    // 0..0.5 silence, 0.5..1.4 speech, 1.4..3.0 pause, 3.0..3.8 speech, 3.8..5 silence
    const samples = makeSignal(5);
    addTone(samples, SAMPLE_RATE, 0.5, 1.4, 0.4);
    addTone(samples, SAMPLE_RATE, 3.0, 3.8, 0.4);
    return samples;
  }

  it('shrinks a long pause to ~0.18s (0.11 tail + 0.07 lead) and snaps cuts to 30fps', () => {
    const pcm = speechPauseSpeechPcm();
    const result = buildOfflineSilenceCutPlan({
      project: makeProject(5),
      source: { assetId: 'med_1', name: 'talk.mp4', duration: 5 },
      pcm: { channels: [pcm], sampleRate: SAMPLE_RATE },
    });

    expect(result.islands).toHaveLength(2);
    const pause = result.pauses?.find(
      (candidate) => candidate.kind === 'silent' && candidate.start > 1 && candidate.end < 3,
    );
    expect(pause).toBeDefined();
    const keptSegments = result.segments.filter((segment) => segment.label === 'keep');
    expect(keptSegments).toHaveLength(2);
    const [before, after] = keptSegments;
    expect(before.inEnd).toBeGreaterThan(pause!.start);
    expect(after.inStart).toBeLessThan(pause!.end);

    // The pause audio that survives a cut is tail + lead: ~0.18s in total.
    const keptTail = before.inEnd - pause!.start;
    const keptLead = pause!.end - after.inStart;
    expect(keptTail + keptLead).toBeCloseTo(0.18, 1);
    expect(keptTail).toBeGreaterThan(0.07);
    expect(keptLead).toBeGreaterThan(0.05);

    for (const segment of result.segments) {
      expect(isOnFrameGrid(segment.inStart)).toBe(true);
      expect(isOnFrameGrid(segment.inEnd)).toBe(true);
      expect(isOnFrameGrid(segment.start)).toBe(true);
      expect(isOnFrameGrid(segment.duration)).toBe(true);
    }
    // The first speech island is inside the first keep segment.
    expect(result.segments[0].label).toBe('keep');
  });

  it('never cuts an unvoiced gap inside a word (in_word guard)', () => {
    const pcm = speechPauseSpeechPcm();
    const project = makeProject(5);
    const source = { assetId: 'med_1', name: 'talk.mp4', duration: 5 };

    const unguarded = buildOfflineSilenceCutPlan({
      project,
      source,
      pcm: { channels: [pcm], sampleRate: SAMPLE_RATE },
    });
    const pause = unguarded.pauses?.find(
      (candidate) => candidate.kind === 'silent' && candidate.start > 1 && candidate.end < 3,
    );
    expect(pause).toBeDefined();

    const guarded = buildOfflineSilenceCutPlan({
      project,
      source,
      pcm: { channels: [pcm], sampleRate: SAMPLE_RATE },
      options: {
        words: [{ start: pause!.start - 0.2, end: pause!.end + 0.2 }],
      },
    });

    expect(guarded.stats.silencesRemoved).toBe(unguarded.stats.silencesRemoved - 1);
    expect(guarded.warnings.join(' ')).toContain('inside a word');
    // The middle of the signal stays one continuous keep segment.
    expect(guarded.segments.some((segment) => segment.inStart < pause!.start && segment.inEnd > pause!.end)).toBe(true);
  });

  it('labels a kept span with no speech as cover and speech spans as keep', () => {
    const samples = makeSignal(5);
    addTone(samples, SAMPLE_RATE, 0.5, 1.4, 0.4);
    const result = buildOfflineSilenceCutPlan({
      project: makeProject(5),
      source: { assetId: 'med_1', name: 'talk.mp4', duration: 5 },
      pcm: { channels: [samples], sampleRate: SAMPLE_RATE },
      // A tiny leading cover span only survives when the minimum keep is low.
      options: { minKeepSec: 0.05 },
    });

    const labels = result.segments.map((segment) => segment.label);
    expect(labels).toEqual(['cover', 'keep', 'cover']);
    expect(result.segments[0].duration).toBeGreaterThan(0);
    expect(result.segments[0].inEnd).toBeLessThan(0.5);
  });

  it('leaves a 0.2s pause alone (below the 0.26s cut threshold)', () => {
    const samples = makeSignal(3);
    addTone(samples, SAMPLE_RATE, 0, 1.4, 0.4);
    addTone(samples, SAMPLE_RATE, 1.6, 3.0, 0.4);
    const result = buildOfflineSilenceCutPlan({
      project: makeProject(3),
      source: { assetId: 'med_1', name: 'talk.mp4', duration: 3 },
      pcm: { channels: [samples], sampleRate: SAMPLE_RATE },
    });

    expect(result.stats.silencesRemoved).toBe(0);
    expect(result.segments).toHaveLength(1);
  });

  it('keeps the full clip when the source has no speech islands', () => {
    const silence = makeSignal(2);
    const result = buildOfflineSilenceCutPlan({
      project: makeProject(2),
      source: { assetId: 'med_1', name: 'talk.mp4', duration: 2 },
      pcm: { channels: [silence], sampleRate: SAMPLE_RATE },
    });

    expect(result.segments).toHaveLength(1);
    expect(result.segments[0].inStart).toBe(0);
    expect(result.segments[0].inEnd).toBeCloseTo(2, 3);
    expect(result.warnings.join(' ')).toContain('No speech islands');
  });

  it('is deterministic for the same PCM', () => {
    const pcm = speechPauseSpeechPcm();
    const input = {
      project: makeProject(5),
      source: { assetId: 'med_1', name: 'talk.mp4', duration: 5 },
      pcm: { channels: [pcm], sampleRate: SAMPLE_RATE },
    };
    const first = buildOfflineSilenceCutPlan(input);
    const second = buildOfflineSilenceCutPlan(input);
    expect(first.plan).toEqual(second.plan);
    expect(first.stats).toEqual(second.stats);
    expect(first.segments).toEqual(second.segments);
  });
});