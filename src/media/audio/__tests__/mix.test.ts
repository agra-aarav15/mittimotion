/**
 * The mixer contract: one deterministic plan for preview and export, real
 * sidechain ducking driven by measured speech, track volume/pan/EQ/denoise
 * reaching the graph, and a byte-stable node schedule for a fixed graph.
 */
import { describe, expect, it } from 'vitest';
import type { TrackAudio } from '@/core/types';
import { buildMixGraph } from '../graph';
import { isVoiceClip, mixProjectAudio, type MixPlan } from '../plan';
import { DUCK_ATTACK_SECONDS, SPEECH_ACTIVE_LEVEL, envelopeFromSpan } from '../compute';
import { FakeMixContext, buildAudioFixture, sampleCurve, type AudioFixtureSpec } from './testUtils';

function mouseDuck(overrides: Partial<TrackAudio> = {}): Partial<TrackAudio> {
  return { duck: true, duckAmount: 0.7, duckRelease: 0.4, ...overrides };
}

async function planFor(spec: AudioFixtureSpec, duration = 4): Promise<MixPlan> {
  const fixture = buildAudioFixture(spec);
  return mixProjectAudio(fixture.project, {
    sampleRate: 48_000,
    duration,
    channels: 2,
    bufferFor: async (asset) => fixture.buffers.get(asset.id) ?? null,
  });
}

function voicesFor(plan: MixPlan, spec: AudioFixtureSpec) {
  const fixture = buildAudioFixture(spec);
  return plan.tracks.flatMap((track) =>
    track.clips.map((clip) => ({ trackId: track.trackId, clip, buffer: fixture.buffers.get(clip.mediaId)! })),
  );
}

describe('mixProjectAudio contract', () => {
  it('is a pure function of the project and render settings', async () => {
    const spec: AudioFixtureSpec = {
      voice: [0, 1],
      music: [0, 2],
      trackAudio: mouseDuck(),
      voiceLabel: 'Voiceover take 1',
    };
    const first = await planFor(spec);
    const second = await planFor(spec);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
  });

  it('is independent of buffer resolution order', async () => {
    const spec: AudioFixtureSpec = { voice: [0, 1], music: [0, 2], trackAudio: mouseDuck(), voiceLabel: 'voiceover' };
    const fixture = buildAudioFixture(spec);
    const forward = await mixProjectAudio(fixture.project, {
      sampleRate: 48_000,
      duration: 4,
      bufferFor: async (asset) => {
        await new Promise((resolve) => setTimeout(resolve, asset.id === 'media-voice' ? 5 : 0));
        return fixture.buffers.get(asset.id) ?? null;
      },
    });
    const reverse = await mixProjectAudio(fixture.project, {
      sampleRate: 48_000,
      duration: 4,
      bufferFor: async (asset) => {
        await new Promise((resolve) => setTimeout(resolve, asset.id === 'media-voice' ? 0 : 5));
        return fixture.buffers.get(asset.id) ?? null;
      },
    });
    expect(JSON.stringify(reverse)).toBe(JSON.stringify(forward));
  });

  it('clips every schedule to the requested duration', async () => {
    const plan = await planFor({ music: [0, 4] }, 4);
    const music = plan.tracks.find((track) => track.trackId === 'audio')!;
    expect(music.clips[0]!.segment.when).toBe(0);
    expect(music.clips[0]!.segment.duration).toBe(4);
  });

  it('reports undecodable media in warnings and keeps the rest of the mix', async () => {
    const fixture = buildAudioFixture({ voice: [0, 1], music: [0, 2], voiceLabel: 'voiceover' });
    const plan = await mixProjectAudio(fixture.project, {
      sampleRate: 48_000,
      duration: 4,
      bufferFor: async (asset) => (asset.id === 'media-music' ? null : fixture.buffers.get(asset.id) ?? null),
    });
    expect(plan.warnings.join(' ')).toMatch(/music/i);
    expect(plan.tracks.map((track) => track.trackId)).toEqual(['voice']);
  });

  it('omits tracks with no audible clips', async () => {
    const plan = await planFor({ music: [0, 2] });
    expect(plan.tracks.map((track) => track.trackId)).toEqual(['audio']);
    expect(plan.tracks[0]!.clips).toHaveLength(1);
  });

  it('carries the master limiter and output geometry', async () => {
    const plan = await planFor({ music: [0, 2] });
    expect(plan.sampleRate).toBe(48_000);
    expect(plan.channels).toBe(2);
    expect(plan.masterLimiter.thresholdDb).toBeLessThan(0);
    expect(plan.masterLimiter.ratio).toBeGreaterThan(10);
  });
});

