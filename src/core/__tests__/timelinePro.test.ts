import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearVideoFilmstripCache,
  generateVideoFilmstrip,
  getCachedVideoFilmstrip,
  setCachedVideoFilmstrip,
  sliceFilmstripFrames,
} from '../timelineVisuals';
import {
  buildVoiceoverAsset,
  computeRmsLevel,
  createVoiceoverRecorder,
  encodeWavBlob,
  encodeWavBytes,
  scaleMeterLevel,
} from '../../media/audio/recorder';

describe('timelineVisuals video filmstrip & LRU cache', () => {
  afterEach(() => {
    clearVideoFilmstripCache();
  });

  it('evicts the least-recently-used mediaId when exceeding maxEntries and refreshes on get', () => {
    setCachedVideoFilmstrip('m1', ['f1'], 's1', 2);
    setCachedVideoFilmstrip('m2', ['f2'], 's2', 2);
    // Access m1 so m2 becomes least recently used
    expect(getCachedVideoFilmstrip('m1')).toEqual(['f1']);
    setCachedVideoFilmstrip('m3', ['f3'], 's3', 2);

    expect(getCachedVideoFilmstrip('m1')).toEqual(['f1']);
    expect(getCachedVideoFilmstrip('m2')).toBeUndefined();
    expect(getCachedVideoFilmstrip('m3')).toEqual(['f3']);
  });

  it('slices cached filmstrip frames according to clip in, duration, and speed', () => {
    const frames = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];
    // Second half of a 10s asset: [5s, 10s) -> frames 5..9
    const secondHalf = sliceFilmstripFrames(
      frames,
      { in: 5, duration: 5, speed: 1 },
      10,
      5,
    );
    expect(secondHalf).toEqual(['5', '6', '7', '8', '9']);

    // Speed 2x starting at 0s for 2.5s -> [0s, 5s) -> frames 0..4
    const fastFirstHalf = sliceFilmstripFrames(
      frames,
      { in: 0, duration: 2.5, speed: 2 },
      10,
      5,
    );
    expect(fastFirstHalf).toEqual(['0', '1', '2', '3', '4']);
  });

  it('falls back to asset.thumbnailDataUrl in headless Node environments', async () => {
    const frames = await generateVideoFilmstrip({
      id: 'vid-1',
      duration: 8,
      thumbnailDataUrl: 'data:image/jpeg;base64,abc',
    });
    expect(frames).toEqual(['data:image/jpeg;base64,abc']);
    expect(getCachedVideoFilmstrip('vid-1')).toEqual(['data:image/jpeg;base64,abc']);
  });
});

