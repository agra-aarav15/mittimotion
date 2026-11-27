import { describe, expect, it, vi } from 'vitest';
import {
  PAUSE_SEGMENTED_TAG,
  WHISPER_TIERS,
  getWhisperTier,
  pickWhisperTier,
  transcribeWithLocalWhisper,
  type TransformersLikeModule,
} from '../analysis/localWhisper';
import { encodeWavPcm } from '../analysis/transcript';

function pcmFixture(seconds = 1, sampleRate = 8000): Float32Array {
  const pcm = new Float32Array(Math.round(seconds * sampleRate));
  for (let i = 0; i < pcm.length; i += 1) {
    pcm[i] = Math.sin((2 * Math.PI * 220 * i) / sampleRate) * 0.4;
  }
  return pcm;
}

function speechWithPause(): ArrayBuffer {
  const sampleRate = 8000;
  const pcm = new Float32Array(sampleRate * 2);
  for (let i = 0; i < pcm.length; i += 1) {
    const t = i / sampleRate;
    const speaking = t < 0.8 || (t > 1.1 && t < 1.9);
    pcm[i] = speaking ? Math.sin(2 * Math.PI * 220 * t) * 0.4 : 0;
  }
  return encodeWavPcm([pcm], sampleRate);
}

function fakeTransformers(chunks: unknown[] = [{ timestamp: [0, 0.4], text: 'Hello' }]): {
  module: TransformersLikeModule;
  modelIds: string[];
} {
  const modelIds: string[] = [];
  return {
    modelIds,
    module: {
      pipeline: async (_task, model) => {
        modelIds.push(model);
        return async () => ({ chunks });
      },
    },
  };
}

describe('local Whisper tier table', () => {
  it('covers tiny through large-v3 plus turbo and distil, each with full metadata', () => {
    expect(WHISPER_TIERS.map((tier) => tier.id)).toEqual([
      'tiny',
      'base',
      'small',
      'medium',
      'large-v3',
      'turbo',
      'distil-large-v3',
    ]);

    for (const tier of WHISPER_TIERS) {
      expect(tier.label.length).toBeGreaterThan(0);
      expect(tier.parametersM).toBeGreaterThan(0);
      expect(tier.approxMemoryGb).toBeGreaterThan(0);
      expect(tier.speedXRealtime).toBeGreaterThan(0);
      expect(tier.accuracy.length).toBeGreaterThan(10);
      expect(typeof tier.englishOnly).toBe('boolean');
      expect(typeof tier.wordTimestamps).toBe('boolean');
      expect(tier.note.length).toBeGreaterThan(0);
    }

    expect(getWhisperTier('tiny').parametersM).toBe(39);
    expect(getWhisperTier('large-v3').parametersM).toBe(1550);
    expect(getWhisperTier('turbo').englishOnly).toBe(false);
    expect(getWhisperTier('distil-large-v3').englishOnly).toBe(true);
    expect(WHISPER_TIERS.every((tier) => tier.wordTimestamps)).toBe(true);
  });

  it('rejects an unknown tier instead of silently defaulting', () => {
    expect(() => getWhisperTier('gigantic' as never)).toThrow(/Unknown local Whisper tier/);
  });
});