describe('ducking sources', () => {
  it('treats voiceover-labelled clips as speech', () => {
    const fixture = buildAudioFixture({ voice: [0, 1], voiceLabel: 'Voiceover' });
    const track = fixture.project.tracks[1]!;
    expect(isVoiceClip(fixture.project.clips[0]!, track)).toBe(true);
  });

  it('treats caption tracks as speech', () => {
    const fixture = buildAudioFixture({ music: [0, 2], captionCue: [1, 1] });
    const captionTrack = fixture.project.tracks.find((track) => track.kind === 'caption')!;
    const captionClip = fixture.project.clips.find((clip) => clip.kind === 'caption')!;
    expect(isVoiceClip(captionClip, captionTrack)).toBe(true);
  });

  it('ignores an unlabelled music clip', () => {
    const fixture = buildAudioFixture({ music: [0, 2] });
    expect(isVoiceClip(fixture.project.clips[0]!, fixture.project.tracks[0]!)).toBe(false);
  });
});

describe('ducking behaviour through the plan', () => {
  it('ducks a music bed by duckAmount while a voiceover clip is speaking', async () => {
    const spec: AudioFixtureSpec = {
      voice: [0, 1],
      music: [0, 2],
      voiceLabel: 'voiceover',
      trackAudio: mouseDuck({ duckAmount: 0.7, duckRelease: 0.4 }),
    };
    const plan = await planFor(spec);
    const music = plan.tracks.find((track) => track.trackId === 'audio')!;
    expect(music.duckCurve.length).toBeGreaterThan(2);
    // Held at the residual while the voiceover plays...
    expect(sampleCurve(music.duckCurve, 0.5)).toBeCloseTo(0.3, 3);
    // ...climbing back over duckRelease once it stops.
    expect(sampleCurve(music.duckCurve, 1.2)).toBeGreaterThan(0.3);
    expect(sampleCurve(music.duckCurve, 1.4)).toBeCloseTo(1, 3);
  });

  it('leaves a track alone when duck is off', async () => {
    const plan = await planFor({ voice: [0, 1], music: [0, 2], voiceLabel: 'voiceover' });
    const music = plan.tracks.find((track) => track.trackId === 'audio')!;
    expect(music.duckCurve).toEqual([]);
  });

  it('leaves a track alone when there is no speech anywhere', async () => {
    const plan = await planFor({ music: [0, 2], trackAudio: mouseDuck() });
    const music = plan.tracks.find((track) => track.trackId === 'audio')!;
    expect(music.duckCurve).toEqual([]);
  });

  it('ducks under caption cues without any voiceover audio at all', async () => {
    const plan = await planFor({ music: [0, 3], captionCue: [1, 1], trackAudio: mouseDuck({ duckAmount: 0.5 }) });
    const music = plan.tracks.find((track) => track.trackId === 'audio')!;
    expect(sampleCurve(music.duckCurve, 0.5)).toBeCloseTo(1, 3);
    expect(sampleCurve(music.duckCurve, 1.5)).toBeCloseTo(0.5, 3);
    expect(sampleCurve(music.duckCurve, 2.5)).toBeCloseTo(1, 3);
  });

  it('drives the depth from a synthetic envelope the same way both paths see it', async () => {
    const fixture = buildAudioFixture({ music: [0, 2], trackAudio: mouseDuck({ duckAmount: 1 }) });
    const speech = envelopeFromSpan(0.5, 1.5, 2);
    const plan = await mixProjectAudio(fixture.project, {
      sampleRate: 48_000,
      duration: 2,
      bufferFor: async (asset) => fixture.buffers.get(asset.id) ?? null,
      speechEnvelope: speech,
    });
    const music = plan.tracks.find((track) => track.trackId === 'audio')!;
    expect(sampleCurve(music.duckCurve, 1)).toBeCloseTo(0, 3);
    expect(sampleCurve(music.duckCurve, 0.2)).toBeCloseTo(1, 3);
  });

  it('uses the measured audio level to decide when speech is present', async () => {
    const fixture = buildAudioFixture({ music: [0, 2], trackAudio: mouseDuck() });
    const below = envelopeFromSpan(0, 1, 2).map((frame) => ({ ...frame, level: SPEECH_ACTIVE_LEVEL / 2 }));
    const plan = await mixProjectAudio(fixture.project, {
      sampleRate: 48_000,
      duration: 2,
      bufferFor: async (asset) => fixture.buffers.get(asset.id) ?? null,
      speechEnvelope: below,
    });
    expect(plan.tracks[0]!.duckCurve.every(([, gain]) => gain === 1)).toBe(true);
  });
});

