/**
 * WebAudio preview engine + offline mix renderer.
 *
 * Preview and export run the SAME mix plan:
 *
 *   project + decoded audio --mixProjectAudio--> MixPlan --buildMixGraph--> nodes
 *
 * Preview schedules that graph on the live AudioContext (with a lookahead so the
 * transport clock can line up), export renders it on an OfflineAudioContext and
 * returns the PCM. Neither path recomputes a gain, pan, filter or duck ramp on
 * its own, so what you hear is what you mux. See src/media/audio/plan.ts for the
 * full contract.
 */
import type { MediaAsset, Project } from '../../core/types';
import type { AudioEngine } from '../types';
import { decodeAssetAudio } from './waveform';
import { buildMixGraph, type GraphBufferSource, type GraphNode, type MixGraphContext, type MixGraphVoiceSpec } from './graph';
import { mixProjectAudio, type MixPlan } from './plan';
import { audibleMediaIds } from './mix';

export interface AudioEngineOptions {
  /** Decoded-buffer loader seam (tests / alternative decoders). */
  loadBuffer?: (asset: MediaAsset) => Promise<AudioBuffer | null>;
  /** Preferred preview sample rate; 0/undefined = browser default. */
  sampleRate?: number;
  /** Output channels for renderMix (default 2). */
  outputChannels?: number;
  /** Extra scheduling latency for preview (seconds, default 0.06). */
  lookahead?: number;
  /** AudioContext factory seam; defaults to `new AudioContext(...)`. */
  createContext?: (options: AudioContextOptions) => AudioContext;
}

function abortError(): Error {
  const error = new Error('Audio render aborted');
  error.name = 'AbortError';
  return error;
}

function contextFactory(options: AudioEngineOptions): (init: AudioContextOptions) => AudioContext {
  if (options.createContext) return options.createContext;
  return (init) => new AudioContext(init);
}

/** {@link AudioEngine} implementation on top of WebAudio. */
export class WebAudioEngine implements AudioEngine {
  private readonly options: AudioEngineOptions;
  private readonly buffers = new Map<string, Promise<AudioBuffer | null>>();
  private project: Project | null = null;
  private context: AudioContext | null = null;
  private activeSources: GraphBufferSource[] = [];
  private playing = false;
  private anchorContextTime = 0;
  private anchorTimelineTime = 0;
  private pausedAt = 0;
  private scheduleToken = 0;
  private masterGain: GraphNode | null = null;
  private analyserL: AnalyserNode | null = null;
  private analyserR: AnalyserNode | null = null;
  private splitter: ChannelSplitterNode | null = null;
  private readonly sampleDataL = new Float32Array(128);
  private readonly sampleDataR = new Float32Array(128);

  constructor(options: AudioEngineOptions = {}) {
    this.options = options;
  }

  /** Current playhead position in timeline seconds (best effort between callbacks). */
  get currentTime(): number {
    if (!this.playing || !this.context) return this.pausedAt;
    return this.anchorTimelineTime + (this.context.currentTime - this.anchorContextTime);
  }

  async sync(project: Project): Promise<void> {
    this.project = project;
    // Warm the decoded buffers so the first play() doesn't stutter.
    const ids = audibleMediaIds(project);
    await Promise.allSettled(ids.map((id) => this.bufferForMedia(id, project)));
  }

  play(fromTime: number): void {
    this.playing = true;
    this.pausedAt = Math.max(0, fromTime);
    this.scheduleToken += 1;
    const token = this.scheduleToken;
    void this.schedulePreview(this.pausedAt, token).catch(() => {
      // A failed preview schedule must not take the editor down; playback state stays
      // paused so the UI can show an honest "audio unavailable" state.
      if (token === this.scheduleToken) {
        this.playing = false;
        this.stopNodes();
      }
    });
  }

  pause(): void {
    this.pausedAt = this.currentTime;
    this.playing = false;
    this.scheduleToken += 1;
    this.stopNodes();
  }

  seek(time: number): void {
    const wasPlaying = this.playing;
    this.pause();
    this.pausedAt = Math.max(0, time);
    if (wasPlaying) this.play(this.pausedAt);
  }

