/**
 * MP4 / WebM exporter.
 *
 * Pipeline: per output frame -> pre-decode exact source frames (mediabunny + WebCodecs
 * decode) -> core FrameRenderer (injected; the only compositor) -> CanvasSource ->
 * VideoEncoder H.264/VP9/AV1 -> mux with AAC/Opus audio via mediabunny -> bytes.
 *
 * Audio-only presets (`videoCodec: null`) skip the video encoder entirely and mux
 * the mixed audio track alone (`.m4a` for AAC-in-MP4, `.webm` for Opus-in-WebM).
 *
 * Contract surface: {@link Exporter} / ExportRequest / ExportResult from src/media/types.
 * App wiring: `createExporter({ renderer, motion, bridge, save })`.
 */
import {
  AudioBufferSource,
  BufferTarget,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  Quality,
  WebMOutputFormat,
  canEncodeVideo,
} from 'mediabunny';
import type { FrameRenderer, MotionDrawer } from '../core/renderer';
import { defaultFrameRenderer } from '../core/render';
import { createReadinessGate } from '../core/render/readiness';
import type {
  AudioEngine,
  ExportProgress,
  ExportRequest,
  ExportResult,
  ExportVerification,
  Exporter,
} from '../media/types';
import {
  encodedDurationFor,
  frameCountFor,
  timeForFrame,
  timelineDuration,
} from '../media/exportMath';
import {
  createFrameSource,
  sourceTimeForTimeline,
  type ExportFrameSource,
} from '../media/decode';
import { projectHasAudibleAudio } from '../media/audio/mix';
import { createAudioEngine } from '../media/audio/engine';
import { pickExportAudioCodec, type AudioCodecChoice } from './audioCodecs';
import { ExportConfigurationError, ExportUnsupportedError } from './errors';
import {
  DEFAULT_AUDIO_BITRATE_KBPS,
  audioCodecLabel,
  presetExtension,
  presetMime,
  resolvePresetConfig,
  videoCodecLabel,
} from './presetConfig';
import { verifyExport } from './verify';

/** Default output sample rate for the mix; matches ProjectSettings default. */
export const EXPORT_SAMPLE_RATE = 48_000;

/** Thrown when the caller aborts via AbortSignal. */
export class ExportCancelledError extends Error {
  constructor(message = 'Export cancelled') {
    super(message);
    this.name = 'ExportCancelledError';
  }
}

/** Save sink injected by the app (platform bridge saveExport lives here). */
export type ExportSaver = (
  result: Pick<ExportResult, 'blob' | 'fileName' | 'mime' | 'bytes' | 'duration' | 'verification'>,
) => Promise<string | null | undefined>;

/** Minimal bridge surface needed for saving (platform-shell's PlatformBridge fits). */
export interface ExportSaveBridge {
  saveExport(defaultName: string, blob: Blob): Promise<string | null>;
}

/** Where the export wall time went, in milliseconds (sums of awaited work). */
export interface ExportProfile {
  frames: number;
  /** audio mix + codec choice */
  audioMs: number;
  /** waiting for source frames (WebCodecs decode + image resolve) */
  decodeMs: number;
  /** synchronous compositor render into the export canvas */
  renderMs: number;
  /** canvas capture + H.264/VP9/AV1 encode backpressure (`videoSource.add`) */
  encodeMs: number;
  /** container finalise, verification probe and save sink */
  muxMs: number;
  totalMs: number;
}

export interface ExporterOptions {
  /** Compositor: defaults to the core renderer (same pixels as preview). */
  renderer?: FrameRenderer;
  /** Optional timing summary (benchmarks / diagnostics); called once per export. */
  onProfile?: (profile: ExportProfile) => void;
  /** Motion drawer; pass `@/motion`'s drawer once wired. Missing motion clips are skipped. */
  motion?: MotionDrawer;
  /** Frame source override (tests/harness); defaults to the export-mode mediabunny source. */
  frameSource?: ExportFrameSource;
  /** Audio engine override; defaults to a fresh WebAudio engine. */
  audioEngine?: AudioEngine;
  /** Explicit save function (highest priority). */
  save?: ExportSaver;
  /** Platform bridge used for `saveExport` when no explicit save is provided. */
  bridge?: ExportSaveBridge | null;
}

