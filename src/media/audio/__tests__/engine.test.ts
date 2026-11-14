/**
 * Engine wiring: the offline render path builds the same planned graph, and the
 * preview path schedules it on the live (fake, here) context and can stop it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAudioEngine } from '../engine';
import { buildAudioFixture, FakeMixContext, type AudioFixtureSpec } from './testUtils';

const RENDER_LENGTH = 4 * 48_000;

/** Fake OfflineAudioContext: the builder's nodes plus a startRendering result. */
class FakeOfflineContext extends FakeMixContext {
  readonly length: number;
  readonly numberOfChannels: number;

  constructor(channels: number, length: number, sampleRate: number) {
    super(sampleRate);
    this.numberOfChannels = channels;
    this.length = length;
  }

  startRendering(): Promise<AudioBuffer> {
    const data: Float32Array[] = [];
    for (let channel = 0; channel < this.numberOfChannels; channel += 1) {
      data.push(new Float32Array(this.length).fill(channel === 0 ? 0.5 : -0.5));
    }
    const rendered = {
      numberOfChannels: this.numberOfChannels,
      length: this.length,
      sampleRate: this.sampleRate,
      duration: this.length / this.sampleRate,
      getChannelData: (channel: number) => data[channel]!,
    } as unknown as AudioBuffer;
    return Promise.resolve(rendered);
  }
}

class FakePreviewContext extends FakeMixContext {
  state: AudioContextState = 'suspended';
  readonly currentTime = 2;
  readonly analysers: Array<{ fftSize: number; getFloatTimeDomainData(target: Float32Array): void }> = [];

  createAnalyser(): unknown {
    const analyser = {
      fftSize: 2048,
      getFloatTimeDomainData: (target: Float32Array) => target.fill(0.25),
    };
    this.analysers.push(analyser);
    return analyser;
  }

  resume(): Promise<void> {
    this.state = 'running';
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.state = 'closed';
    return Promise.resolve();
  }
}

