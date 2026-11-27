/**
 * Asset readiness gate: the capture promise resolves only after the last asset.
 *
 * Acceptance case (c): readiness resolves only after the last registered asset.
 * The rest covers the guarantees the export wire depends on: dedupe, rejection
 * still releasing, and idle being a no-op.
 */
import { describe, expect, it, vi } from 'vitest';
import { createReadinessGate, type ReadinessEntry } from '../readiness';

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

describe('readiness gate', () => {
  it('resolves whenReady only after the last registered asset lands', async () => {
    const gate = createReadinessGate();
    const video = gate.begin('video-frame', 'asset-video');
    const image = gate.begin('image-decode', 'asset-image');

    let ready = false;
    void gate.whenReady().then(() => {
      ready = true;
    });

    await Promise.resolve();
    expect(ready).toBe(false);
    expect(gate.busy).toBe(true);
    expect(gate.pending().map((entry) => entry.id)).toEqual(['asset-video', 'asset-image']);

    video();
    await Promise.resolve();
    expect(ready).toBe(false);

    image();
    await Promise.resolve();
    expect(ready).toBe(true);
    expect(gate.busy).toBe(false);
    expect(gate.pending()).toEqual([]);
    // The release is idempotent, so an owner may also drop it from a catch path.
    image();
    expect(gate.busy).toBe(false);
  });

  it('resolves whenReady immediately when nothing is pending', async () => {
    const gate = createReadinessGate();
    await expect(gate.whenReady()).resolves.toBeUndefined();
  });

  it('tracks a promise and releases it only when the work settles', async () => {
    const gate = createReadinessGate();
    const work = deferred<string>();
    const tracked = gate.track('video-frame', 'asset-a', work.promise);
    expect(tracked).toBe(work.promise);
    expect(gate.busy).toBe(true);

    let ready = false;
    void gate.whenReady().then(() => {
      ready = true;
    });
    await Promise.resolve();
    expect(ready).toBe(false);

    work.resolve('frame');
    await tracked;
    await Promise.resolve();
    expect(ready).toBe(true);
  });

  it('releases a tracked rejection so a failed decode cannot stall the capture', async () => {
    const errors: Array<{ entry: ReadinessEntry; error: unknown }> = [];
    const gate = createReadinessGate({
      onError: (entry, error) => errors.push({ entry, error }),
    });
    const work = deferred();
    const tracked = gate.track('image-decode', 'asset-broken', work.promise);
    const failure = new Error('decode failed');
    work.reject(failure);

    await expect(tracked).rejects.toBe(failure);
    await Promise.resolve();
    expect(gate.busy).toBe(false);
    expect(errors).toHaveLength(1);
    expect(errors[0].entry).toMatchObject({ kind: 'image-decode', id: 'asset-broken' });
    expect(errors[0].error).toBe(failure);
  });

  it('folds the same kind+id into one pending entry', () => {
    const gate = createReadinessGate();
    const first = gate.begin('motion-sample', 'clip-1');
    const second = gate.begin('motion-sample', 'clip-1');
    expect(gate.pending()).toHaveLength(1);

    first();
    expect(gate.busy).toBe(false);
    // The second release points at the same entry and is a safe no-op.
    second();
    expect(gate.busy).toBe(false);
  });

  it('fires onStart on idle -> busy and onIdle on busy -> idle exactly once per batch', async () => {
    const onStart = vi.fn();
    const onIdle = vi.fn();
    const gate = createReadinessGate({ onStart, onIdle });
    expect(onStart).not.toHaveBeenCalled();

    const first = gate.begin('video-frame', 'a');
    const second = gate.begin('webgl-texture', 'b');
    expect(onStart).toHaveBeenCalledTimes(1);

    first();
    expect(onIdle).not.toHaveBeenCalled();
    second();
    expect(onIdle).toHaveBeenCalledTimes(1);

    const third = gate.begin('image-decode', 'c');
    expect(onStart).toHaveBeenCalledTimes(2);
    third();
    expect(onIdle).toHaveBeenCalledTimes(2);
  });

  it('re-arms a fresh whenReady promise after an idle batch', async () => {
    const gate = createReadinessGate();
    const first = gate.begin('video-frame', 'a');
    const firstReady = gate.whenReady();
    first();
    await firstReady;

    const pending = deferred();
    const tracked = gate.track('video-frame', 'b', pending.promise);
    let secondReady = false;
    void gate.whenReady().then(() => {
      secondReady = true;
    });
    await Promise.resolve();
    expect(secondReady).toBe(false);
    pending.resolve();
    await tracked;
    await Promise.resolve();
    expect(secondReady).toBe(true);
  });

  it('unblocks waiters and drops entries on reset without firing onIdle', async () => {
    const onIdle = vi.fn();
    const gate = createReadinessGate({ onIdle });
    gate.begin('video-frame', 'a');
    let ready = false;
    const wait = gate.whenReady().then(() => {
      ready = true;
    });
    gate.reset();
    await wait;
    expect(ready).toBe(true);
    expect(gate.busy).toBe(false);
    expect(onIdle).not.toHaveBeenCalled();
  });
});