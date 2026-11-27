/**
 * Frame-accurate seek barrier: one seek, many holds.
 *
 * Preview and export used to each decide "is this frame ready?" on their own, so
 * a capture could happen while a video seek, an image decode or a texture upload
 * was still in flight, which paints a blank or stale frame. Here a seek is one
 * dispatch (`mm-seek`) for a target time; everything that has to land for that
 * frame registers a NAMED HOLD while the dispatch is running, and the seek is
 * not complete until the last hold has released.
 *
 * The synchronous `waitUntil()` contract is the point, mirroring the capture
 * barrier heygen-com/hyperframes uses: if a listener awaited anything before
 * registering its hold, the barrier could settle between the dispatch returning
 * and the hold being added, and the capture would read a stale frame. Holds
 * therefore register synchronously and own a promise; nothing here schedules a
 * timer, polls, or reads the wall clock, so the test path is the browser path
 * (tests pass `deterministic: true` to prove the synchronous window is enforced).
 *
 * Re-dispatch: a video element can be created after the seek it belongs to
 * completed ("late source"). `sourceInjected()` re-fires `mm-seek` for the
 * current target so the new element is seeked too. Ordinary requests for the
 * same target are deduped: a target time fires at most once until a different
 * target is requested.
 *
 * The module only relies on `addEventListener` / a synchronous dispatch to its
 * listeners, so it runs in Node tests without a DOM.
 */

/** Event name the barrier dispatches to its listeners. */
export const SEEK_EVENT = 'mm-seek';

export type SeekReason = 'request' | 'source-injected';

/** One `mm-seek` dispatch. Plain object: no DOM Event assumptions. */
export interface SeekDispatch {
  readonly type: typeof SEEK_EVENT;
  /** Target timeline time in seconds. */
  readonly time: number;
  /** Monotonic dispatch counter; requests and re-dispatches both increment it. */
  readonly epoch: number;
  readonly reason: SeekReason;
  /** Asset that made a re-dispatch necessary, when the caller knows it. */
  readonly sourceId?: string;
}

export type SeekListener = (event: SeekDispatch) => void;

/** A named async dependency of the seek currently being dispatched. */
export interface SeekHold {
  /** Unique within its seek, e.g. `video-frame:asset-id`. Duplicate names fold into one. */
  readonly name: string;
  /** Settles when the dependency landed. Rejection counts as landed (see below). */
  readonly done: Promise<unknown>;
}

/** What a completed seek reports back to whoever awaited it. */
export interface SeekResult {
  readonly time: number;
  /** Epoch of the most recent dispatch for this seek. */
  readonly epoch: number;
  /** Names of every hold registered for it; empty when nothing had to land. */
  readonly holds: readonly string[];
}

export interface SeekBarrierOptions {
  /**
   * Deterministic mode for tests: no timer is ever scheduled (true in every
   * mode), and a hold registered outside the synchronous dispatch window throws
   * instead of attaching to whatever seek happens to still be open.
   */
  deterministic?: boolean;
  /**
   * Receives errors thrown by a seek listener. Listeners are isolated from each
   * other so one broken seek consumer cannot hold the frame open forever; without
   * a hook the error is recorded nowhere, so integrators that care pass one.
   */
  onListenerError?: (error: unknown, event: SeekDispatch) => void;
}

export interface SeekBarrierSnapshot {
  /** Last requested target time, null before the first request. */
  readonly time: number | null;
  /** Last dispatch epoch. */
  readonly epoch: number;
  /** True while the current seek still has an open seat. */
  readonly open: boolean;
  /** Names of the holds still open on the current seek. */
  readonly holds: readonly string[];
}

export interface SeekBarrier {
  /**
   * Request a seek to `time`. Repeated requests for the same target while it is
   * still open share one dispatch; a settled target is not re-dispatched.
   */
  requestSeek(time: number): Promise<SeekResult>;
  /**
   * Re-fire `mm-seek` for the current target because a source (usually a lazily
   * created <video>) has just become available. This is the one documented way
   * to get a second dispatch for the same target.
   */
  sourceInjected(sourceId?: string): Promise<SeekResult>;
  /**
   * Register a hold for the seek being dispatched. MUST be called synchronously
   * inside an `mm-seek` listener (or, outside deterministic mode, while a seek
   * held open by another asset is still open).
   */
  waitUntil(hold: SeekHold): void;
  addEventListener(type: typeof SEEK_EVENT, listener: SeekListener): void;
  removeEventListener(type: typeof SEEK_EVENT, listener: SeekListener): void;
  /** Diagnostic snapshot; also what preview uses to redraw exactly once. */
  snapshot(): SeekBarrierSnapshot;
  /** Settle every open seek and drop listeners. Safe to call twice. */
  dispose(): void;
}

/** Misuse of the barrier (late hold, non-finite time, use after dispose). */
export class SeekBarrierError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SeekBarrierError';
  }
}

interface OpenSeek {
  readonly time: number;
  readonly holds: Map<string, Promise<unknown>>;
  readonly holdNames: Set<string>;
  readonly promise: Promise<SeekResult>;
  readonly resolve: (result: SeekResult) => void;
  settled: boolean;
  dispatchDepth: number;
  epoch: number;
}

interface SettledSeek {
  readonly time: number;
  readonly promise: Promise<SeekResult>;
  readonly result: SeekResult;
}

class SeekBarrierImpl implements SeekBarrier {
  private readonly listeners = new Set<SeekListener>();
  private readonly open = new Map<number, OpenSeek>();
  private readonly deterministic: boolean;
  private readonly onListenerError: ((error: unknown, event: SeekDispatch) => void) | undefined;
  private dispatching: OpenSeek | null = null;
  private lastTarget: number | null = null;
  private lastSettled: SettledSeek | null = null;
  private epoch = 0;
  private disposed = false;

