/**
 * Asset readiness gate: "the frame is not capturable until the last asset lands".
 *
 * Modelled on the THREE.DefaultLoadingManager hook HyperFrames uses to gate a
 * capture: producers call `begin()`/`track()` when they start a piece of async
 * work (video frame decode, image decode, motion sub-frame sample, texture
 * upload), the manager fires `onIdle` when the last one lands, and a capture
 * awaits `whenReady()` before reading the frame source. Our compositor path is
 * synchronous, so the gate is what lets export (and the preview monitor) await
 * the async half without putting an await inside the render contract.
 *
 * Additive by design: with nothing registered `whenReady()` resolves
 * immediately, so a producer that never uses the gate behaves exactly as before.
 * A rejected asset counts as landed — the compositor draws its slate, and a
 * broken decode must never wedge every later frame.
 */

/**
 * What kind of asset is pending. The four types the capture path knows about;
 * the string arm leaves room for host-specific kinds without a second registry.
 */
export type ReadinessKind =
  | 'video-frame'
  | 'image-decode'
  | 'motion-sample'
  | 'webgl-texture'
  | (string & {});

export interface ReadinessEntry {
  readonly kind: ReadinessKind;
  readonly id: string;
  /** Registration order inside the gate (deterministic, no clock). */
  readonly order: number;
}

export interface ReadinessGateOptions {
  /** First pending asset of an idle -> busy transition (DefaultLoadingManager.onStart). */
  onStart?: () => void;
  /** Last pending asset landed (DefaultLoadingManager.onLoad / our capture hook). */
  onIdle?: () => void;
  /** A tracked promise rejected; it has already been released when this runs. */
  onError?: (entry: ReadinessEntry, error: unknown) => void;
}

export interface ReadinessGate {
  /** True while at least one asset is pending. */
  readonly busy: boolean;
  /**
   * Register a pending asset and get its release. Registering the same
   * kind+id twice folds into one entry (paired start/end, like the loading
   * manager) and returns an equivalent release.
   */
  begin(kind: ReadinessKind, id: string): () => void;
  /**
   * Register `work` as a pending asset; it is released automatically when the
   * promise settles (fulfilled or rejected) and the original promise is
   * returned so callers can still await it.
   */
  track<T>(kind: ReadinessKind, id: string, work: Promise<T>): Promise<T>;
  /** Resolves when every asset registered so far has landed. Never rejects. */
  whenReady(): Promise<void>;
  /** Snapshot of what is still pending, in registration order. */
  pending(): readonly ReadinessEntry[];
  /**
   * Drop every pending entry at teardown. Waiters are unblocked, but unlike a
   * natural completion this does not fire `onIdle`.
   */
  reset(): void;
}

interface MutableEntry extends ReadinessEntry {
  readonly release: () => void;
}

class ReadinessGateImpl implements ReadinessGate {
  private readonly entries = new Map<string, MutableEntry>();
  private idlePromise: Promise<void> | null = null;
  private idleResolve: (() => void) | null = null;
  private order = 0;
  private readonly options: ReadinessGateOptions;

  constructor(options: ReadinessGateOptions) {
    this.options = options;
  }

  get busy(): boolean {
    return this.entries.size > 0;
  }

  begin(kind: ReadinessKind, id: string): () => void {
    const key = entryKey(kind, id);
    const existing = this.entries.get(key);
    if (existing) return existing.release;

    const wasIdle = this.entries.size === 0;
    const entry: MutableEntry = {
      kind,
      id,
      order: (this.order += 1),
      release: () => this.release(key),
    };
    this.entries.set(key, entry);
    if (wasIdle) {
      this.idlePromise = new Promise<void>((resolve) => {
        this.idleResolve = resolve;
      });
      this.options.onStart?.();
    }
    return entry.release;
  }

  track<T>(kind: ReadinessKind, id: string, work: Promise<T>): Promise<T> {
    const release = this.begin(kind, id);
    const entry = this.entries.get(entryKey(kind, id));
    // Attach handlers before returning: an ignored tracked promise must not
    // surface as an unhandled rejection, and a failure must release the gate.
    work.then(release, (error: unknown) => {
      release();
      if (entry) this.options.onError?.(entry, error);
    });
    return work;
  }

  whenReady(): Promise<void> {
    if (this.entries.size === 0) return Promise.resolve();
    return this.idlePromise ?? Promise.resolve();
  }

  pending(): readonly ReadinessEntry[] {
    return [...this.entries.values()]
      .sort((a, b) => a.order - b.order)
      .map((entry) => ({ kind: entry.kind, id: entry.id, order: entry.order }));
  }

  reset(): void {
    this.entries.clear();
    this.order = 0;
    const resolve = this.idleResolve;
    this.idleResolve = null;
    this.idlePromise = null;
    resolve?.();
  }

  private release(key: string): void {
    if (!this.entries.delete(key)) return;
    if (this.entries.size > 0) return;
    // Last asset landed: the capture may now read the frame source.
    this.options.onIdle?.();
    const resolve = this.idleResolve;
    this.idleResolve = null;
    this.idlePromise = null;
    resolve?.();
  }
}

function entryKey(kind: ReadinessKind, id: string): string {
  return `${kind}\u0000${id}`;
}

/** Create an asset-readiness gate. One per capture surface (export, preview monitor). */
export function createReadinessGate(options: ReadinessGateOptions = {}): ReadinessGate {
  return new ReadinessGateImpl(options);
}