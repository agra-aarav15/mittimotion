import { afterEach, describe, expect, it } from 'vitest';
import { resetAiPlatformForTests, setAiPlatform } from '../platform';
import { analyzeAudioBuffer, analyzePcmChannels } from '../analysis/audio';
import { detectShots, frameDifference, shotSampleTimes, toLuminanceFrame } from '../analysis/shots';
import { bytesToBase64, createTranscriber, encodeWavPcm, normalizeSegments, parseWhisperResponse } from '../analysis/transcript';
import { createFakePlatform, fakeStore, jsonResponse, makeProvider } from './testUtils';

afterEach(() => {
  resetAiPlatformForTests();
});

function synthAudio(): Float32Array {
  const sampleRate = 1000;
  const data = new Float32Array(sampleRate * 10);
  // 0-1s: loud tone
  for (let index = 0; index < sampleRate; index += 1) {
    data[index] = Math.sin((2 * Math.PI * 10 * index) / sampleRate) * 0.8;
  }
  // 3-4s: four percussive pulses
  for (const start of [3.2, 3.4, 3.6, 3.8]) {
    const from = Math.round(start * sampleRate);
    for (let offset = 0; offset < 30; offset += 1) {
      data[from + offset] = Math.exp(-offset / 8) * 0.9;
    }
  }
  return data;
}

describe('PCM audio analysis', () => {
  it('produces loudness, silence ranges and beat onsets', () => {
    const analysis = analyzePcmChannels([synthAudio()], 1000, {
      hopSeconds: 0.01,
      windowSeconds: 0.05,
      minSilenceSeconds: 0.3,
    });
    expect(analysis.loudness).toHaveLength(10);
    expect(Math.max(...analysis.loudness)).toBeCloseTo(1, 2);
    expect(analysis.silence.length).toBeGreaterThan(0);
    expect(
      analysis.silence.some((range) => range.start <= 1.5 && range.end >= 2.5),
    ).toBe(true);
    expect(analysis.beats.length).toBeGreaterThan(0);
    expect(analysis.beats.every((time) => time >= 0 && time < 10)).toBe(true);
    // At least two of the four percussion onsets should be found.
    const percussionHits = analysis.beats.filter((time) => time >= 3 && time < 4).length;
    expect(percussionHits).toBeGreaterThanOrEqual(2);
  });

  it('handles silence-only and empty input safely', () => {
    const silence = analyzePcmChannels([new Float32Array(2000)], 1000);
    expect(silence.beats).toEqual([]);
    expect(silence.loudness.every((value) => value === 0)).toBe(true);
    expect(silence.silence[0]).toMatchObject({ start: 0 });
    expect(analyzePcmChannels([], 1000)).toEqual({ beats: [], loudness: [], silence: [] });
    expect(() => analyzePcmChannels([new Float32Array(10)], 0)).toThrow(/sample rate/i);
  });

  it('analyses a decoded AudioBuffer-like object', () => {
    const data = synthAudio();
    const buffer = {
      numberOfChannels: 1,
      sampleRate: 1000,
      getChannelData: () => data,
    } as unknown as AudioBuffer;
    const analysis = analyzeAudioBuffer(buffer);
    expect(analysis.loudness).toHaveLength(10);
    expect(analysis.beats.length).toBeGreaterThan(0);
  });
});

describe('shot detection', () => {
  function framesWithCut(): ReturnType<typeof toLuminanceFrame>[] {
    const frames: ReturnType<typeof toLuminanceFrame>[] = [];
    const width = 8;
    const height = 8;
    for (let index = 0; index < 20; index += 1) {
      const time = index * 0.5;
      const value = index === 4 ? 255 : 0;
      const rgba = new Uint8ClampedArray(width * height * 4);
      for (let pixel = 0; pixel < width * height; pixel += 1) {
        rgba[pixel * 4] = value;
        rgba[pixel * 4 + 1] = value;
        rgba[pixel * 4 + 2] = value;
        rgba[pixel * 4 + 3] = 255;
      }
      frames.push(toLuminanceFrame(time, width, height, rgba));
    }
    return frames;
  }

  it('finds a hard cut and reports motion energy', () => {
    const frames = framesWithCut();
    const analysis = detectShots(frames);
    expect(analysis.duration).toBe(9.5);
    expect(analysis.shots).toContain(2);
    expect(analysis.motion.length).toBe(10);
    expect(analysis.motion[2]).toBeGreaterThan(0.5);
    expect(analysis.shots[0]).toBe(0);
  });

  it('returns an empty analysis for no frames', () => {
    expect(detectShots([])).toEqual({ shots: [], motion: [], duration: 0 });
  });

  it('computes luminance + differences', () => {
    const red = toLuminanceFrame(0, 1, 1, [255, 0, 0, 255]);
    expect(red.data[0]).toBe(76);
    const black = toLuminanceFrame(0.5, 1, 1, [0, 0, 0, 255]);
    expect(frameDifference(red, black)).toBeCloseTo(76 / 255, 3);
  });

  it('proposes sample times across the source', () => {
    expect(shotSampleTimes(2, 0.5)).toEqual([0, 0.5, 1, 1.5, 2]);
    expect(shotSampleTimes(0)).toEqual([]);
  });
});

