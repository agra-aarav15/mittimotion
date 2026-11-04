/**
 * MP4 / WebM exporter.
 *
 * Pipeline: per output frame -> pre-decode exact source frames (mediabunny + WebCodecs
 * decode) -> core FrameRenderer (injected; the only compositor) -> CanvasSource ->
 * VideoEncoder H.264/VP9 -> mux with AAC/Opus audio via mediabunny -> bytes.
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
  extensionFor,
  frameCountFor,
  mimeFor,
  timeForFrame,
  timelineDuration,
  validatePreset,
  videoBitrateForPreset,
} from '../media/exportMath';
import {
  createFrameSource,
  MediabunnyFrameSource,
  sourceTimeForTimeline,
  type ExportFrameSource,
} from '../media/decode';
import { projectHasAudibleAudio } from '../media/audio/mix';
import { createAudioEngine } from '../media/audio/engine';
import { pickExportAudioCodec, type AudioCodecChoice } from './audioCodecs';
import { verifyExport } from './verify';

/** Default output sample rate for the mix; matches ProjectSettings default. */
export const EXPORT_SAMPLE_RATE = 48_000;

const DEFAULT_VIDEO_QUALITY = new Quality({ bitrate: 8_000_000 });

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

export interface ExporterOptions {
  /** Compositor: defaults to the core renderer (same pixels as preview). */
  renderer?: FrameRenderer;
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

    const issues = validatePreset(preset);
    if (issues.length > 0) {
      throw new Error(`Invalid export preset: ${issues.map((issue) => issue.message).join('; ')}`);
    }
    const duration = timelineDuration(project.clips);
    if (!(duration > 0)) {
      throw new Error('Timeline is empty: add at least one clip before exporting.');
    }
    const framesTotal = frameCountFor(duration, preset.fps);
    if (framesTotal <= 0) throw new Error('Timeline duration is too short to export a single frame.');

    const container = preset.format;
    const videoCodec = container === 'webm' ? 'vp9' : 'avc';
    const videoBitrate = videoBitrateForPreset(preset);
    const renderSize = { width: preset.width, height: preset.height };

    const encodable = await canEncodeVideo(videoCodec, {
      width: preset.width,
      height: preset.height,
      frameRate: preset.fps,
      quality: new Quality({ bitrate: videoBitrate }),
    });
    if (!encodable) {
      throw new Error(
        `This browser cannot encode ${videoCodec === 'avc' ? 'H.264' : 'VP9'} at ${preset.width}\u00d7${preset.height}. ` +
          'Try a smaller preset or the WebM format.',
      );
    }
    throwIfAborted();
    emit({ stage: 'prepare', progress: 0.05, framesDone: 0, framesTotal, message: 'Preparing encoders' });

    const renderer = this.options.renderer ?? defaultFrameRenderer;
    const motion = this.options.motion ?? NO_MOTION;
    const ownsFrameSource = !this.options.frameSource;
    const frameSource: ExportFrameSource =
      this.options.frameSource ??
      createFrameSource({ mode: 'export', cacheSize: 6 });
    const ownsAudioEngine = !this.options.audioEngine;
    const audioEngine = this.options.audioEngine ?? createAudioEngine({ outputChannels: 2 });

    let output: Output<Mp4OutputFormat | WebMOutputFormat, BufferTarget> | null = null;
    let videoSource: CanvasSource | null = null;
    let audioSource: AudioBufferSource | null = null;
    let cancelled = false;

