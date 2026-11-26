import { describe, expect, it, vi } from 'vitest';
import {
  buildOfflineSilenceCutPlan,
  detectSilenceRunsFromPcm,
} from '../autocut';
import {
  PAUSE_SEGMENTED_TAG,
  decodeWavPcm,
  segmentSpeechRegionsFromPcm,
  transcribeWithLocalWhisper,
} from '../analysis/localWhisper';
import { encodeWavPcm, splitSegmentsIntoViralChunks } from '../analysis/transcript';
import { applyTransaction } from '../../core/commands';
import { createClip, createDefaultProject } from '../../core/project';
import { parseEditPlan } from '../../core/schema';
import type { Project } from '../../core/types';

function makeSpeechWithPausesPcm(sampleRate = 8000): Float32Array {
  const duration = 8;
  const samples = new Float32Array(sampleRate * duration);
  const fillTone = (fromSec: number, toSec: number, amp = 0.45) => {
    const start = Math.round(fromSec * sampleRate);
    const end = Math.min(samples.length, Math.round(toSec * sampleRate));
    for (let i = start; i < end; i += 1) {
      samples[i] = Math.sin((2 * Math.PI * 220 * i) / sampleRate) * amp;
    }
  };
  // Speech 0..1.2s, Silence 1.2..2.8s (1.6s), Speech 2.8..4.5s, Silence 4.5..6.0s (1.5s), Speech 6.0..8.0s
  fillTone(0, 1.2);
  fillTone(2.8, 4.5);
  fillTone(6.0, 8.0);
  return samples;
}

function makeProjectWithClip(duration = 8): Project {
  const project = createDefaultProject('Offline AutoCut Test');
  project.media = [
    {
      id: 'med_1',
      kind: 'video',
      name: 'talking.mp4',
      fileName: 'talking.mp4',
      duration,
      width: 1080,
      height: 1920,
      fps: 30,
      hasAudio: true,
      importedAt: 1_700_000_000_000,
    },
  ];
  project.clips = [
    createClip({
      id: 'clip_orig',
      trackId: 'video',
      kind: 'video',
      mediaId: 'med_1',
      start: 0,
      duration,
    }),
  ];
  return project;
}

