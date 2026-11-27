/**
 * Seek barrier: one dispatch per target, synchronous holds, late-source re-dispatch.
 *
 * These four cases are the acceptance contract:
 *   (a) N overlapping requests produce one dispatch per distinct target,
 *   (b) a hold registered during a seek keeps it open until released,
 *   (d) a late video injection re-dispatches the current seek.
 * Everything runs on microtasks only — no timers, no fake clocks.
 */
import { describe, expect, it } from 'vitest';
import {
  SEEK_EVENT,
  SeekBarrierError,
  createSeekBarrier,
  type SeekDispatch,
} from '../seekBarrier';

function deferred<T = void>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((settle, fail) => {
    resolve = settle;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function track(barrier: ReturnType<typeof createSeekBarrier>): SeekDispatch[] {
  const events: SeekDispatch[] = [];
  barrier.addEventListener(SEEK_EVENT, (event) => events.push(event));
  return events;
}

describe('seek dispatch dedupe', () => {
  it('fires once per distinct target for overlapping requests and shares one promise', async () => {
    const barrier = createSeekBarrier({ deterministic: true });
    const events = track(barrier);

    const first = barrier.requestSeek(2);
    const second = barrier.requestSeek(2);
    const third = barrier.requestSeek(1.5);
    const fourth = barrier.requestSeek(1.5);

    expect(events.map((event) => event.time)).toEqual([2, 1.5]);
    expect(events.map((event) => event.type)).toEqual(['mm-seek', 'mm-seek']);
    expect(second).toBe(first);
    expect(fourth).toBe(third);

    const results = await Promise.all([first, second, third, fourth]);
    expect(results.map((result) => result.time)).toEqual([2, 2, 1.5, 1.5]);
    expect(results[0].holds).toEqual([]);
    expect(results.map((result) => result.epoch)).toEqual([1, 1, 2, 2]);
  });

  it('does not re-dispatch a settled target until a different target is requested', async () => {
    const barrier = createSeekBarrier({ deterministic: true });
    const events = track(barrier);

    await barrier.requestSeek(1);
    await barrier.requestSeek(1);
    expect(events).toHaveLength(1);

    // Moving the playhead elsewhere and back is a real seek again.
    await barrier.requestSeek(2);
    await barrier.requestSeek(1);
    expect(events.map((event) => event.time)).toEqual([1, 2, 1]);
  });

  it('rejects a non-finite target instead of dispatching a seek nobody can land', () => {
    const barrier = createSeekBarrier({ deterministic: true });
    expect(() => barrier.requestSeek(Number.NaN)).toThrow(SeekBarrierError);
    expect(() => barrier.requestSeek(Number.POSITIVE_INFINITY)).toThrow(SeekBarrierError);
  });
});

describe('synchronous holds', () => {
  it('keeps the seek open until a hold registered during the dispatch is released', async () => {
    const barrier = createSeekBarrier({ deterministic: true });
    const hold = deferred();
    let settled = false;
    barrier.addEventListener(SEEK_EVENT, () => {
      barrier.waitUntil({ name: 'video-frame:asset-a', done: hold.promise });
    });
    const seek = barrier.requestSeek(3);
    void seek.then(() => {
      settled = true;
    });

    await Promise.resolve();
    expect(settled).toBe(false);
    expect(barrier.snapshot()).toMatchObject({
      time: 3,
      open: true,
      holds: ['video-frame:asset-a'],
    });

    hold.resolve();
    const result = await seek;
    expect(settled).toBe(true);
    expect(result.holds).toEqual(['video-frame:asset-a']);
    expect(barrier.snapshot().open).toBe(false);
  });

  it('folds duplicate hold names into one and lets a rejected hold release the seek', async () => {
    const barrier = createSeekBarrier({ deterministic: true });
    const first = deferred();
    const ignored = deferred();
    barrier.addEventListener(SEEK_EVENT, () => {
      barrier.waitUntil({ name: 'video-frame:asset-a', done: first.promise });
      // Same name: the seek already has this dependency, so this one is not a
      // second gate — otherwise a re-dispatch for the same asset would deadlock.
      barrier.waitUntil({ name: 'video-frame:asset-a', done: ignored.promise });
    });

    const seek = barrier.requestSeek(1);
    expect(barrier.snapshot().holds).toEqual(['video-frame:asset-a']);
    first.reject(new Error('decode failed'));

    // A failed asset still lands: the compositor draws its slate instead of
    // holding every later frame hostage.
    await expect(seek).resolves.toMatchObject({ time: 1, holds: ['video-frame:asset-a'] });
  });

  it('isolates a throwing listener so another consumer can still hold the frame', async () => {
    const errors: unknown[] = [];
    const barrier = createSeekBarrier({
      deterministic: true,
      onListenerError: (error) => errors.push(error),
    });
    const torn = new Error('broken seek listener');
    barrier.addEventListener(SEEK_EVENT, () => {
      throw torn;
    });
    const hold = deferred();
    barrier.addEventListener(SEEK_EVENT, () => {
      barrier.waitUntil({ name: 'video-frame:asset-b', done: hold.promise });
    });

    const seek = barrier.requestSeek(2);
    hold.resolve();
    await seek;
    expect(errors).toEqual([torn]);
  });

  it('throws on a hold registered outside the synchronous window in deterministic mode', () => {
    const barrier = createSeekBarrier({ deterministic: true });
    expect(() => barrier.waitUntil({ name: 'late', done: Promise.resolve() })).toThrow(SeekBarrierError);
    expect(() => barrier.waitUntil({ name: '   ', done: Promise.resolve() })).toThrow(SeekBarrierError);
  });

  it('attaches a late hold to a seek still held open by another asset (non-deterministic mode)', async () => {
    const barrier = createSeekBarrier();
    const primary = deferred();
    barrier.addEventListener(SEEK_EVENT, () => {
      barrier.waitUntil({ name: 'video-frame:asset-a', done: primary.promise });
    });
    const seek = barrier.requestSeek(5);

    const secondary = deferred();
    barrier.waitUntil({ name: 'image-decode:asset-b', done: secondary.promise });
    expect(barrier.snapshot().holds).toEqual(['video-frame:asset-a', 'image-decode:asset-b']);

    primary.resolve();
    await Promise.resolve();
    expect(barrier.snapshot().open).toBe(true);
    secondary.resolve();
    await expect(seek).resolves.toMatchObject({
      holds: ['video-frame:asset-a', 'image-decode:asset-b'],
    });
  });
});

describe('late source injection', () => {
  it('re-dispatches the current seek for the same target and waits for the injected source', async () => {
    const barrier = createSeekBarrier({ deterministic: true });
    const events = track(barrier);
    await barrier.requestSeek(4);
    expect(events).toHaveLength(1);

    const injected = deferred();
    barrier.addEventListener(SEEK_EVENT, () => {
      barrier.waitUntil({ name: 'video-frame:asset-late', done: injected.promise });
    });
    const redispatch = barrier.sourceInjected('asset-late');

    expect(events).toHaveLength(2);
    expect(events[1]).toMatchObject({ time: 4, reason: 'source-injected', sourceId: 'asset-late' });
    expect(barrier.snapshot().open).toBe(true);

    injected.resolve();
    const result = await redispatch;
    expect(result).toMatchObject({ time: 4, holds: ['video-frame:asset-late'] });
  });

  it('joins the open seek when the source is injected before the seek completes', async () => {
    const barrier = createSeekBarrier({ deterministic: true });
    const first = deferred();
    const injected = deferred();
    let dispatch = 0;
    barrier.addEventListener(SEEK_EVENT, () => {
      dispatch += 1;
      barrier.waitUntil({
        name: dispatch === 1 ? 'video-frame:asset-a' : 'video-frame:asset-late',
        done: dispatch === 1 ? first.promise : injected.promise,
      });
    });

    const seek = barrier.requestSeek(1);
    const redispatch = barrier.sourceInjected('asset-late');
    expect(dispatch).toBe(2);
    expect(barrier.snapshot().holds).toEqual(['video-frame:asset-a', 'video-frame:asset-late']);

    first.resolve();
    await Promise.resolve();
    expect(barrier.snapshot().open).toBe(true);
    injected.resolve();
    await expect(seek).resolves.toMatchObject({ time: 1 });
    await expect(redispatch).resolves.toMatchObject({ time: 1 });
  });

  it('is a no-op before any seek has been requested', async () => {
    const barrier = createSeekBarrier({ deterministic: true });
    const events = track(barrier);
    await barrier.sourceInjected('asset-late');
    expect(events).toHaveLength(0);
  });
});

describe('teardown', () => {
  it('settles a pending seek when the barrier is disposed with the component', async () => {
    const barrier = createSeekBarrier({ deterministic: true });
    const hold = deferred();
    barrier.addEventListener(SEEK_EVENT, () => {
      barrier.waitUntil({ name: 'video-frame:asset-a', done: hold.promise });
    });
    const seek = barrier.requestSeek(1);
    barrier.dispose();
    await expect(seek).resolves.toMatchObject({ time: 1 });
    expect(barrier.snapshot().open).toBe(false);
  });
});