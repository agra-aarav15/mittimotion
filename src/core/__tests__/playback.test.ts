import { describe, expect, it } from 'vitest';
import {
  PlaybackClockImpl,
  createPlaybackClock,
  frameToTime,
  snapToFrame,
  timeToFrame,
} from '../playback';

interface Harness {
  clock: PlaybackClockImpl;
  tick: (elapsedMs: number) => void;
  advance: (elapsedMs: number) => void;
  pending: () => boolean;
  cancelled: number[];
}

/** Deterministic scheduler: time only moves when the test says so. */
function harness(options: { duration?: number; fps?: number; loop?: boolean; start?: number } = {}): Harness {
  let now = options.start ?? 1000;
  let frameCallback: ((nowMs: number) => void) | null = null;
  let nextId = 1;
  const cancelled: number[] = [];
  const clock = new PlaybackClockImpl({
    duration: () => options.duration ?? 10,
    fps: () => options.fps ?? 30,
    loop: options.loop,
    now: () => now,
    requestFrame: (callback) => {
      frameCallback = callback;
      return nextId++;
    },
    cancelFrame: (id) => {
      cancelled.push(id);
      frameCallback = null;
    },
  });
  const tick = (elapsedMs: number): void => {
    now += elapsedMs;
    const callback = frameCallback;
    frameCallback = null;
    callback?.(now);
  };
  const advance = (elapsedMs: number): void => {
    tick(elapsedMs);
  };
  return { clock, tick, advance, pending: () => frameCallback !== null, cancelled };
}

describe('PlaybackClock', () => {
  it('starts paused at zero', () => {
    const { clock } = harness();
    expect(clock.time).toBe(0);
    expect(clock.playing).toBe(false);
  });

  it('advances with the monotonic clock while playing', () => {
    const { clock, tick } = harness();
    clock.play();
    expect(clock.playing).toBe(true);
    tick(1000);
    expect(clock.time).toBeCloseTo(1, 6);
    tick(500);
    expect(clock.time).toBeCloseTo(1.5, 6);
  });

  it('pause freezes the time', () => {
    const { clock, tick } = harness();
    clock.play();
    tick(1000);
    clock.pause();
    expect(clock.playing).toBe(false);
    expect(clock.time).toBeCloseTo(1, 6);
    tick(5000); // no frame was scheduled after pause
    expect(clock.time).toBeCloseTo(1, 6);
  });

  it('seek clamps to the project bounds and works while paused', () => {
    const { clock } = harness({ duration: 4 });
    clock.seek(2.5);
    expect(clock.time).toBe(2.5);
    clock.seek(-10);
    expect(clock.time).toBe(0);
    clock.seek(100);
    expect(clock.time).toBe(4);
  });

  it('stops at the end without looping', () => {
    const { clock, tick } = harness({ duration: 1 });
    clock.play();
    tick(1500);
    expect(clock.time).toBe(1);
    expect(clock.playing).toBe(false);
  });

  it('wraps to zero when looping', () => {
    const { clock, tick } = harness({ duration: 1, loop: true });
    clock.play();
    tick(1500);
    expect(clock.playing).toBe(true);
    expect(clock.time).toBe(0);
  });

  it('restarts from the top when play is pressed at the end', () => {
    const { clock } = harness({ duration: 2 });
    clock.seek(2);
    clock.play();
    expect(clock.time).toBe(0);
    expect(clock.playing).toBe(true);
  });

  it('steps by whole frames', () => {
    const { clock } = harness({ duration: 10, fps: 30 });
    clock.seek(1);
    clock.stepFrames(1);
    expect(clock.time).toBeCloseTo(1 + 1 / 30, 6);
    clock.stepFrames(-2);
    expect(clock.time).toBeCloseTo(1 - 1 / 30, 6);
    clock.stepFrames(0);
    expect(clock.time).toBeCloseTo(1 - 1 / 30, 6);
  });

  it('notifies subscribers on seek, play and pause, and stops after unsubscribe', () => {
    const { clock } = harness();
    const events: Array<[number, boolean]> = [];
    const unsubscribe = clock.subscribe((time, playing) => events.push([time, playing]));
    clock.seek(2);
    clock.play();
    clock.pause();
    expect(events.map((event) => event[1])).toEqual([false, true, false]);
    expect(events[1][0]).toBeCloseTo(2, 6);
    unsubscribe();
    clock.seek(5);
    expect(events).toHaveLength(3);
  });

  it('does not move after dispose', () => {
    const { clock, tick, cancelled } = harness();
    clock.play();
    clock.dispose();
    expect(clock.playing).toBe(false);
    expect(cancelled.length).toBeGreaterThan(0);
    expect(() => tick(1000)).not.toThrow();
    expect(clock.time).toBe(0);
  });

  it('exposes the createPlaybackClock factory', () => {
    const clock = createPlaybackClock({ duration: () => 5 });
    expect(clock.playing).toBe(false);
    clock.dispose();
  });
});

describe('frame helpers', () => {
  it('snaps times to frame boundaries', () => {
    expect(snapToFrame(1.02, 30)).toBeCloseTo(1.033333, 5);
    expect(snapToFrame(1.0, 30)).toBe(1);
    expect(snapToFrame(Number.NaN, 30)).toBe(0);
    expect(snapToFrame(1, 0)).toBe(1); // invalid fps falls back to 30
  });

  it('converts between frames and time', () => {
    expect(timeToFrame(1, 30)).toBe(30);
    expect(frameToTime(60, 30)).toBe(2);
    expect(timeToFrame(-1, 30)).toBe(0);
  });
});