  constructor(options: SeekBarrierOptions = {}) {
    this.deterministic = options.deterministic === true;
    this.onListenerError = options.onListenerError;
  }

  requestSeek(time: number): Promise<SeekResult> {
    if (!Number.isFinite(time)) {
      throw new SeekBarrierError(`requestSeek() needs a finite target time, got ${String(time)}.`);
    }
    if (this.disposed) return Promise.resolve({ time, epoch: this.epoch, holds: [] });

    // A request for the target that is already loading is the same seek, not a
    // new one. A settled target is only re-used when it is also the most recent
    // request: moving the playhead back to an older time is a real seek again.
    const open = this.open.get(time);
    if (open) return open.promise;
    if (this.lastTarget === time && this.lastSettled && this.lastSettled.time === time) {
      return this.lastSettled.promise;
    }

    const seat = this.openSeek(time);
    this.dispatch(seat, 'request');
    this.settleIfIdle(seat);
    return seat.promise;
  }

  sourceInjected(sourceId?: string): Promise<SeekResult> {
    if (this.disposed || this.lastTarget === null) {
      return Promise.resolve({ time: this.lastTarget ?? 0, epoch: this.epoch, holds: [] });
    }
    const time = this.lastTarget;
    // Re-use the open seat when the seek is still held open, so the injected
    // source's hold joins the seek it actually belongs to. Otherwise this is a
    // new seat for the same target — the explicit re-dispatch.
    const seat = this.open.get(time) ?? this.openSeek(time);
    this.dispatch(seat, 'source-injected', sourceId);
    this.settleIfIdle(seat);
    return seat.promise;
  }

  waitUntil(hold: SeekHold): void {
    // The synchronous window: this is why callers must not await before
    // registering. Outside deterministic mode a hold may still attach while the
    // seek is open because some other asset is holding it; the producer then
    // cannot have been the only dependency.
    const seat = this.dispatching ?? (this.deterministic ? null : (this.lastTarget === null ? null : this.open.get(this.lastTarget) ?? null));
    if (!seat || seat.settled) {
      throw new SeekBarrierError(
        'waitUntil() must be called synchronously from an mm-seek listener; ' +
          'a hold registered after the dispatch window would be missed.',
      );
    }
    const name = hold.name.trim();
    if (name.length === 0) throw new SeekBarrierError('waitUntil() needs a non-empty hold name.');
    if (seat.holds.has(name)) return;
    seat.holds.set(name, hold.done);
    seat.holdNames.add(name);
    const release = (): void => {
      if (!seat.holds.delete(name)) return;
      this.settleIfIdle(seat);
    };
    // A rejected hold still releases: an asset that cannot decode must not wedge
    // every later frame. The compositor draws its slate instead.
    void hold.done.then(release, release);
  }

  addEventListener(_type: typeof SEEK_EVENT, listener: SeekListener): void {
    this.listeners.add(listener);
  }

  removeEventListener(_type: typeof SEEK_EVENT, listener: SeekListener): void {
    this.listeners.delete(listener);
  }

  snapshot(): SeekBarrierSnapshot {
    const current = this.dispatching ?? (this.lastTarget === null ? null : this.open.get(this.lastTarget) ?? null);
    return {
      time: this.lastTarget,
      epoch: this.epoch,
      open: current !== null && !current.settled,
      holds: current ? [...current.holds.keys()] : [],
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.listeners.clear();
    for (const seat of this.open.values()) this.finish(seat);
    this.open.clear();
    this.dispatching = null;
  }

  // -------------------------------------------------------------------------
  // internals
  // -------------------------------------------------------------------------

  private openSeek(time: number): OpenSeek {
    let resolve!: (result: SeekResult) => void;
    const promise = new Promise<SeekResult>((settle) => {
      resolve = settle;
    });
    const seat: OpenSeek = {
      time,
      holds: new Map(),
      holdNames: new Set(),
      promise,
      resolve,
      settled: false,
      dispatchDepth: 0,
      epoch: this.epoch,
    };
    this.open.set(time, seat);
    this.lastTarget = time;
    return seat;
  }

  private dispatch(seat: OpenSeek, reason: SeekReason, sourceId?: string): void {
    this.epoch += 1;
    seat.epoch = this.epoch;
    const event: SeekDispatch = {
      type: SEEK_EVENT,
      time: seat.time,
      epoch: this.epoch,
      reason,
      ...(sourceId === undefined ? {} : { sourceId }),
    };

    const previous = this.dispatching;
    this.dispatching = seat;
    seat.dispatchDepth += 1;
    try {
      // Copy so a listener that adds/removes listeners mid-dispatch is safe.
      for (const listener of [...this.listeners]) {
        try {
          listener(event);
        } catch (error) {
          this.onListenerError?.(error, event);
        }
      }
    } finally {
      seat.dispatchDepth -= 1;
      this.dispatching = previous;
    }
  }

  private settleIfIdle(seat: OpenSeek): void {
    if (seat.settled || seat.dispatchDepth > 0 || seat.holds.size > 0) return;
    this.finish(seat);
  }

  private finish(seat: OpenSeek): void {
    if (seat.settled) return;
    seat.settled = true;
    const result: SeekResult = {
      time: seat.time,
      epoch: seat.epoch,
      holds: [...seat.holdNames],
    };
    if (this.open.get(seat.time) === seat) this.open.delete(seat.time);
    this.lastSettled = { time: seat.time, promise: seat.promise, result };
    seat.resolve(result);
  }
}

/** Create a seek barrier. One instance per capture surface (preview monitor, export). */
export function createSeekBarrier(options: SeekBarrierOptions = {}): SeekBarrier {
  return new SeekBarrierImpl(options);
}