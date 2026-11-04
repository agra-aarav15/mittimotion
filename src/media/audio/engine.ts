/**
 * WebAudio preview engine + offline mix renderer.
 *
 * Preview: one AudioBufferSourceNode + GainNode per clip, scheduled against the
 * timeline with fades/volume/speed baked into the gain envelope. Export: the same
 * schedule is rendered through an OfflineAudioContext so what you hear is what you
 * mux (the video pipeline never re-implements the mix).
 */
import type { Clip, MediaAsset, Project } from '../../core/types';
import type { AudioEngine } from '../types';
import { decodeAssetAudio } from './waveform';
import { audibleMediaIds, scheduleClip } from './mix';

export interface AudioEngineOptions {
  /** Decoded-buffer loader seam (tests / alternative decoders). */
  loadBuffer?: (asset: MediaAsset) => Promise<AudioBuffer | null>;
  /** Preferred preview sample rate; 0/undefined = browser default. */
  sampleRate?: number;
  /** Output channels for renderMix (default 2). */
  outputChannels?: number;
  /** Extra scheduling latency for preview (seconds, default 0.06). */
  lookahead?: number;
}

interface PreviewNode {
  source: AudioBufferSourceNode;
  gain: GainNode;
}

function abortError(): Error {
  const error = new Error('Audio render aborted');
  error.name = 'AbortError';
  return error;
}

/** {@link AudioEngine} implementation on top of WebAudio. */
export class WebAudioEngine implements AudioEngine {
  private readonly options: AudioEngineOptions;
  private readonly buffers = new Map<string, Promise<AudioBuffer | null>>();
  private project: Project | null = null;
  private context: AudioContext | null = null;
  private nodes: PreviewNode[] = [];
  private playing = false;
  private anchorContextTime = 0;
  private anchorTimelineTime = 0;
  private pausedAt = 0;
  private scheduleToken = 0;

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
    if (context && context.state !== 'closed') void context.close().catch(() => undefined);
    this.project = null;
  }

  /**
   * Render the whole timeline audio to interleaved-channel PCM for the exporter.
   * Returns one Float32Array per output channel (2 by default), each exactly
   * `duration * sampleRate` samples long.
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
    const tracks = new Map(project.tracks.map((track) => [track.id, track]));

    const clipBuffers: Array<{ clip: Clip; buffer: AudioBuffer; segment: NonNullable<ReturnType<typeof scheduleClip>> }> = [];
    for (const clip of project.clips) {
      if (!clip.mediaId) continue;
      if (clip.kind !== 'audio' && clip.kind !== 'video') continue;
      const track = tracks.get(clip.trackId);
      const segment = scheduleClip(clip, 0, track?.muted ?? false);
      if (!segment) continue;
      const buffer = await this.bufferForMedia(clip.mediaId, project);
      if (!buffer) continue;
      clipBuffers.push({ clip, buffer, segment });
    }
    if (opts.signal?.aborted) throw abortError();

    for (const { buffer, segment } of clipBuffers) {
      const offset = Math.min(Math.max(0, segment.offset), Math.max(0, buffer.duration - 1e-6));
      const bufferSeconds = Math.max(0, Math.min(segment.duration * segment.playbackRate, buffer.duration - offset));
      if (bufferSeconds <= 0) continue;

      const source = offline.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = segment.playbackRate;
      const gain = offline.createGain();
      this.applyGainEnvelope(gain.gain, segment.gainPoints, segment.when);
      source.connect(gain).connect(offline.destination);
      source.start(segment.when, offset, bufferSeconds);
    }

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

    const tracks = new Map(project.tracks.map((track) => [track.id, track]));
    type Pending = { segment: NonNullable<ReturnType<typeof scheduleClip>>; buffer: AudioBuffer };
    const pending: Pending[] = [];
    for (const clip of project.clips) {
      if (!clip.mediaId) continue;
      if (clip.kind !== 'audio' && clip.kind !== 'video') continue;
      const track = tracks.get(clip.trackId);
      const segment = scheduleClip(clip, fromTime, track?.muted ?? false);
      if (!segment) continue;
      const buffer = await this.bufferForMedia(clip.mediaId, project);
      if (!buffer) continue;
      pending.push({ segment, buffer });
    }

    // A newer seek/play superseded this schedule while buffers were loading.
    if (token !== this.scheduleToken) return;

    const lookahead = this.options.lookahead ?? 0.06;
    const origin = context.currentTime + lookahead;
    this.anchorContextTime = origin;
    this.anchorTimelineTime = fromTime;
    this.stopNodes();

    for (const { segment, buffer } of pending) {
      const offset = Math.min(Math.max(0, segment.offset), Math.max(0, buffer.duration - 1e-6));
      const bufferSeconds = Math.max(0, Math.min(segment.duration * segment.playbackRate, buffer.duration - offset));
      if (bufferSeconds <= 0) continue;
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = segment.playbackRate;
      const gain = context.createGain();
      this.applyGainEnvelope(gain.gain, segment.gainPoints, segment.when);
      source.connect(gain).connect(context.destination);
      const when = origin + Math.max(0, segment.when - fromTime);
      source.start(when, offset, bufferSeconds);
      this.nodes.push({ source, gain });
    }
  }

  private applyGainEnvelope(
    param: AudioParam,
    points: Array<[number, number]>,
    when: number,
  ): void {
    if (points.length === 0) {
      param.value = 1;
      return;
    }
    const first = points[0]!;
    param.setValueAtTime(first[1], when + first[0]);
    for (let i = 1; i < points.length; i += 1) {
      const [time, value] = points[i]!;
      param.linearRampToValueAtTime(value, when + time);
    }
  }

  private stopNodes(): void {
    for (const { source, gain } of this.nodes) {
      try {
        source.stop();
      } catch {
        // Already stopped; nothing to do.
      }
      try {
        source.disconnect();
        gain.disconnect();
      } catch {
        // Disconnect is best effort.
      }
    }
    this.nodes = [];
  }

  private ensureContext(): AudioContext {
    if (this.context && this.context.state !== 'closed') return this.context;
    const options: AudioContextOptions = {};
    if (this.options.sampleRate && this.options.sampleRate > 0) options.sampleRate = this.options.sampleRate;
    this.context = new AudioContext(options);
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
    const promise = load(asset).catch(() => null);
    this.buffers.set(mediaId, promise);
    return promise;
  }
}

/** Factory used by app wiring and the export pipeline. */
export function createAudioEngine(options: AudioEngineOptions = {}): WebAudioEngine {
  return new WebAudioEngine(options);
}