describe('track mixer settings reach the graph', () => {
  const plan = { sampleRate: 48_000, duration: 2, channels: 2 };

  it('scales the track gain by TrackAudio.volume', async () => {
    const spec: AudioFixtureSpec = { music: [0, 2], trackAudio: { volume: 0.5 } };
    const mixPlan = await planFor(spec, 2);
    const context = new FakeMixContext();
    buildMixGraph({ context, plan: mixPlan, voices: voicesFor(mixPlan, spec), origin: 0, fromTime: 0 });
    expect(mixPlan.tracks[0]!.audio.volume).toBe(0.5);
    const gains = context.eventsOf('value').filter((event) => event.value === 0.5);
    expect(gains.length).toBeGreaterThan(0);
  });

  it('applies the equal-power pan law with make-up gain', async () => {
    const spec: AudioFixtureSpec = { music: [0, 2], trackAudio: { pan: -1 } };
    const mixPlan = await planFor(spec, 2);
    const context = new FakeMixContext();
    const built = buildMixGraph({ context, plan: mixPlan, voices: voicesFor(mixPlan, spec), origin: 0, fromTime: 0 });
    expect(built.trackNodes.size).toBe(1);
    const panValues = context.eventsOf('value').map((event) => event.value as number);
    expect(panValues).toContain(1);
    expect(panValues.filter((value) => value === 0).length).toBeGreaterThan(0);
  });

  it('builds only the EQ bands that are not neutral', async () => {
    const spec: AudioFixtureSpec = {
      music: [0, 2],
      trackAudio: { eqLow: 1, eqHigh: -0.5, denoise: 0.6 },
    };
    const mixPlan = await planFor(spec, 2);
    const context = new FakeMixContext();
    buildMixGraph({ context, plan: mixPlan, voices: voicesFor(mixPlan, spec), origin: 0, fromTime: 0 });
    const types = context.eventsOf('type').map((event) => event.value as string);
    expect(types).toEqual(['lowshelf', 'highshelf']);
    const frequencies = context.eventsOf('value')
      .filter((event) => String(event.id).endsWith('.frequency'))
      .map((event) => event.value as number)
      .sort((a, b) => a - b);
    expect(frequencies).toEqual([200, 8_000]);
    // Track denoise + the master limiter.
    expect(context.nodesOfKind('compressor')).toHaveLength(2);
  });

  it('builds no EQ or denoise node for a neutral track', async () => {
    const spec: AudioFixtureSpec = { music: [0, 2] };
    const mixPlan = await planFor(spec, 2);
    const context = new FakeMixContext();
    buildMixGraph({ context, plan: mixPlan, voices: voicesFor(mixPlan, spec), origin: 0, fromTime: 0 });
    expect(context.nodesOfKind('biquad')).toHaveLength(0);
    // Only the master limiter remains.
    expect(context.nodesOfKind('compressor')).toHaveLength(1);
  });
});