describe('pickWhisperTier', () => {
  it('picks base for a CPU-only machine with no memory hint', () => {
    const pick = pickWhisperTier({ gpu: 'none' });
    expect(pick.tier.id).toBe('base');
    expect(pick.cause).toBe('no-memory-hint');
    expect(pick.ceilingTierId).toBe('small');
    expect(pick.reason).toContain('default for no GPU');
  });

  it('stops at small on a CPU-only machine with plenty of memory', () => {
    const pick = pickWhisperTier({ gpu: 'none', availableMemoryGb: 32 });
    expect(pick.tier.id).toBe('small');
    expect(pick.cause).toBe('device-ceiling');
    expect(pick.reason).toContain('highest tier offered for no GPU');
    expect(pick.reason).toContain('up to small');
  });

  it('drops to tiny on a 2 GB CPU-only device and names the tier that did not fit', () => {
    const pick = pickWhisperTier({ gpu: 'none', availableMemoryGb: 2 });
    expect(pick.tier.id).toBe('tiny');
    expect(pick.cause).toBe('memory-limit');
    expect(pick.reason).toContain('Whisper base');
    expect(pick.reason).toContain('3 GB');
  });

  it('picks medium for an integrated GPU with 16 GB shared memory', () => {
    const pick = pickWhisperTier({ gpu: 'integrated', availableMemoryGb: 16 });
    expect(pick.tier.id).toBe('medium');
    expect(pick.cause).toBe('device-ceiling');
    expect(pick.reason).toContain('an integrated GPU');
    expect(pick.reason).toContain('shares system memory');
  });

  it('picks small for an integrated GPU with no memory hint', () => {
    const pick = pickWhisperTier({ gpu: 'integrated' });
    expect(pick.tier.id).toBe('small');
    expect(pick.cause).toBe('no-memory-hint');
  });

  it('scales the discrete ladder with reported memory', () => {
    expect(pickWhisperTier({ gpu: 'discrete', availableMemoryGb: 24 }).tier.id).toBe('large-v3');
    expect(pickWhisperTier({ gpu: 'discrete', availableMemoryGb: 10 }).tier.id).toBe('turbo');
    expect(pickWhisperTier({ gpu: 'discrete', availableMemoryGb: 10 }).cause).toBe('memory-limit');
    expect(pickWhisperTier({ gpu: 'discrete', availableMemoryGb: 9 }).tier.id).toBe('turbo');
    expect(pickWhisperTier({ gpu: 'discrete', availableMemoryGb: 7.5 }).tier.id).toBe('distil-large-v3');
    expect(pickWhisperTier({ gpu: 'discrete', availableMemoryGb: 7.5 }).reason).toContain('Whisper turbo');
    expect(pickWhisperTier({ gpu: 'discrete' }).tier.id).toBe('medium');
  });

  it('skips tiers the in-browser engine cannot load when asked', () => {
    const pick = pickWhisperTier(
      { gpu: 'discrete', availableMemoryGb: 7.5 },
      { requireBrowserBuild: true },
    );
    expect(pick.tier.id).toBe('medium');
    expect(pick.ceilingTierId).toBe('large-v3');
  });
});

describe('in-browser engine tier selection', () => {
  function runBrowser(
    options: Parameters<typeof transcribeWithLocalWhisper>[1],
    language?: string,
  ) {
    return transcribeWithLocalWhisper(
      { audio: new ArrayBuffer(64), mimeType: 'audio/wav', language },
      {
        desktopBridge: null,
        enableHttpBridge: false,
        pcm: { channels: [pcmFixture()], sampleRate: 8000 },
        ...options,
      },
    );
  }

  it('loads base on a CPU-only device and reports the tier and reason', async () => {
    const fake = fakeTransformers();
    const result = await runBrowser({
      device: { gpu: 'none' },
      loadTransformers: async () => fake.module,
    });

    expect(fake.modelIds).toEqual(['onnx-community/whisper-base']);
    expect(result.providerId).toBe('local-whisper-wasm');
    expect(result.tier).toBe('base');
    expect(result.tierReason).toContain('default for no GPU');
  });

  it('prefers the English build of the chosen size for English audio', async () => {
    const fake = fakeTransformers();
    const result = await runBrowser(
      { device: { gpu: 'none' }, loadTransformers: async () => fake.module },
      'en',
    );

    expect(fake.modelIds).toEqual(['onnx-community/whisper-base.en']);
    expect(result.tier).toBe('base');
  });

  it('loads small on an integrated GPU', async () => {
    const fake = fakeTransformers();
    await runBrowser({ device: { gpu: 'integrated' }, loadTransformers: async () => fake.module });
    expect(fake.modelIds).toEqual(['onnx-community/whisper-small']);
  });

  it('honours an explicit tier and says it was explicit', async () => {
    const fake = fakeTransformers();
    const result = await runBrowser({
      device: { gpu: 'none' },
      tier: 'tiny',
      loadTransformers: async () => fake.module,
    });

    expect(fake.modelIds).toEqual(['onnx-community/whisper-tiny']);
    expect(result.tier).toBe('tiny');
    expect(result.tierReason).toContain('requested explicitly');
  });

  it('falls back to a tier with a browser build when the requested one has none', async () => {
    const fake = fakeTransformers();
    const result = await runBrowser({
      device: { gpu: 'none' },
      tier: 'distil-large-v3',
      loadTransformers: async () => fake.module,
    });

    expect(fake.modelIds).toEqual(['onnx-community/whisper-base']);
    expect(result.tier).toBe('base');
    expect(result.tierReason).toContain('no verified in-browser ONNX build');
  });

  it('does not claim a tier when the caller supplied the model id', async () => {
    const fake = fakeTransformers();
    const result = await runBrowser({
      device: { gpu: 'none' },
      model: 'local/custom-whisper',
      loadTransformers: async () => fake.module,
    });

    expect(fake.modelIds).toEqual(['local/custom-whisper']);
    expect(result.tier).toBeUndefined();
    expect(result.tierReason).toContain('explicit model id');
  });

  it('keeps word-level pipeline chunks on segment timing without a misleading warning', async () => {
    const fake = fakeTransformers([
      { timestamp: [0, 0.4], text: 'Browser' },
      { timestamp: [0.4, 0.9], text: 'Whisper' },
    ]);
    const result = await runBrowser({
      device: { gpu: 'none' },
      loadTransformers: async () => fake.module,
    });

    expect(result.wordTiming).toBe('segment');
    expect(result.words).toBeUndefined();
    expect(result.warnings.join(' ')).not.toContain('per-segment word timings');
  });
});