  dispose(): void {
    this.scheduleToken += 1;
    this.playing = false;
    this.stopNodes();
    this.buffers.clear();
    const context = this.context;
    this.context = null;
    this.masterGain = null;
    this.splitter = null;
    this.analyserL = null;
    this.analyserR = null;
    if (context && context.state !== 'closed') void context.close().catch(() => undefined);
    this.project = null;
  }

  /** Live stereo peak & RMS meter levels during preview playback (zero Math.sin simulation). */
  getMeterLevels(): { l: number; r: number; peakL: number; peakR: number; clipped: boolean } {
    if (!this.playing || !this.context || this.context.state !== 'running' || !this.analyserL || !this.analyserR) {
      return { l: 0, r: 0, peakL: 0, peakR: 0, clipped: false };
    }
    this.analyserL.getFloatTimeDomainData(this.sampleDataL);
    this.analyserR.getFloatTimeDomainData(this.sampleDataR);
    let peakL = 0;
    let peakR = 0;
    let sumL = 0;
    let sumR = 0;
    for (let i = 0; i < this.sampleDataL.length; i += 1) {
      const absL = Math.abs(this.sampleDataL[i]!);
      const absR = Math.abs(this.sampleDataR[i]!);
      if (absL > peakL) peakL = absL;
      if (absR > peakR) peakR = absR;
      sumL += absL * absL;
      sumR += absR * absR;
    }
    const rmsL = Math.sqrt(sumL / this.sampleDataL.length);
    const rmsR = Math.sqrt(sumR / this.sampleDataR.length);
    const levelL = Math.min(1, Math.max(0, rmsL * 1.8 + peakL * 0.2));
    const levelR = Math.min(1, Math.max(0, rmsR * 1.8 + peakR * 0.2));
    return {
      l: levelL,
      r: levelR,
      peakL: Math.min(1, peakL),
      peakR: Math.min(1, peakR),
      clipped: peakL >= 0.99 || peakR >= 0.99,
    };
  }

  /**
   * Render the whole timeline audio to one Float32Array per output channel (2 by
   * default), each exactly `duration * sampleRate` samples long.
   *
   * Same plan as preview, rendered offline. Deterministic: no wall clock, no
   * real-time context.
   */
  async renderMix(
    project: Project,
    opts: { sampleRate: number; duration: number; signal?: AbortSignal },
  ): Promise<Float32Array[]> {
    const { sampleRate, duration } = opts;
    if (!(duration > 0) || !(sampleRate > 0)) return [];
    if (opts.signal?.aborted) throw abortError();

    const channels = Math.max(1, this.options.outputChannels ?? 2);
    const length = Math.max(1, Math.ceil(duration * sampleRate));
    const offline = new OfflineAudioContext(channels, length, sampleRate);
    this.project = project;
    const plan = await mixProjectAudio(project, {
      sampleRate,
      duration,
      channels,
      bufferFor: (asset) => this.bufferForMedia(asset.id, project),
    });
    if (opts.signal?.aborted) throw abortError();

    buildMixGraph({
      context: offline as unknown as MixGraphContext,
      plan,
      voices: this.voicesForPlan(project, plan),
      origin: 0,
      fromTime: 0,
    });

    const rendered = await offline.startRendering();
    if (opts.signal?.aborted) throw abortError();
    const result: Float32Array[] = [];
    for (let channel = 0; channel < rendered.numberOfChannels; channel += 1) {
      result.push(rendered.getChannelData(channel).slice());
    }
    return result;
  }

  // -------------------------------------------------------------------------
  // internals
  // -------------------------------------------------------------------------