/** Motion stub: draws nothing, used when the app has not wired motion yet. */
const NO_MOTION: MotionDrawer = {
  draw: () => undefined,
  has: () => false,
};

/**
 * Exporter implementation. One instance can export many projects; per-export state is
 * local so concurrent exports don't share encoders.
 */
export class MediabunnyExporter implements Exporter {
  private readonly options: ExporterOptions;

  constructor(options: ExporterOptions = {}) {
    this.options = options;
  }

  async exportProject(request: ExportRequest): Promise<ExportResult> {
    const { project, preset, outputName, onProgress, signal } = request;
    const profileStart = performance.now();
    const profile: ExportProfile = {
      frames: 0,
      audioMs: 0,
      decodeMs: 0,
      renderMs: 0,
      encodeMs: 0,
      muxMs: 0,
      totalMs: 0,
    };
    const emit = (progress: ExportProgress): void => {
      try {
        onProgress?.(progress);
      } catch {
        // A broken progress listener must not break the export.
      }
    };
    const throwIfAborted = (): void => {
      if (signal?.aborted) throw new ExportCancelledError();
    };

    emit({ stage: 'prepare', progress: 0, message: 'Checking export settings' });

    // Typed errors: unsupported container/codec pairs fail before any encoding,
    // instead of being silently swapped for a different format.
    const config = resolvePresetConfig(preset);
    const videoConfig = config.video;

    const duration = timelineDuration(project.clips);
    if (!(duration > 0)) {
      throw new ExportConfigurationError(
        'empty-timeline',
        'Timeline is empty: add at least one clip before exporting.',
      );
    }
    const framesTotal = videoConfig ? frameCountFor(duration, videoConfig.fps) : 0;
    if (videoConfig && framesTotal <= 0) {
      throw new ExportConfigurationError(
        'invalid-preset',
        'Timeline duration is too short to export a single frame.',
      );
    }

    if (videoConfig) {
      const encodable = await canEncodeVideo(videoConfig.codec, {
        width: videoConfig.width,
        height: videoConfig.height,
        frameRate: videoConfig.fps,
        quality: new Quality({ bitrate: videoConfig.bitrateBps }),
      });
      if (!encodable) {
        throw new ExportUnsupportedError(
          'video-codec',
          `This browser cannot encode ${videoCodecLabel(videoConfig.codec)} at ` +
            `${videoConfig.width}\u00d7${videoConfig.height} ${videoConfig.fps} fps. ` +
            'Try a smaller preset or the WebM format.',
          {
            container: config.container,
            videoCodec: videoConfig.codec,
            width: videoConfig.width,
            height: videoConfig.height,
            fps: videoConfig.fps,
          },
        );
      }
    }
    throwIfAborted();
    emit({ stage: 'prepare', progress: 0.05, framesDone: 0, framesTotal, message: 'Preparing encoders' });

    const renderer = this.options.renderer ?? defaultFrameRenderer;
    const motion = this.options.motion ?? NO_MOTION;
    // One readiness gate per export. Decode registers every video frame and image
    // it is asked to resolve; the frame loop below awaits this gate before the
    // (synchronous) compositor captures, so an output frame can never read a
    // source that has not landed. With no pending asset it resolves immediately.
    const readiness = createReadinessGate();
    // Audio-only exports have no frames to decode, so don't spin up the video source.
    const ownsFrameSource = videoConfig !== null && !this.options.frameSource;
    const frameSource: ExportFrameSource | null = videoConfig
      ? this.options.frameSource ?? createFrameSource({ mode: 'export', cacheSize: 6, readiness })
      : null;
    const ownsAudioEngine = !this.options.audioEngine;
    const audioEngine = this.options.audioEngine ?? createAudioEngine({ outputChannels: 2 });

    let output: Output<Mp4OutputFormat | WebMOutputFormat, BufferTarget> | null = null;
    let videoSource: CanvasSource | null = null;
    let audioSource: AudioBufferSource | null = null;
    let cancelled = false;

    try {
      if (frameSource) await frameSource.prepare(project);
      const audioStart = performance.now();

      // --- audio: mix first so the export fails fast if audio is impossible ---
      let pcm: Float32Array[] = [];
      let audioChoice: AudioCodecChoice | null = null;
      let framesDone = 0;
      const audioConfig = config.audio;
      if (audioConfig) {
        const hasAudibleAudio = projectHasAudibleAudio(project);
        if (!hasAudibleAudio) {
          if (config.audioOnly) {
            throw new ExportConfigurationError(
              'no-audio',
              'This preset is audio-only, but the project has no audible audio. Add or unmute an audio clip first.',
            );
          }
        } else {
          emit({ stage: 'audio', progress: 0.06, message: 'Mixing audio' });
          try {
            pcm = await audioEngine.renderMix(project, {
              sampleRate: EXPORT_SAMPLE_RATE,
              duration,
              signal,
            });
          } catch (error) {
            if (signal?.aborted) throw new ExportCancelledError();
            if (config.audioOnly) {
              throw new ExportConfigurationError(
                'audio-unavailable',
                `Audio-only export could not mix the timeline: ${
                  error instanceof Error ? error.message : String(error)
                }`,
              );
            }
            // Audio failure is not fatal for video: export video-only and label it honestly.
            emit({ stage: 'audio', progress: 0.12, message: `Audio mix failed: ${String(error)}` });
            pcm = [];
          }
          throwIfAborted();

          const audible = pcm.length > 0 && channelsHaveSignal(pcm);
          if (!audible && config.audioOnly) {
            throw new ExportConfigurationError(
              'no-audio',
              'The exported audio mix is silent; there is nothing to write for an audio-only preset.',
            );
          }
          if (audible) {
            if (config.audioOnly) {
              // Pin the preset's codec: a .m4a file must never be silently written as Opus.
              audioChoice = await pickExportAudioCodec(
                config.container,
                EXPORT_SAMPLE_RATE,
                pcm.length,
                audioConfig.codec,
              );
              if (!audioChoice || audioChoice.codec !== audioConfig.codec) {
                throw new ExportUnsupportedError(
                  'audio-codec',
                  `This browser cannot encode ${audioCodecLabel(audioConfig.codec)} audio for an audio-only ` +
                    `${config.container.toUpperCase()} file. Try the other audio preset.`,
                  { container: config.container, audioCodec: audioConfig.codec },
                );
              }
            } else {
              audioChoice = await pickExportAudioCodec(config.container, EXPORT_SAMPLE_RATE, pcm.length);
            }
          }
          emit({
            stage: 'audio',
            progress: 0.15,
            message: audioChoice
              ? `Audio: ${audioChoice.codec.toUpperCase()}${
                  audioChoice.usedExtension ? ' (extension encoder)' : ''
                }`
              : 'Audio: unavailable, exporting video only',
          });
        }
      }

      profile.audioMs = performance.now() - audioStart;

      // --- set up muxer + encoders ---
      const target = new BufferTarget();
      const format =
        config.container === 'webm'
          ? new WebMOutputFormat()
          : new Mp4OutputFormat({ fastStart: 'in-memory' });
      output = new Output({ format, target });

      // The compositor contract takes a CanvasRenderingContext2D, so export renders into
      // a DOM canvas (available in every shell we ship: Electron, Capacitor WebView, browser).
      let renderCtx: CanvasRenderingContext2D | null = null;
      if (videoConfig) {
        const canvas = document.createElement('canvas');
        canvas.width = videoConfig.width;
        canvas.height = videoConfig.height;
        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) throw new Error('Could not create the export canvas context.');
        renderCtx = ctx;
        videoSource = new CanvasSource(canvas, {
          codec: videoConfig.codec,
          quality: new Quality({ bitrate: videoConfig.bitrateBps }),
          keyFrameInterval: 2,
          latencyMode: 'quality',
        });
        output.addVideoTrack(videoSource, { frameRate: videoConfig.fps });
      }

      if (audioChoice && pcm.length > 0) {
        audioSource = new AudioBufferSource({
          codec: audioChoice.codec,
          quality: new Quality({
            bitrate: audioConfig?.bitrateBps ?? DEFAULT_AUDIO_BITRATE_KBPS * 1000,
          }),
        });
        output.addAudioTrack(audioSource, {});
      }

      await output.start();
      throwIfAborted();

      // --- audio encode (one contiguous buffer) ---
      if (audioSource && pcm.length > 0) {
        const audioBuffer = audioBufferFromChannels(pcm, EXPORT_SAMPLE_RATE);
        await audioSource.add(audioBuffer);
        audioSource.close();
        audioSource = null;
        if (config.audioOnly) {
          emit({ stage: 'audio', progress: 0.45, framesDone, framesTotal, message: 'Audio track encoded' });
        }
      }

      // --- video frame loop (skipped entirely for audio-only presets) ---
      const mediaClips = new Map(
        project.clips
          .filter((clip) => clip.kind === 'video' || clip.kind === 'image')
          .map((clip) => [clip.id, clip] as const),
      );
      const mediaById = new Map(project.media.map((asset) => [asset.id, asset] as const));
      if (videoConfig && videoSource && frameSource && renderCtx) {
        const { width, height, fps } = videoConfig;
        const renderSize = { width, height };
        const frameDuration = 1 / fps;
        const videoTrack = videoSource;
        const source = frameSource;
        const ctx = renderCtx;
        for (let frame = 0; frame < framesTotal; frame += 1) {
          if (signal?.aborted) throw new ExportCancelledError();
          const time = timeForFrame(frame, fps);
          const decodeStart = performance.now();

          // Pre-decode every visible media clip so the sync compositor draws real frames.
          const active = renderer.activeClips(project, time);
          for (const clip of active) {
            if (!mediaClips.has(clip.id)) continue;
            const sourceTime = sourceTimeForTimeline(clip, time);
            if (clip.kind === 'image') {
              const asset = clip.mediaId ? mediaById.get(clip.mediaId) : undefined;
              if (asset && source.imageForAsset) await source.imageForAsset(asset);
              continue;
            }
            await source.getFrameAsync(clip, sourceTime, renderSize);
          }
          // Capture gate: the compositor below is synchronous, so every source
          // frame this output frame reads must have landed (or failed) first.
          // Decode registered its work with the gate above; nothing pending
          // means this is already resolved and the loop is unchanged.
          await readiness.whenReady();
          profile.decodeMs += performance.now() - decodeStart;

          const renderStart = performance.now();
          renderer.render(ctx, {
            project,
            time,
            size: renderSize,
            source,
            motion,
          });
          profile.renderMs += performance.now() - renderStart;

          const encodeStart = performance.now();
          await videoTrack.add(time, frameDuration);
          profile.encodeMs += performance.now() - encodeStart;
          framesDone += 1;

          if (frame % 5 === 0 || frame === framesTotal - 1) {
            emit({
              stage: 'video',
              progress: 0.15 + (0.75 * framesDone) / framesTotal,
              framesDone,
              framesTotal,
              message: `Encoding frame ${framesDone}/${framesTotal}`,
            });
          }
        }
      }

      if (videoSource) {
        videoSource.close();
        videoSource = null;
      }
      throwIfAborted();

      emit({ stage: 'mux', progress: 0.91, framesDone, framesTotal, message: 'Finalising container' });
      const muxStart = performance.now();
      await output.finalize();
      const mime = await output.getMimeType();
      const buffer = target.buffer;
      if (!buffer) throw new Error('Muxer produced no output bytes.');
      const blob = new Blob([buffer], { type: presetMime(preset) });
      output = null;

      // Audio-only files have no video frames, so don't invent an `expectedFrames`.
      const verification = await verifyExport(blob, videoConfig ? { expectedFrames: framesTotal } : {});
      emit({ stage: 'mux', progress: 0.95, framesDone, framesTotal, message: 'Writing file' });

      const fileName = `${sanitiseFileName(outputName)}.${presetExtension(preset)}`;
      const preliminary: Omit<ExportResult, 'filePath'> = {
        blob,
        fileName,
        mime,
        bytes: blob.size,
        duration: videoConfig ? encodedDurationFor(framesTotal, videoConfig.fps) : duration,
        verification,
      };

      let filePath: string | undefined;
      if (this.options.save) {
        filePath = (await this.options.save(preliminary)) ?? undefined;
      } else if (this.options.bridge) {
        const saved = await this.options.bridge.saveExport(fileName, blob);
        if (saved) filePath = saved;
      }

      emit({
        stage: 'done',
        progress: 1,
        framesDone,
        framesTotal,
        message: verification ? 'Export complete' : 'Export complete (not verified)',
      });
      profile.frames = framesDone;
      profile.muxMs = performance.now() - muxStart;
      profile.totalMs = performance.now() - profileStart;
      try {
        this.options.onProfile?.(profile);
      } catch {
        // Profiling must never break a finished export.
      }
      return filePath ? { ...preliminary, filePath } : preliminary;
    } catch (error) {
      cancelled = signal?.aborted === true || error instanceof ExportCancelledError;
      if (output) {
        try {
          await output.cancel();
        } catch {
          // Cancel is best effort.
        }
      }
      try {
        videoSource?.close();
        audioSource?.close();
      } catch {
        // Already closed.
      }
      emit({
        stage: cancelled ? 'cancelled' : 'error',
        progress: 0,
        error: cancelled ? undefined : error instanceof Error ? error.message : String(error),
      });
      throw error;
    } finally {
      if (ownsFrameSource) frameSource?.dispose();
      if (ownsAudioEngine) audioEngine.dispose();
    }
  }
}

