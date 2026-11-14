/**
 * Mixer maths: pan law, track volume, EQ band selection, duck depth/release and
 * the speech envelope analysis that drives the sidechain.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_TRACK_AUDIO, type TrackAudio } from '@/core/types';
import {
  DUCK_ATTACK_SECONDS,
  SPEECH_ACTIVE_LEVEL,
  buildDuckCurve,
  combineEnvelopes,
  dbToGain,
  denoiseActive,
  denoiseCompressorSpec,
  envelopeFromClipAudio,
  envelopeFromSpan,
  eqBandActive,
  eqBandSpecs,
  eqGainDb,
  gainToDb,
  masterLimiterSpec,
  panGains,
  panLift,
} from '../compute';
import { MockAudioBuffer, sampleCurve } from './testUtils';

function audio(overrides: Partial<TrackAudio> = {}): TrackAudio {
  return { ...DEFAULT_TRACK_AUDIO, ...overrides };
}

describe('equal-power pan law', () => {
  it('is hard left at -1 and hard right at +1', () => {
    const left = panGains(-1);
    const right = panGains(1);
    expect(left.left).toBeCloseTo(1, 12);
    expect(left.right).toBeCloseTo(0, 12);
    expect(right.left).toBeCloseTo(0, 12);
    expect(right.right).toBeCloseTo(1, 12);
  });

  it('splits equally and keeps constant power at centre', () => {
    const centre = panGains(0);
    // -3 dB per side, the equal-power definition.
    expect(centre.left).toBeCloseTo(Math.SQRT1_2, 12);
    expect(centre.right).toBeCloseTo(Math.SQRT1_2, 12);
    for (const pan of [-1, -0.5, 0, 0.25, 0.75, 1]) {
      const { left, right } = panGains(pan);
      expect(left * left + right * right).toBeCloseTo(1, 12);
    }
  });

  it('never boosts the sum of the crossfade and is transparent at centre', () => {
    expect(panLift(0)).toBeCloseTo(1, 12);
    // A hard-panned mono source is already at unity on one side; no make-up is owed.
    expect(panLift(-1)).toBeCloseTo(1, 6);
    expect(panLift(1)).toBeCloseTo(1, 6);
    for (const pan of [-1, -0.5, 0, 0.5, 1]) {
      expect(panLift(pan)).toBeLessThanOrEqual(1 + 1e-12);
      const { left, right } = panGains(pan);
      // Lifted coefficients never exceed unity per side.
      expect(Math.max(left, right) * panLift(pan)).toBeLessThanOrEqual(1 + 1e-9);
    }
    const hard = panGains(-1);
    expect(hard.left * panLift(-1)).toBeCloseTo(1, 6);
  });

  it('is monotonic: the left side never grows as pan moves right', () => {
    let previous = Infinity;
    for (let pan = -1; pan <= 1; pan += 0.1) {
      const { left } = panGains(pan);
      expect(left).toBeLessThanOrEqual(previous + 1e-12);
      previous = left;
    }
  });

  it('clamps out-of-range pans instead of producing NaN', () => {
    expect(panGains(5)).toEqual(panGains(1));
    expect(panGains(Number.NaN)).toEqual(panGains(-1));
  });

  it('reports gain in dB consistently', () => {
    expect(gainToDb(dbToGain(-6))).toBeCloseTo(-6, 9);
    expect(gainToDb(0.5)).toBeCloseTo(-6.0206, 3);
  });
});

describe('EQ band selection', () => {
  it('maps eqLow/eqMid/eqHigh to lowshelf/peaking/highshelf in signal order', () => {
    const bands = eqBandSpecs(audio({ eqLow: 0.5, eqMid: -0.5, eqHigh: 1 }));
    expect(bands.map((band) => band.band)).toEqual(['low', 'mid', 'high']);
    expect(bands.map((band) => band.type)).toEqual(['lowshelf', 'peaking', 'highshelf']);
    expect(bands.every((band) => eqBandActive(band))).toBe(true);
  });

  it('uses fixed band geometry independent of the amount', () => {
    const bands = eqBandSpecs(audio({ eqLow: 1, eqMid: 1, eqHigh: 1 }));
    expect(bands[0]!.frequency).toBe(200);
    expect(bands[1]!.frequency).toBe(1_000);
    expect(bands[2]!.frequency).toBe(8_000);
    expect(bands[1]!.q).toBeGreaterThan(0);
  });

  it('boosts at most +6 dB and cuts deeper at -24 dB', () => {
    expect(eqGainDb(1)).toBeCloseTo(6, 9);
    expect(eqGainDb(-1)).toBeCloseTo(-24, 9);
    expect(eqGainDb(0)).toBe(0);
    expect(eqGainDb(2)).toBeCloseTo(6, 9);
    expect(eqGainDb(-2)).toBeCloseTo(-24, 9);
  });

  it('treats a neutral track as fully bypassed', () => {
    const bands = eqBandSpecs(audio());
    expect(bands.map((band) => band.gainDb)).toEqual([0, 0, 0]);
    expect(bands.some((band) => eqBandActive(band))).toBe(false);
    expect(denoiseActive(0)).toBe(false);
  });
});

describe('denoise and master limiting specs', () => {
  it('ramps the denoise gate monotonically with the knob', () => {
    const off = denoiseCompressorSpec(0.2);
    const on = denoiseCompressorSpec(1);
    expect(on.thresholdDb).toBeGreaterThan(off.thresholdDb);
    // A DynamicsCompressorNode only compresses: >1 ratio pulls the quiet floor down.
    expect(on.ratio).toBeGreaterThan(1);
    expect(off.ratio).toBeGreaterThanOrEqual(1);
    expect(off.ratio).toBeLessThan(on.ratio);
    expect(denoiseActive(0.5)).toBe(true);
  });

  it('limits the master just below full scale', () => {
    const limiter = masterLimiterSpec();
    expect(limiter.thresholdDb).toBeLessThanOrEqual(-1);
    expect(limiter.ratio).toBeGreaterThan(10);
    expect(limiter.attackSeconds).toBeLessThan(0.01);
  });
});

describe('speech envelope', () => {
  it('measures loud from quiet in the clip source audio', () => {
    const buffer = new MockAudioBuffer({ duration: 1 }).asBuffer();
    const loud = envelopeFromClipAudio(buffer, { start: 0, in: 0, duration: 1, speed: 1 });
    expect(loud.length).toBe(100);
    expect(loud.every((frame) => frame.level > 0.1)).toBe(true);
    expect(loud[0]!.t).toBe(0);

    const silence = new MockAudioBuffer({ duration: 1, kind: 'silence' }).asBuffer();
    const quiet = envelopeFromClipAudio(silence, { start: 0, in: 0, duration: 1, speed: 1 });
    expect(quiet.every((frame) => frame.level === 0)).toBe(true);
  });

  it('reads the clip in-point so a trimmed voiceover stays aligned', () => {
    const buffer = new MockAudioBuffer({ duration: 4 }).asBuffer();
    const frames = envelopeFromClipAudio(buffer, { start: 2, in: 1, duration: 0.5, speed: 1 });
    expect(frames[0]!.t).toBeCloseTo(2, 9);
    expect(frames[frames.length - 1]!.t).toBeCloseTo(2.49, 9);
    expect(frames.every((frame) => frame.level > 0.1)).toBe(true);
  });

  it('normalises the combined envelope against the loudest speech source', () => {
    const loud = envelopeFromSpan(0, 1, 3);
    const soft = [{ t: 0, level: 0.1 }, ...envelopeFromSpan(2, 3, 3).slice(1)];
    const combined = combineEnvelopes([loud, soft], 3);
    expect(combined.length).toBe(300);
    expect(combined[0]!.level).toBeCloseTo(1, 9);
    expect(combined[100]!.level).toBeCloseTo(0, 9);
    expect(combined[250]!.level).toBeCloseTo(1, 9);
  });

  it('returns silence for a project with no speech at all', () => {
    expect(combineEnvelopes([], 2)).toEqual([]);
    const silent = combineEnvelopes([[{ t: 0, level: 0 }]], 1);
    expect(silent.every((frame) => frame.level === 0)).toBe(true);
  });
});

describe('sidechain duck curve', () => {
  const speech = combineEnvelopes([envelopeFromSpan(0, 0.5, 1)], 1);

  it('drops by duckAmount of the track gain while speech is present', () => {
    const curve = buildDuckCurve(speech, { amount: 0.7, release: 0.4, hopSeconds: 0.01 });
    // During speech the gain is the residual (1 - amount).
    expect(curve.some(([, gain]) => Math.abs(gain - 0.3) < 1e-6)).toBe(true);
    // The depth only appears after the attack ramp, not instantly.
    const attackPoint = curve.find(([time]) => time >= DUCK_ATTACK_SECONDS - 1e-9);
    expect(attackPoint?.[1]).toBeCloseTo(0.3, 6);
  });

  it('never overshoots the requested depth', () => {
    for (const amount of [0.2, 0.5, 1]) {
      const curve = buildDuckCurve(speech, { amount, release: 0.3, hopSeconds: 0.01 });
      expect(Math.min(...curve.map(([, gain]) => gain))).toBeGreaterThanOrEqual(1 - amount - 1e-9);
      expect(Math.max(...curve.map(([, gain]) => gain))).toBeLessThanOrEqual(1 + 1e-9);
    }
  });

  it('recovers fully over duckRelease after the speech ends', () => {
    const curve = buildDuckCurve(speech, { amount: 0.7, release: 0.4, hopSeconds: 0.01 });
    // 0.5s of speech, then a 0.4s release ramp: unity is reached at 0.9s.
    expect(sampleCurve(curve, 0.49)).toBeCloseTo(0.3, 6);
    const last = curve[curve.length - 1]!;
    expect(last[1]).toBeCloseTo(1, 6);
    // Never rises before the release has run its course...
    expect(sampleCurve(curve, 0.7)).toBeGreaterThan(0.3);
    expect(sampleCurve(curve, 0.7)).toBeLessThan(1);
    // ...and is fully back by the release deadline.
    expect(sampleCurve(curve, 0.9)).toBeCloseTo(1, 6);
    expect(sampleCurve(curve, 0.99)).toBeCloseTo(1, 6);
  });

  it('recovers from wherever the gain got to when speech resumes', () => {
    // Speech, a short gap, then more speech: the second attack re-anchors from
    // the partially recovered gain instead of jumping.
    const envelope = combineEnvelopes(
      [envelopeFromSpan(0, 0.2, 1), envelopeFromSpan(0.3, 0.8, 1)],
      1,
    );
    const curve = buildDuckCurve(envelope, { amount: 0.5, release: 0.4, hopSeconds: 0.01 });
    const resumed = sampleCurve(curve, 0.3);
    expect(resumed).toBeGreaterThan(0.5);
    expect(resumed).toBeLessThanOrEqual(1);
    expect(sampleCurve(curve, 0.5)).toBeCloseTo(0.5, 6);
  });

  it('is a no-op for no speech or no amount', () => {
    expect(buildDuckCurve(speech, { amount: 0, release: 0.4 })).toEqual([]);
    expect(buildDuckCurve([], { amount: 0.7, release: 0.4 })).toEqual([]);
    const silentEnvelope = combineEnvelopes([[{ t: 0, level: 0 }]], 1);
    const flat = buildDuckCurve(silentEnvelope, { amount: 0.7, release: 0.4 });
    expect(flat.every(([, gain]) => gain === 1)).toBe(true);
  });

  it('treats speech below the active threshold as silence', () => {
    const quiet = [{ t: 0, level: SPEECH_ACTIVE_LEVEL / 2 }, { t: 0.01, level: SPEECH_ACTIVE_LEVEL / 2 }];
    const curve = buildDuckCurve(quiet, { amount: 0.7, release: 0.4 });
    expect(curve.every(([, gain]) => gain === 1)).toBe(true);
  });
});