describe('voiceover recorder & WAV encoding', () => {
  it('computes exact RMS and scales meter readings into 0..1', () => {
    expect(computeRmsLevel([])).toBe(0);
    expect(computeRmsLevel(new Float32Array([0, 0, 0, 0]))).toBe(0);
    expect(computeRmsLevel(new Float32Array([1, -1, 1, -1]))).toBeCloseTo(1, 5);
    expect(computeRmsLevel(new Float32Array([0.5, -0.5]))).toBeCloseTo(0.5, 5);
    expect(scaleMeterLevel(0.2)).toBeCloseTo(0.5, 5);
    expect(scaleMeterLevel(0.8)).toBe(1);
  });

  it('encodes valid RIFF/WAVE PCM-16 headers and sample payload', () => {
    const samples = new Float32Array([0, 0.5, -0.5, 1]);
    const bytes = encodeWavBytes([samples], 48000);
    expect(bytes.byteLength).toBe(44 + 4 * 2);
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe('RIFF');
    expect(String.fromCharCode(...bytes.slice(8, 12))).toBe('WAVE');
    expect(String.fromCharCode(...bytes.slice(12, 16))).toBe('fmt ');
    expect(String.fromCharCode(...bytes.slice(36, 40))).toBe('data');

    const view = new DataView(bytes.buffer);
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(48000); // sampleRate
    expect(view.getUint16(34, true)).toBe(16); // bitsPerSample
    expect(view.getInt16(44, true)).toBe(0);
    expect(view.getInt16(46, true)).toBe(Math.round(0.5 * 0x7fff));
    expect(view.getInt16(48, true)).toBe(Math.round(-0.5 * 0x8000));
    expect(view.getInt16(50, true)).toBe(0x7fff);

    const blob = encodeWavBlob({
      numberOfChannels: 1,
      length: 4,
      sampleRate: 48000,
      getChannelData: () => samples,
    });
    expect(blob.type).toBe('audio/wav');
    expect(blob.size).toBe(bytes.byteLength);
  });

  it('builds a MediaAsset with real peaks and runs full start/meter/stop lifecycle', async () => {
    const trackStop = vi.fn();
    const fakeStream = {
      getTracks: () => [{ stop: trackStop }],
    } as unknown as MediaStream;

    const decodedSamples = new Float32Array(2400);
    for (let i = 0; i < decodedSamples.length; i += 1) {
      decodedSamples[i] = Math.sin((i / 2400) * Math.PI * 16) * 0.6;
    }

    const fakeDecodedBuffer = {
      duration: 1.5,
      sampleRate: 16000,
      numberOfChannels: 1,
      length: decodedSamples.length,
      getChannelData: () => decodedSamples,
    } as unknown as AudioBuffer;

    const fakeAudioCtx = {
      state: 'running',
      sampleRate: 16000,
      createMediaStreamSource: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
      createAnalyser: () => ({
        fftSize: 8,
        getFloatTimeDomainData: (arr: Float32Array) => {
          arr.fill(0.2);
        },
      }),
      decodeAudioData: vi.fn(async () => fakeDecodedBuffer),
      close: vi.fn(async () => {}),
    } as unknown as AudioContext;

    const listeners = new Map<string, Array<() => void>>();
    const recorderState: { current: RecordingState } = { current: 'inactive' };
    const fakeRecorder = {
      get state(): RecordingState {
        return recorderState.current;
      },
      mimeType: 'audio/webm',
      ondataavailable: null as ((ev: BlobEvent) => void) | null,
      addEventListener: (name: string, fn: () => void) => {
        const list = listeners.get(name) ?? [];
        list.push(fn);
        listeners.set(name, list);
      },
      start(): void {
        recorderState.current = 'recording';
        fakeRecorder.ondataavailable?.({
          data: new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/webm' }),
        } as BlobEvent);
      },
      stop(): void {
        recorderState.current = 'inactive';
        for (const fn of listeners.get('stop') ?? []) fn();
      },
    } as unknown as MediaRecorder;

    const levels: number[] = [];
    let clockMs = 1000;
    const recorder = createVoiceoverRecorder({
      name: 'Intro VO',
      onLevel: (lvl) => levels.push(lvl),
      getUserMedia: async () => fakeStream,
      createAudioContext: () => fakeAudioCtx,
      createMediaRecorder: () => fakeRecorder,
      createObjectUrl: () => 'blob:mock-vo-1',
      idFactory: (p) => `${p}_test1`,
      now: () => clockMs,
    });

    await recorder.start();
    expect(recorder.state).toBe('recording');
    await new Promise((r) => setTimeout(r, 70));
    expect(levels.some((l) => l > 0)).toBe(true);

    clockMs = 2500;
    const result = await recorder.stop();
    expect(recorder.state).toBe('idle');
    expect(trackStop).toHaveBeenCalledTimes(1);
    expect(result.duration).toBeCloseTo(1.5, 3);
    expect(result.blob.type).toBe('audio/wav');
    expect(result.asset.id).toBe('media_test1');
    expect(result.asset.kind).toBe('audio');
    expect(result.asset.name).toBe('Intro VO');
    expect(result.asset.url).toBe('blob:mock-vo-1');
    expect(result.asset.hasAudio).toBe(true);
    expect(result.asset.peaks && result.asset.peaks.length).toBeGreaterThan(0);

    const manualAsset = buildVoiceoverAsset({
      name: 'Take 2',
      duration: 2.25,
      sampleRate: 48000,
      channels: 1,
      peaks: [0.2, 0.8],
      url: 'blob:take2',
    });
    expect(manualAsset.fileName).toBe('take-2.wav');
    expect(manualAsset.duration).toBe(2.25);
  });
});