describe('buildOfflineSilenceCutPlan', () => {
  it('detects dead air, closes gaps seamlessly, and alternates 1.12x punch-in zoom', () => {
    const sampleRate = 8000;
    const pcm = makeSpeechWithPausesPcm(sampleRate);
    const project = makeProjectWithClip(8);
    const source = { assetId: 'med_1', name: 'talking.mp4', duration: 8 };

    const result = buildOfflineSilenceCutPlan({
      project,
      source,
      pcm: { channels: [pcm], sampleRate },
      options: {
        silenceThresholdDb: -38,
        minSilenceSec: 0.35,
        paddingSec: 0.08,
        punchInEveryN: 2,
        punchInScale: 1.12,
      },
    });

    expect(result.stats.silencesRemoved).toBe(2);
    expect(result.stats.secondsSaved).toBeGreaterThan(2.4);
    expect(result.stats.keptDurationSec).toBeLessThan(5.6);
    expect(result.segments).toHaveLength(3);
    expect(result.stats.punchInCount).toBe(1);
    expect(result.segments.map((s) => s.punchIn)).toEqual([false, true, false]);

    // Clips sit back-to-back with zero gaps on the timeline.
    for (let i = 1; i < result.segments.length; i += 1) {
      expect(result.segments[i].start).toBeCloseTo(
        result.segments[i - 1].start + result.segments[i - 1].duration,
        3,
      );
    }

    // Schema-valid EditPlan that applies cleanly in one transaction.
    const parsed = parseEditPlan(result.plan);
    expect(parsed.ok).toBe(true);

    const tx = applyTransaction(project, result.plan.ops);
    expect(tx.changed).toBe(true);
    const videoClips = tx.project.clips
      .filter((c) => c.trackId === 'video')
      .sort((a, b) => a.start - b.start);
    expect(videoClips).toHaveLength(3);
    expect(videoClips[0].transform.scale).toBe(1);
    expect(videoClips[1].transform.scale).toBeCloseTo(1.12, 3);
    expect(videoClips[2].transform.scale).toBe(1);
    expect(videoClips[0].start).toBe(0);
    expect(videoClips[1].start).toBeCloseTo(videoClips[0].duration, 3);
  });

  it('closes gaps for trailing unrelated clips on the track', () => {
    const project = makeProjectWithClip(8);
    project.media.push({
      id: 'med_outro',
      kind: 'video',
      name: 'outro.mp4',
      fileName: 'outro.mp4',
      duration: 4,
      width: 1080,
      height: 1920,
      fps: 30,
      hasAudio: true,
      importedAt: 1_700_000_000_000,
    });
    project.clips.push(
      createClip({
        id: 'clip_outro',
        trackId: 'video',
        kind: 'video',
        mediaId: 'med_outro',
        start: 8,
        duration: 4,
      }),
    );

    const pcm = makeSpeechWithPausesPcm(8000);
    const result = buildOfflineSilenceCutPlan({
      project,
      source: { assetId: 'med_1', name: 'talking.mp4', duration: 8 },
      pcm: { channels: [pcm], sampleRate: 8000 },
    });

    const tx = applyTransaction(project, result.plan.ops);
    const outro = tx.project.clips.find((c) => c.id === 'clip_outro');
    expect(outro).toBeDefined();
    expect(outro!.start).toBeCloseTo(result.stats.keptDurationSec, 2);
  });

  it('caps operations safely under the 200-op timeline schema limit', () => {
    const project = makeProjectWithClip(300);
    const silences = Array.from({ length: 140 }, (_, i) => ({
      start: i * 2 + 0.8,
      end: i * 2 + 1.6,
    }));
    const result = buildOfflineSilenceCutPlan({
      project,
      source: { assetId: 'med_1', name: 'long.mp4', duration: 300 },
      audio: { beats: [], loudness: [], silence: silences },
      options: { punchInEveryN: 2 },
    });

    expect(result.plan.ops.length).toBeLessThanOrEqual(200);
    expect(parseEditPlan(result.plan).ok).toBe(true);
    expect(result.warnings.some((w) => w.includes('200-operation'))).toBe(true);
  });

  it('is deterministic and respects dB threshold sensitivity', () => {
    const sampleRate = 4000;
    const pcm = makeSpeechWithPausesPcm(sampleRate);
    const tight = detectSilenceRunsFromPcm([pcm], sampleRate, -20, 0.35);
    const loose = detectSilenceRunsFromPcm([pcm], sampleRate, -50, 0.35);
    expect(tight.length).toBe(2);
    expect(loose.length).toBe(2);

    const project = makeProjectWithClip(8);
    const a = buildOfflineSilenceCutPlan({
      project,
      source: { assetId: 'med_1', name: 'talking.mp4', duration: 8 },
      pcm: { channels: [pcm], sampleRate },
    });
    const b = buildOfflineSilenceCutPlan({
      project,
      source: { assetId: 'med_1', name: 'talking.mp4', duration: 8 },
      pcm: { channels: [pcm], sampleRate },
    });
    expect(a.plan).toEqual(b.plan);
    expect(a.stats).toEqual(b.stats);
  });
});