describe('graph scheduling', () => {
  const spec: AudioFixtureSpec = {
    voice: [0, 1],
    music: [0, 2],
    voiceLabel: 'voiceover',
    trackAudio: mouseDuck(),
  };

  it('is byte-stable for a fixed fake graph', async () => {
    const mixPlan = await planFor(spec);
    const build = () => {
      const context = new FakeMixContext();
      buildMixGraph({ context, plan: mixPlan, voices: voicesFor(mixPlan, spec), origin: 0, fromTime: 0 });
      return context.log();
    };
    const first = build();
    const second = build();
    expect(second).toBe(first);
    expect(first.length).toBeGreaterThan(200);
  });

  it('shifts timeline automation by the preview origin without changing shape', async () => {
    const mixPlan = await planFor(spec);
    const render = (origin: number) => {
      const context = new FakeMixContext();
      buildMixGraph({ context, plan: mixPlan, voices: voicesFor(mixPlan, spec), origin, fromTime: 0 });
      return context;
    };
    const atZero = render(0);
    const atTen = render(10);
    const rampsOf = (context: FakeMixContext) =>
      context.eventsOf('linearRamp').map((event) => [event.at as number, event.value as number] as const);
    const a = rampsOf(atZero);
    const b = rampsOf(atTen);
    expect(a.length).toBe(b.length);
    expect(a.length).toBeGreaterThan(0);
    for (let index = 0; index < a.length; index += 1) {
      expect(b[index]![0] - a[index]![0]).toBeCloseTo(10, 6);
      expect(b[index]![1]).toBeCloseTo(a[index]![1], 12);
    }
  });

  it('seeks into the middle of a clip without losing the source alignment', async () => {
    const mixPlan = await planFor(spec);
    const context = new FakeMixContext();
    buildMixGraph({ context, plan: mixPlan, voices: voicesFor(mixPlan, spec), origin: 5, fromTime: 1.5 });
    const started = context.eventsOf('start');
    // The voice clip ends at 1.0, so only the music bed (0..2) survives the seek.
    expect(started).toHaveLength(1);
    const music = started[0]!;
    expect(music.when).toBeCloseTo(5, 6);
    expect(music.offset).toBeCloseTo(1.5, 6);
    expect(music.duration).toBeCloseTo(0.5, 6);
  });

  it('ramps the voice track gain in and out across its fades', async () => {
    const fixture = buildAudioFixture({ music: [0, 2] });
    const clip = fixture.project.clips[0]!;
    clip.fadeIn = 0.5;
    clip.fadeOut = 0.5;
    const mixPlan = await mixProjectAudio(fixture.project, {
      sampleRate: 48_000,
      duration: 2,
      bufferFor: async (asset) => fixture.buffers.get(asset.id) ?? null,
    });
    const music = mixPlan.tracks[0]!;
    const points = music.clips[0]!.segment.gainPoints;
    expect(points[0]![0]).toBe(0);
    expect(points[0]![1]).toBeCloseTo(0, 9);
    expect(points.some(([time, gain]) => Math.abs(time - 0.5) < 1e-9 && Math.abs(gain - 1) < 1e-9)).toBe(true);
    expect(points[points.length - 1]![1]).toBeCloseTo(0, 9);
  });

  it('never schedules a source when there is no decoded audio', async () => {
    const mixPlan = await planFor({ music: [0, 2] });
    const context = new FakeMixContext();
    const built = buildMixGraph({ context, plan: mixPlan, voices: [], origin: 0, fromTime: 0 });
    expect(built.sources).toHaveLength(0);
    expect(context.eventsOf('start')).toHaveLength(0);
  });

  it('caps the source read when the buffer is shorter than the clip', async () => {
    const shortPlan = await planFor({ music: [0, 2] });
    const context = new FakeMixContext();
    const voices = voicesFor(shortPlan, { music: [0, 2] }).map((voice) => ({
      ...voice,
      // Pretend only 0.25s of the source decoded.
      buffer: { duration: 0.25, length: 12_000, numberOfChannels: 1, sampleRate: 48_000 } as AudioBuffer,
    }));
    buildMixGraph({ context, plan: shortPlan, voices, origin: 0, fromTime: 0 });
    const start = context.eventsOf('start')[0]!;
    expect(start.offset).toBe(0);
    expect(start.duration).toBeCloseTo(0.25, 6);
  });

  it('does not start a clip that is entirely in the past', async () => {
    const mixPlan = await planFor(spec);
    const context = new FakeMixContext();
    buildMixGraph({ context, plan: mixPlan, voices: voicesFor(mixPlan, spec), origin: 10, fromTime: 5 });
    expect(context.eventsOf('start')).toHaveLength(0);
  });

  it('reports the duck attack in seconds, not frames', async () => {
    const mixPlan = await planFor(spec);
    const music = mixPlan.tracks.find((track) => track.trackId === 'audio')!;
    const floorPoint = music.duckCurve.find(([, gain]) => Math.abs(gain - 0.3) < 1e-6)!;
    expect(floorPoint[0]).toBeGreaterThanOrEqual(DUCK_ATTACK_SECONDS - 1e-6);
  });
});