  private async schedulePreview(fromTime: number, token: number): Promise<void> {
    const project = this.project;
    if (!project) {
      this.playing = false;
      return;
    }
    const context = this.ensureContext();
    await context.resume();

    // One plan for the whole project (ducking needs the full speech envelope,
    // not just what is left after the playhead), then start the graph at the
    // seek position.
    const plan = await mixProjectAudio(project, {
      sampleRate: context.sampleRate || this.options.sampleRate || 48_000,
      duration: this.timelineDuration(project),
      channels: 2,
      bufferFor: (asset) => this.bufferForMedia(asset.id, project),
    });
    const voices = this.voicesForPlan(project, plan);
    if (token !== this.scheduleToken) return;

    this.masterGain = context.createGain();
    this.splitter = context.createChannelSplitter(2);
    this.analyserL = context.createAnalyser();
    this.analyserR = context.createAnalyser();
    this.analyserL.fftSize = 256;
    this.analyserR.fftSize = 256;
    this.splitter.connect(this.analyserL, 0);
    this.splitter.connect(this.analyserR, 1);

    const lookahead = this.options.lookahead ?? 0.06;
    const origin = context.currentTime + lookahead;
    const built = buildMixGraph({
      context: context as unknown as MixGraphContext,
      plan,
      voices,
      origin,
      fromTime: 0,
    });
    if (token !== this.scheduleToken) {
      this.stopSources(built.sources);
      return;
    }
    if (token !== this.scheduleToken) {
      this.stopSources(built.sources);
      return;
    }

    this.stopNodes();
    built.master.connect(this.masterGain);
    this.masterGain.connect(this.splitter);
    this.masterGain.connect(context.destination);
    this.activeSources = built.sources;
    this.anchorContextTime = origin;
    this.anchorTimelineTime = fromTime;
  }

  /** Pair every planned clip with its decoded buffer. */
  private voicesForPlan(project: Project, plan: MixPlan): MixGraphVoiceSpec[] {
    const voices: MixGraphVoiceSpec[] = [];
    for (const track of plan.tracks) {
      for (const clip of track.clips) {
        const buffer = this.peekBuffer(clip.mediaId);
        if (!buffer) continue;
        // The plan is the source of truth; the project lookup only guards against
        // a plan built from a stale project.
        const known = project.clips.some((item) => item.id === clip.clipId);
        if (!known) continue;
        voices.push({ trackId: track.trackId, clip, buffer });
      }
    }
    return voices;
  }

  /** Synchronously read a decoded buffer (the plan already awaited them). */
  private peekBuffer(mediaId: string): AudioBuffer | null {
    const cached = this.bufferCache.get(mediaId);
    return cached ?? null;
  }

  private timelineDuration(project: Project): number {
    let end = 0;
    for (const clip of project.clips) end = Math.max(end, clip.start + clip.duration);
    return end;
  }

  private stopNodes(): void {
    const sources = this.activeSources;
    this.activeSources = [];
    this.stopSources(sources);
  }

  private stopSources(sources: readonly GraphBufferSource[]): void {
    for (const source of sources) {
      try {
        source.stop();
      } catch {
        // Already stopped; nothing to do.
      }
      try {
        source.disconnect();
      } catch {
        // Disconnect is best effort.
      }
    }
  }

  private ensureContext(): AudioContext {
    if (this.context && this.context.state !== 'closed') return this.context;
    const options: AudioContextOptions = {};
    if (this.options.sampleRate && this.options.sampleRate > 0) options.sampleRate = this.options.sampleRate;
    this.context = contextFactory(this.options)(options);
    return this.context;
  }

  private async bufferForMedia(mediaId: string, project: Project): Promise<AudioBuffer | null> {
    const cached = this.buffers.get(mediaId);
    if (cached) return cached;
    const asset = project.media.find((item) => item.id === mediaId);
    if (!asset) return null;
    const load =
      this.options.loadBuffer ??
      (async (target: MediaAsset) => {
        const decoded = await decodeAssetAudio(target);
        return decoded?.buffer ?? null;
      });
    const promise = load(asset)
      .then((buffer) => {
        if (buffer && buffer.duration > 0) this.bufferCache.set(mediaId, buffer);
        return buffer;
      })
      .catch(() => null);
    this.buffers.set(mediaId, promise);
    return promise;
  }

  private readonly bufferCache = new Map<string, AudioBuffer>();
}

  /** Factory used by app wiring and the export pipeline. */
export function createAudioEngine(options: AudioEngineOptions = {}): WebAudioEngine {
  return new WebAudioEngine(options);
}