function engineFor(spec: AudioFixtureSpec, context: FakePreviewContext | null = null) {
  const fixture = buildAudioFixture(spec);
  const engine = createAudioEngine({
    outputChannels: 2,
    loadBuffer: async (asset) => fixture.buffers.get(asset.id) ?? null,
    createContext: context ? () => context as unknown as AudioContext : undefined,
  });
  return { engine, fixture, context };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('WebAudioEngine.renderMix', () => {
  it('renders the planned mix through an OfflineAudioContext', async () => {
    const contexts: FakeOfflineContext[] = [];
    vi.stubGlobal(
      'OfflineAudioContext',
      class extends FakeOfflineContext {
        constructor(channels: number, length: number, sampleRate: number) {
          super(channels, length, sampleRate);
          contexts.push(this);
        }
      },
    );
    const { engine, fixture } = engineFor({
      voice: [0, 1],
      music: [0, 2],
      voiceLabel: 'voiceover',
      trackAudio: { duck: true, duckAmount: 0.7, duckRelease: 0.4 },
    });
    await engine.renderMix(fixture.project, { sampleRate: 48_000, duration: 4 });
    expect(contexts).toHaveLength(1);
    expect(contexts[0]!.sampleRate).toBe(48_000);
    expect(contexts[0]!.length).toBe(RENDER_LENGTH);
    expect(contexts[0]!.eventsOf('start')).toHaveLength(2);
  });

  it('returns one full-length channel array per output channel', async () => {
    vi.stubGlobal('OfflineAudioContext', FakeOfflineContext);
    const { engine, fixture } = engineFor({ music: [0, 2] });
    const pcm = await engine.renderMix(fixture.project, { sampleRate: 48_000, duration: 4 });
    expect(pcm).toHaveLength(2);
    expect(pcm[0]!.length).toBe(RENDER_LENGTH);
    expect(pcm[1]![0]).toBe(-0.5);
  });

  it('exposes the same plan to any caller for inspection', async () => {
    vi.stubGlobal('OfflineAudioContext', FakeOfflineContext);
    const contexts: FakeOfflineContext[] = [];
    vi.stubGlobal(
      'OfflineAudioContext',
      class extends FakeOfflineContext {
        constructor(channels: number, length: number, sampleRate: number) {
          super(channels, length, sampleRate);
          contexts.push(this);
        }
      },
    );
    const { engine, fixture } = engineFor({
      voice: [0, 1],
      music: [0, 2],
      voiceLabel: 'voiceover',
      trackAudio: { duck: true, duckAmount: 0.7, duckRelease: 0.4 },
    });
    await engine.renderMix(fixture.project, { sampleRate: 48_000, duration: 4 });
    const log = contexts[0]!.log();
    // The voiceover source, the music source, and duck automation all reached it.
    expect(log).toContain('"event":"start"');
    expect(log).toContain('"kind":"splitter"');
    expect(log).toMatch(/"value":0\.3/);
  });

  it('rejects a zero-length or aborted render', async () => {
    vi.stubGlobal('OfflineAudioContext', FakeOfflineContext);
    const { engine, fixture } = engineFor({ music: [0, 2] });
    expect(await engine.renderMix(fixture.project, { sampleRate: 48_000, duration: 0 })).toEqual([]);
    const controller = new AbortController();
    controller.abort();
    await expect(
      engine.renderMix(fixture.project, { sampleRate: 48_000, duration: 4, signal: controller.signal }),
    ).rejects.toThrow(/aborted/i);
  });

  it('is deterministic across repeated renders', async () => {
    vi.stubGlobal('OfflineAudioContext', FakeOfflineContext);
    const { engine, fixture } = engineFor({
      voice: [0, 1],
      music: [0, 2],
      voiceLabel: 'voiceover',
      trackAudio: { duck: true, duckAmount: 0.7 },
    });
    const first = await engine.renderMix(fixture.project, { sampleRate: 48_000, duration: 4 });
    const second = await engine.renderMix(fixture.project, { sampleRate: 48_000, duration: 4 });
    expect(second.map((channel) => Array.from(channel))).toEqual(first.map((channel) => Array.from(channel)));
  });
});

describe('WebAudioEngine preview', () => {
  it('schedules the mix on play and stops it on pause', async () => {
    const context = new FakePreviewContext();
    const { engine, fixture } = engineFor({ music: [0, 2], voice: [0, 1], voiceLabel: 'voiceover' }, context);
    await engine.sync(fixture.project);
    engine.play(0);
    await vi.waitFor(() => expect(context.eventsOf('start')).toHaveLength(2), { timeout: 3000 });
    const started = context.eventsOf('start').length;
    // Sources are started ahead of the wall clock by the lookahead.
    expect(context.eventsOf('start')[0]!.when).toBeGreaterThan(context.currentTime);
    // The meter reads the live analysers, not a simulated waveform.
    const levels = engine.getMeterLevels();
    expect(levels.l).toBeGreaterThan(0);
    expect(levels.l).toBeCloseTo(0.5, 6);
    expect(levels.clipped).toBe(false);
    engine.pause();
    await vi.waitFor(() => expect(context.eventsOf('stop').length).toBe(started), { timeout: 3000 });
    expect(engine.getMeterLevels()).toEqual({ l: 0, r: 0, peakL: 0, peakR: 0, clipped: false });
  });

  it('is a no-op before a project is synced', () => {
    const context = new FakePreviewContext();
    const { engine } = engineFor({ music: [0, 2] }, context);
    engine.play(0);
    expect(context.eventsOf('start')).toHaveLength(0);
  });

  it('reports the playhead from the audio clock while playing', async () => {
    const context = new FakePreviewContext();
    const { engine, fixture } = engineFor({ music: [0, 2] }, context);
    expect(engine.currentTime).toBe(0);
    await engine.sync(fixture.project);
    engine.play(1);
    await vi.waitFor(() => expect(context.eventsOf('start').length).toBeGreaterThan(0), { timeout: 3000 });
    // The graph is anchored `lookahead` (0.06s) ahead of the context clock, so the
    // playhead is the seek position minus that lead-in.
    expect(engine.currentTime).toBeCloseTo(1 - 0.06, 6);
    engine.pause();
    expect(engine.currentTime).toBeCloseTo(1 - 0.06, 6);
  });

  it('disposes the context and forgets decoded buffers', async () => {
    const context = new FakePreviewContext();
    const { engine, fixture } = engineFor({ music: [0, 2] }, context);
    await engine.sync(fixture.project);
    engine.play(0);
    await vi.waitFor(() => expect(context.eventsOf('start').length).toBeGreaterThan(0), { timeout: 3000 });
    engine.dispose();
    expect(context.state).toBe('closed');
  });
});