describe('word timing on the transcription result', () => {
  it('passes desktop word timings through as a flat (start, end, word) list', async () => {
    const result = await transcribeWithLocalWhisper(
      { audio: new ArrayBuffer(64), mimeType: 'audio/wav' },
      {
        desktopBridge: {
          transcribeAudio: async () => ({
            segments: [
              {
                start: 0.2,
                end: 1.4,
                text: 'Local captions work',
                words: [
                  { start: 0.2, end: 0.6, text: 'Local' },
                  { start: 0.6, end: 1.0, text: 'captions' },
                  { start: 1.0, end: 1.4, text: 'work' },
                ],
              },
            ],
          }),
        },
        enableHttpBridge: false,
        enableBrowserWasm: false,
      },
    );

    expect(result.wordTiming).toBe('word');
    expect(result.words).toEqual([
      { start: 0.2, end: 0.6, word: 'Local', segmentIndex: 0 },
      { start: 0.6, end: 1.0, word: 'captions', segmentIndex: 0 },
      { start: 1.0, end: 1.4, word: 'work', segmentIndex: 0 },
    ]);
    expect(result.segments[0].words).toHaveLength(3);
    expect(result.tier).toBeUndefined();
  });

  it('moves verbose_json root words into their segments instead of dropping them', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          segments: [{ start: 0, end: 1.8, text: 'hello world again' }],
          words: [
            { word: 'hello', start: 0, end: 0.5 },
            { word: 'world', start: 0.5, end: 1.1 },
            { word: 'again', start: 1.1, end: 1.7 },
          ],
        }),
    })) as unknown as typeof fetch;

    const result = await transcribeWithLocalWhisper(
      { audio: new ArrayBuffer(64), mimeType: 'audio/wav' },
      { desktopBridge: null, fetchFn: fetchMock, enableBrowserWasm: false },
    );

    expect(result.wordTiming).toBe('word');
    expect(result.words?.map((word) => word.word)).toEqual(['hello', 'world', 'again']);
    expect(result.words?.map((word) => word.segmentIndex)).toEqual([0, 0, 0]);
    expect(result.segments[0].words).toHaveLength(3);
  });

  it('falls back to segment timing when the engine returns no word stamps', async () => {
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
      { desktopBridge: null, fetchFn: fetchMock, enableBrowserWasm: false },
    );

    expect(result.wordTiming).toBe('segment');
    expect(result.words).toBeUndefined();
    expect(result.segments[0]).toEqual({ start: 0, end: 1.5, text: 'Faster whisper server online' });
    expect(result.warnings.join(' ')).toContain('no per-segment word timings');
  });

  it('keeps the acoustic fallback on segment timing without a word-timing warning', async () => {
    const result = await transcribeWithLocalWhisper(
      { audio: speechWithPause(), mimeType: 'audio/wav' },
      {
        desktopBridge: null,
        enableHttpBridge: false,
        loadTransformers: async () => {
          throw new Error('offline / not installed');
        },
      },
    );

    expect(result.providerId).toBe('offline-acoustic-vad');
    expect(result.wordTiming).toBe('segment');
    expect(result.words).toBeUndefined();
    expect(result.segments.length).toBeGreaterThan(0);
    for (const segment of result.segments) {
      expect(segment.text).toBe(PAUSE_SEGMENTED_TAG);
    }
    expect(result.warnings.join(' ')).not.toContain('per-segment word timings');
  });
});