    try {
      await frameSource.prepare(project);

      // --- audio: mix first so the export fails fast if audio is impossible ---
      let pcm: Float32Array[] = [];
      let audioChoice: AudioCodecChoice | null = null;
      const wantsAudio = projectHasAudibleAudio(project);
      if (wantsAudio) {
        emit({ stage: 'audio', progress: 0.06, message: 'Mixing audio' });
        try {
          pcm = await audioEngine.renderMix(project, {
            sampleRate: EXPORT_SAMPLE_RATE,
            duration,
            signal,
          });
        } catch (error) {
          if (signal?.aborted) throw new ExportCancelledError();
          // Audio failure is not fatal: export video-only and label it honestly.
          emit({ stage: 'audio', progress: 0.12, message: `Audio mix failed: ${String(error)}` });
          pcm = [];
        }
        throwIfAborted();
        if (pcm.length > 0 && channelsHaveSignal(pcm)) {
          audioChoice = await pickExportAudioCodec(container, EXPORT_SAMPLE_RATE, pcm.length);
        }
        emit({
          stage: 'audio',
          progress: 0.15,
          message: audioChoice
            ? `Audio: ${audioChoice.codec.toUpperCase()}${audioChoice.usedExtension ? ' (extension encoder)' : ''}`
            : 'Audio: unavailable, exporting video only',
        });
      }

      // --- set up muxer + encoders ---
      const target = new BufferTarget();
      const format = container === 'webm' ? new WebMOutputFormat() : new Mp4OutputFormat({ fastStart: 'in-memory' });
      output = new Output({ format, target });
      // The compositor contract takes a CanvasRenderingContext2D, so export renders into
      // a DOM canvas (available in every shell we ship: Electron, Capacitor WebView, browser).
      const canvas = document.createElement('canvas');
      canvas.width = renderSize.width;
      canvas.height = renderSize.height;
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) throw new Error('Could not create the export canvas context.');

      videoSource = new CanvasSource(canvas, {
        codec: videoCodec,
        quality: new Quality({ bitrate: videoBitrate }),
        keyFrameInterval: 2,
        latencyMode: 'quality',
      });
      output.addVideoTrack(videoSource, { frameRate: preset.fps });

      if (audioChoice && pcm.length > 0) {
        audioSource = new AudioBufferSource({
          codec: audioChoice.codec,
          quality: new Quality({ bitrate: 128_000 }),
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
      }

      // --- video frame loop ---
      const mediaClips = new Map(
        project.clips
          .filter((clip) => clip.kind === 'video' || clip.kind === 'image')
          .map((clip) => [clip.id, clip] as const),
      );
      const mediaById = new Map(project.media.map((asset) => [asset.id, asset] as const));
      const frameDuration = 1 / preset.fps;
      let framesDone = 0;
      for (let frame = 0; frame < framesTotal; frame += 1) {
        if (signal?.aborted) throw new ExportCancelledError();
        const time = timeForFrame(frame, preset.fps);

        // Pre-decode every visible media clip so the sync compositor draws real frames.
        const active = renderer.activeClips(project, time);
        for (const clip of active) {
          if (!mediaClips.has(clip.id)) continue;
          const sourceTime = sourceTimeForTimeline(clip, time);
          if (clip.kind === 'image') {
            const asset = clip.mediaId ? mediaById.get(clip.mediaId) : undefined;
            if (asset && frameSource.imageForAsset) await frameSource.imageForAsset(asset);
            continue;
          }
          await frameSource.getFrameAsync(clip, sourceTime, renderSize);
        }

        renderer.render(ctx, {
          project,
          time,
          size: renderSize,
          source: frameSource,
          motion,
        });
        await videoSource.add(time, frameDuration);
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

      videoSource.close();
      videoSource = null;
      throwIfAborted();

      emit({ stage: 'mux', progress: 0.91, framesDone, framesTotal, message: 'Finalising container' });
      await output.finalize();
      const mime = await output.getMimeType();
      const buffer = target.buffer;
      if (!buffer) throw new Error('Muxer produced no output bytes.');
      const blob = new Blob([buffer], { type: mimeFor(container) });
      output = null;

      const verification = await verifyExport(blob, { expectedFrames: framesTotal });
      emit({ stage: 'mux', progress: 0.95, framesDone, framesTotal, message: 'Writing file' });

      const fileName = `${sanitiseFileName(outputName)}.${extensionFor(container)}`;
      const preliminary: Omit<ExportResult, 'filePath'> = {
        blob,
        fileName,
        mime,
        bytes: blob.size,
        duration: encodedDurationFor(framesTotal, preset.fps),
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
      if (ownsFrameSource) frameSource.dispose();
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