/** Build an exporter with app wiring. */
export function createExporter(options: ExporterOptions = {}): MediabunnyExporter {
  return new MediabunnyExporter(options);
}

/** Convenience: export and return the verification summary only (UI/diagnostics). */
export async function exportAndVerify(
  exporter: Exporter,
  request: ExportRequest,
): Promise<{ result: ExportResult; verification: ExportVerification | undefined }> {
  const result = await exporter.exportProject(request);
  return { result, verification: result.verification };
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function channelsHaveSignal(channels: Float32Array[]): boolean {
  for (const channel of channels) {
    for (let i = 0; i < channel.length; i += 1) {
      if (Math.abs(channel[i]!) > 1e-6) return true;
    }
  }
  return false;
}

function audioBufferFromChannels(channels: Float32Array[], sampleRate: number): AudioBuffer {
  const numberOfChannels = Math.max(1, Math.min(2, channels.length));
  const length = Math.max(1, channels[0]?.length ?? 0);
  const buffer = new AudioBuffer({ length, numberOfChannels, sampleRate });
  for (let channel = 0; channel < numberOfChannels; channel += 1) {
    const from = channels[Math.min(channel, channels.length - 1)];
    if (!from) continue;
    buffer.getChannelData(channel).set(from.subarray(0, length));
  }
  return buffer;
}

/** Keep the suggested file name filesystem-safe on Windows/Linux/Android. */
export function sanitiseFileName(name: string): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 120);
  return cleaned.length > 0 ? cleaned : 'mittimotion-export';
}