describe('Local Whisper STT & Acoustic Speech Segmentation', () => {
  it('uses desktop bridge when window.mittiDesktop is available', async () => {
    const result = await transcribeWithLocalWhisper(
      { audio: new ArrayBuffer(64), mimeType: 'audio/wav', filename: 'clip.wav' },
      {
        desktopBridge: {
          transcribeAudio: vi.fn(async () => ({
            segments: [
              {
                start: 0.1,
                end: 1.4,
                text: 'Local desktop whisper works',
                words: [
                  { start: 0.1, end: 0.5, text: 'Local' },
                  { start: 0.5, end: 0.9, text: 'desktop' },
                  { start: 0.9, end: 1.2, text: 'whisper' },
                  { start: 1.2, end: 1.4, text: 'works' },
                ],
              },
            ],
          })),
        },
        enableHttpBridge: false,
        enableBrowserWasm: false,
      },
    );

    expect(result.providerId).toBe('local-whisper-desktop');
    expect(result.segments).toHaveLength(1);
    expect(result.segments[0].text).toBe('Local desktop whisper works');
    expect(result.segments[0].words).toHaveLength(4);
  });

  it('uses local Whisper HTTP endpoint when reachable', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          segments: [{ start: 0, end: 1.5, text: 'Faster whisper server online' }],
        }),
    })) as unknown as typeof fetch;

    const result = await transcribeWithLocalWhisper(
      { audio: new ArrayBuffer(64), mimeType: 'audio/wav' },
      {
        desktopBridge: null,
        fetchFn: fetchMock,
        enableBrowserWasm: false,
      },
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.providerId).toBe('local-whisper-http');
    expect(result.segments[0].text).toBe('Faster whisper server online');
  });

  it('loads browser WASM pipeline lazily when provided and falls back cleanly when missing', async () => {
    const pcm = makeSpeechWithPausesPcm(8000);
    const wav = encodeWavPcm([pcm], 8000);
    const decoded = decodeWavPcm(wav);
    expect(decoded).not.toBeNull();
    expect(decoded!.sampleRate).toBe(8000);

    const progressStages: string[] = [];
    const wasmResult = await transcribeWithLocalWhisper(
      { audio: wav, mimeType: 'audio/wav' },
      {
        desktopBridge: null,
        enableHttpBridge: false,
        onProgress: (e) => progressStages.push(e.stage),
        loadTransformers: async () => ({
          pipeline: async () => async () => ({
            chunks: [
              { timestamp: [0.0, 0.5], text: 'Browser' },
              { timestamp: [0.5, 1.1], text: 'Whisper' },
            ],
          }),
        }),
      },
    );

    expect(wasmResult.providerId).toBe('local-whisper-wasm');
    expect(wasmResult.segments.map((s) => s.text)).toEqual(['Browser', 'Whisper']);
    expect(progressStages).toContain('loading-model');
    expect(progressStages[progressStages.length - 1]).toBe('done');
  });

  it('falls back honestly to acoustic speech-region segmentation when offline with no Whisper', async () => {
    const pcm = makeSpeechWithPausesPcm(8000);
    const wav = encodeWavPcm([pcm], 8000);

    const result = await transcribeWithLocalWhisper(
      { audio: wav, mimeType: 'audio/wav' },
      {
        desktopBridge: null,
        enableHttpBridge: false,
        loadTransformers: async () => {
          throw new Error('offline / not installed');
        },
      },
    );

    expect(result.providerId).toBe('offline-acoustic-vad');
    expect(result.segments).toHaveLength(3);
    for (const seg of result.segments) {
      expect(seg.text).toBe(PAUSE_SEGMENTED_TAG);
      expect(seg.end).toBeGreaterThan(seg.start);
    }
    expect(result.warnings.join(' ')).toContain('acoustic pause segmentation');
  });

  it('segmentSpeechRegionsFromPcm splits long continuous speech at energy dips', () => {
    const sampleRate = 4000;
    const pcm = new Float32Array(sampleRate * 9).fill(0);
    for (let i = 0; i < pcm.length; i += 1) {
      const t = i / sampleRate;
      const dip = Math.abs(t - 4.0) < 0.08 ? 0.04 : 0.4;
      pcm[i] = Math.sin(2 * Math.PI * 180 * t) * dip;
    }
    const segs = segmentSpeechRegionsFromPcm([pcm], sampleRate, { maxRegionSec: 4.0 });
    expect(segs.length).toBeGreaterThanOrEqual(2);
    expect(segs[0].text).toBe(PAUSE_SEGMENTED_TAG);
  });
});

describe('splitSegmentsIntoViralChunks', () => {
  it('splits segments into 2-4 word timed CaptionCues with per-word timestamps', () => {
    const cues = splitSegmentsIntoViralChunks(
      [
        {
          start: 0,
          end: 3.0,
          text: 'Stop wasting time editing boring silence!',
          words: [
            { start: 0.0, end: 0.4, text: 'Stop' },
            { start: 0.4, end: 0.9, text: 'wasting' },
            { start: 0.9, end: 1.3, text: 'time' },
            { start: 1.3, end: 1.9, text: 'editing' },
            { start: 1.9, end: 2.4, text: 'boring' },
            { start: 2.4, end: 3.0, text: 'silence!' },
          ],
        },
      ],
      3,
    );

    expect(cues).toHaveLength(2);
    expect(cues[0]).toMatchObject({
      start: 0,
      end: 1.3,
      text: 'Stop wasting time',
    });
    expect(cues[0].words).toHaveLength(3);
    expect(cues[1]).toMatchObject({
      start: 1.3,
      end: 3.0,
      text: 'editing boring silence!',
    });
    expect(cues[1].words).toHaveLength(3);
  });

  it('interpolates per-word timestamps when provider omits word alignment', () => {
    const cues = splitSegmentsIntoViralChunks(
      [{ start: 1.0, end: 3.0, text: 'One two three four five' }],
      2,
    );
    expect(cues).toHaveLength(3);
    expect(cues[0].text).toBe('One two');
    expect(cues[0].words).toHaveLength(2);
    expect(cues[2].text).toBe('five');
    expect(cues[2].end).toBeCloseTo(3.0, 2);
  });

  it('preserves pause-segmented placeholder tags as intact cues', () => {
    const cues = splitSegmentsIntoViralChunks(
      [{ start: 0.5, end: 2.0, text: PAUSE_SEGMENTED_TAG }],
      3,
    );
    expect(cues).toHaveLength(1);
    expect(cues[0].text).toBe(PAUSE_SEGMENTED_TAG);
  });
});