describe('speech-to-text helpers', () => {
  it('encodes PCM as a valid 16-bit WAV', () => {
    const samples = new Float32Array(100).fill(0.5);
    const buffer = encodeWavPcm([samples], 8000);
    expect(buffer.byteLength).toBe(44 + 100 * 2);
    const bytes = new Uint8Array(buffer);
    const view = new DataView(buffer);
    const ascii = (from: number, length: number) => String.fromCharCode(...bytes.slice(from, from + length));
    expect(ascii(0, 4)).toBe('RIFF');
    expect(ascii(8, 4)).toBe('WAVE');
    expect(ascii(12, 4)).toBe('fmt ');
    expect(ascii(36, 4)).toBe('data');
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(8000);
    expect(view.getUint32(40, true)).toBe(200);
  });

  it('base64-encodes bytes without Buffer', () => {
    expect(bytesToBase64(new Uint8Array([104, 101, 108, 108, 111]))).toBe('aGVsbG8=');
    expect(bytesToBase64(new Uint8Array([0, 1, 2]))).toBe('AAEC');
    expect(bytesToBase64(new Uint8Array([255]))).toBe('/w==');
  });

  it('normalizes and sorts provider segments', () => {
    const segments = normalizeSegments([
      { start: 2, end: 3, text: ' second ', words: [{ start: 2, end: 2.5, text: 'second' }, { start: 5, end: 4, text: 'bad' }] },
      { start: 0, end: 1, text: 'first' },
      { start: 5, end: 5.1, text: '' },
      { start: 'x', end: 2, text: 'bad' },
      { start: 6, end: 6, text: 'zero length' },
    ]);
    expect(segments.map((segment) => segment.text)).toEqual(['first', 'second']);
    expect(segments[1].words).toEqual([{ start: 2, end: 2.5, text: 'second' }]);
  });

  it('labels text-only Whisper responses as estimated timing', () => {
    const parsed = parseWhisperResponse('hello there friend');
    expect(parsed.segments).toHaveLength(1);
    expect(parsed.segments[0]).toMatchObject({ start: 0, text: 'hello there friend' });
    expect(parsed.warnings[0]).toContain('estimated');
  });
});

describe('transcription routing', () => {
  it('transcribes through a Whisper-compatible provider with an uploaded file', async () => {
    const fake = createFakePlatform({
      httpForm: async () =>
        jsonResponse({
          segments: [{ start: 0, end: 1.2, text: 'hello', words: [{ start: 0, end: 0.5, text: 'hello' }] }],
        }),
    });
    setAiPlatform(fake.platform);
    const provider = makeProvider({
      id: 'groq',
      adapter: 'openai-compatible',
      baseUrl: 'https://api.groq.example/openai/v1',
      models: [{ id: 'whisper-large-v3', label: 'Whisper', capabilities: { audio: true, json: false } }],
      taskRouting: { transcription: 'whisper-large-v3' },
    });
    const transcriber = createTranscriber({
      store: fakeStore([provider]),
      getKey: async () => 'gsk_test_key_123456',
    });
    const result = await transcriber({ audio: new ArrayBuffer(64), mimeType: 'audio/wav' });
    expect(result.segments[0].text).toBe('hello');
    expect(result.providerId).toBe('groq');
    expect(fake.forms).toHaveLength(1);
    expect(fake.forms[0].url).toContain('/audio/transcriptions');
    expect(fake.forms[0].headers.Authorization).toBe('Bearer gsk_test_key_123456');
    const modelPart = fake.forms[0].form.find((part) => part.name === 'model');
    expect(modelPart?.value).toBe('whisper-large-v3');
    expect(fake.forms[0].form.some((part) => part.name === 'response_format')).toBe(true);
  });

  it('transcribes through Gemini as JSON over the plain bridge', async () => {
    const fake = createFakePlatform({
      http: async () =>
        jsonResponse({
          candidates: [
            {
              content: {
                parts: [{ text: JSON.stringify({ segments: [{ start: 0, end: 2, text: 'from gemini' }] }) }],
              },
            },
          ],
        }),
    });
    setAiPlatform(fake.platform);
    const provider = makeProvider({
      id: 'gemini',
      adapter: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      models: [{ id: 'gemini-2.5-flash', label: 'Flash', capabilities: { audio: true, json: true } }],
      taskRouting: { transcription: 'gemini-2.5-flash' },
    });
    const transcriber = createTranscriber({
      store: fakeStore([provider]),
      getKey: async () => 'AIzaSy-test-1234567890',
    });
    const result = await transcriber({ audio: new ArrayBuffer(32), mimeType: 'audio/wav' });
    expect(result.segments[0].text).toBe('from gemini');
    expect(result.warnings.join(' ')).toContain('model-estimated');
    const body = fake.requests[0].json as Record<string, unknown>;
    const contents = body.contents as { parts: { inlineData?: { data: string; mimeType: string } }[] }[];
    expect(contents[0].parts[1].inlineData?.mimeType).toBe('audio/wav');
    expect(contents[0].parts[1].inlineData?.data).toBe(bytesToBase64(new Uint8Array(32)));
  });

  it('fails honestly when no transcription model is configured', async () => {
    setAiPlatform(createFakePlatform().platform);
    const transcriber = createTranscriber({ store: fakeStore([]), getKey: async () => null });
    await expect(transcriber({ audio: new ArrayBuffer(8), mimeType: 'audio/wav' })).rejects.toSatisfy(
      (error: unknown) => error instanceof Error && error.message.includes('No speech-to-text model'),
    );
  });
});
