/**
 * Microphone voiceover recorder: getUserMedia + MediaRecorder + WebAudio live
 * RMS level meter + audio decode/WAV encode -> MediaAsset with real peaks.
 *
 * Uses injectable browser seams in `VoiceoverRecorderOptions` so both desktop/web
 * runtimes and headless Vitest tests can drive the full recording lifecycle.
 */
import type { MediaAsset } from '../../core/types';
import { clamp01 } from '../../core/util';
import { peaksFromAudioBuffer, type AudioBufferLike } from './peaks';

export type VoiceoverRecorderState = 'idle' | 'requesting' | 'recording' | 'processing' | 'error';

export interface RecordedVoiceover {
  asset: MediaAsset;
  blob: Blob;
  duration: number;
}

export interface AudioBufferWithRate extends AudioBufferLike {
  sampleRate: number;
}

export interface VoiceoverRecorderOptions {
  /** Base label for generated MediaAsset (default: "Voiceover YYYY-MM-DD HH:MM") */
  name?: string;
  /** Called ~30fps while recording with scaled meter level in 0..1 */
  onLevel?: (level: number) => void;
  /** Called periodically while recording with elapsed seconds */
  onElapsed?: (seconds: number) => void;
  /** Called whenever recorder state transitions */
  onStateChange?: (state: VoiceoverRecorderState) => void;
  /** Preferred MIME type for MediaRecorder */
  mimeType?: string;
  /** Injectable browser APIs for testing */
  getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  createAudioContext?: () => AudioContext;
  createMediaRecorder?: (stream: MediaStream, options?: MediaRecorderOptions) => MediaRecorder;
  createObjectUrl?: (blob: Blob) => string;
  idFactory?: (prefix: string) => string;
  now?: () => number;
}

export interface VoiceoverRecorder {
  readonly state: VoiceoverRecorderState;
  start(): Promise<void>;
  stop(): Promise<RecordedVoiceover>;
  cancel(): void;
  dispose(): void;
}

const PREFERRED_MIME_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/ogg;codecs=opus',
];

function defaultId(prefix: string): string {
  const cryptoObj = globalThis.crypto as { randomUUID?: () => string } | undefined;
  if (typeof cryptoObj?.randomUUID === 'function') return `${prefix}_${cryptoObj.randomUUID()}`;
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function defaultVoiceoverName(timestamp: number): string {
  const d = new Date(timestamp);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `Voiceover ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** True when the current environment exposes microphone capture + MediaRecorder. */
export function isMicrophoneSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.getUserMedia === 'function' &&
    typeof MediaRecorder !== 'undefined'
  );
}

/** Exact root-mean-square amplitude of normalized float samples, clamped to 0..1. */
export function computeRmsLevel(samples: ArrayLike<number>): number {
  const n = samples.length;
  if (n === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < n; i += 1) {
    const s = samples[i] ?? 0;
    if (!Number.isFinite(s)) continue;
    sumSq += s * s;
  }
  return clamp01(Math.sqrt(sumSq / n));
}

/** Boost quiet speech RMS into a responsive 0..1 meter reading. */
export function scaleMeterLevel(rms: number): number {
  if (!Number.isFinite(rms) || rms <= 0) return 0;
  return clamp01(rms * 2.5);
}

/** Encode PCM float channels (-1..1) as a 16-bit RIFF/WAVE byte array. */
export function encodeWavBytes(channels: Float32Array[], sampleRate: number): Uint8Array {
  const numChannels = Math.max(1, channels.length);
  const frameCount = channels.length > 0 ? Math.min(...channels.map((c) => c.length)) : 0;
  const safeRate = Math.max(8000, Math.round(Number.isFinite(sampleRate) ? sampleRate : 48000));
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataByteLength = frameCount * blockAlign;
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, safeRate, true);
  view.setUint32(28, safeRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataByteLength, true);

  let offset = 44;
  for (let i = 0; i < frameCount; i += 1) {
    for (let ch = 0; ch < numChannels; ch += 1) {
      const sample = channels[ch]![i] ?? 0;
      const clamped = sample < -1 ? -1 : sample > 1 ? 1 : Number.isFinite(sample) ? sample : 0;
      const int16 = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
      view.setInt16(offset, int16, true);
      offset += 2;
    }
  }

  return new Uint8Array(buffer);
}

/** Encode an AudioBuffer into a `audio/wav` Blob. */
export function encodeWavBlob(audioBuffer: AudioBufferWithRate): Blob {
  const channels: Float32Array[] = [];
  for (let ch = 0; ch < audioBuffer.numberOfChannels; ch += 1) {
    channels.push(audioBuffer.getChannelData(ch));
  }
  const bytes = encodeWavBytes(channels, audioBuffer.sampleRate);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy.buffer], { type: 'audio/wav' });
}

/** Build a contract `MediaAsset` for a recorded voiceover clip. */
export function buildVoiceoverAsset(params: {
  id?: string;
  name?: string;
  url?: string;
  duration: number;
  sampleRate: number;
  channels: number;
  peaks: number[];
  audioCodec?: string;
  importedAt?: number;
}): MediaAsset {
  const importedAt = params.importedAt ?? Date.now();
  const baseName = params.name?.trim() || defaultVoiceoverName(importedAt);
  // Resolve the codec first: the file extension must describe the bytes we
  // actually hand to the media pipeline (a PCM take is a .wav, a streamed take
  // is a .webm), never a guess made from a missing option.
  const audioCodec = params.audioCodec ?? 'PCM 16';
  const ext = audioCodec === 'PCM 16' ? 'wav' : 'webm';
  const safeFile = `${baseName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'voiceover'}.${ext}`;

  return {
    id: params.id ?? defaultId('media'),
    kind: 'audio',
    name: baseName,
    fileName: safeFile,
    url: params.url,
    duration: Math.max(0.1, Math.round(params.duration * 1000) / 1000),
    sampleRate: params.sampleRate,
    channels: params.channels,
    audioCodec,
    hasAudio: true,
    peaks: params.peaks,
    importedAt,
  };
}

function pickSupportedMime(preferred?: string): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return preferred;
  }
  if (preferred && MediaRecorder.isTypeSupported(preferred)) return preferred;
  for (const candidate of PREFERRED_MIME_TYPES) {
    if (MediaRecorder.isTypeSupported(candidate)) return candidate;
  }
  return undefined;
}

export function createVoiceoverRecorder(options: VoiceoverRecorderOptions = {}): VoiceoverRecorder {
  const nowFn = options.now ?? (() => Date.now());
  const idFactory = options.idFactory ?? defaultId;
  const createUrl =
    options.createObjectUrl ??
    ((blob: Blob) => {
      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        return URL.createObjectURL(blob);
      }
      return '';
    });

  let state: VoiceoverRecorderState = 'idle';
  let stream: MediaStream | null = null;
  let audioCtx: AudioContext | null = null;
  let sourceNode: MediaStreamAudioSourceNode | null = null;
  let analyser: AnalyserNode | null = null;
  let recorder: MediaRecorder | null = null;
  let chunks: Blob[] = [];
  let startedAt = 0;
  let meterRaf = 0;
  let meterTimer: ReturnType<typeof setInterval> | null = null;

  const setState = (next: VoiceoverRecorderState) => {
    state = next;
    options.onStateChange?.(next);
  };

  const stopMeterLoop = () => {
    if (meterRaf && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(meterRaf);
    }
    meterRaf = 0;
    if (meterTimer !== null) {
      clearInterval(meterTimer);
      meterTimer = null;
    }
    options.onLevel?.(0);
  };

  const releaseCapture = () => {
    stopMeterLoop();
    try {
      sourceNode?.disconnect();
    } catch {
      // Ignore disconnect errors.
    }
    sourceNode = null;
    analyser = null;
    if (audioCtx) {
      try {
        void audioCtx.close();
      } catch {
        // Ignore close errors.
      }
      audioCtx = null;
    }
    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors.
        }
      }
      stream = null;
    }
  };

  const startMeterLoop = () => {
    if (!analyser) return;
    const activeAnalyser = analyser;
    const samples = new Float32Array(activeAnalyser.fftSize || 512);

    const sampleOnce = () => {
      if (state !== 'recording') return;
      activeAnalyser.getFloatTimeDomainData(samples);
      options.onLevel?.(scaleMeterLevel(computeRmsLevel(samples)));
      options.onElapsed?.(Math.max(0, (nowFn() - startedAt) / 1000));
    };

    if (typeof requestAnimationFrame === 'function') {
      const tick = () => {
        if (state !== 'recording') return;
        sampleOnce();
        meterRaf = requestAnimationFrame(tick);
      };
      meterRaf = requestAnimationFrame(tick);
    } else {
      meterTimer = setInterval(sampleOnce, 50);
    }
  };

  return {
    get state() {
      return state;
    },

    async start(): Promise<void> {
      if (state === 'recording' || state === 'requesting') return;
      setState('requesting');

      try {
        const acquireStream =
          options.getUserMedia ??
          ((constraints: MediaStreamConstraints) => {
            if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
              throw new Error('Microphone capture is unavailable in this browser.');
            }
            return navigator.mediaDevices.getUserMedia(constraints);
          });

        stream = await acquireStream({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });

        // Build WebAudio analyser for live RMS level metering
        const makeCtx =
          options.createAudioContext ??
          (() => {
            const Ctor = (globalThis as { AudioContext?: typeof AudioContext }).AudioContext;
            if (!Ctor) throw new Error('AudioContext is unavailable in this environment.');
            return new Ctor();
          });

        try {
          audioCtx = makeCtx();
          if (typeof audioCtx.resume === 'function' && audioCtx.state === 'suspended') {
            await audioCtx.resume();
          }
          sourceNode = audioCtx.createMediaStreamSource(stream);
          analyser = audioCtx.createAnalyser();
          analyser.fftSize = 512;
          sourceNode.connect(analyser);
        } catch {
          // Meter is best-effort; recording can still succeed if AudioContext fails.
          analyser = null;
        }

        const mimeType = pickSupportedMime(options.mimeType);
        const makeRecorder =
          options.createMediaRecorder ??
          ((s: MediaStream, opts?: MediaRecorderOptions) => new MediaRecorder(s, opts));

        chunks = [];
        recorder = makeRecorder(stream, mimeType ? { mimeType } : undefined);
        recorder.ondataavailable = (ev: BlobEvent) => {
          if (ev.data && ev.data.size > 0) chunks.push(ev.data);
        };

        startedAt = nowFn();
        recorder.start(100);
        setState('recording');
        startMeterLoop();
      } catch (error) {
        releaseCapture();
        recorder = null;
        setState('error');
        throw error;
      }
    },

    async stop(): Promise<RecordedVoiceover> {
      if (!recorder || state !== 'recording') {
        throw new Error('Voiceover recorder is not recording.');
      }

      const activeRecorder = recorder;
      const elapsedSec = Math.max(0.1, (nowFn() - startedAt) / 1000);
      const ctxForDecode = audioCtx;
      setState('processing');
      stopMeterLoop();

      const rawBlob = await new Promise<Blob>((resolve, reject) => {
        const finish = () => {
          const mime = activeRecorder.mimeType || chunks[0]?.type || 'audio/webm';
          resolve(new Blob(chunks, { type: mime }));
        };
        activeRecorder.addEventListener('stop', finish, { once: true });
        activeRecorder.addEventListener(
          'error',
          () => reject(new Error('MediaRecorder error while stopping')),
          { once: true },
        );
        try {
          if (activeRecorder.state !== 'inactive') activeRecorder.stop();
          else finish();
        } catch (err) {
          reject(err);
        }
      });

      recorder = null;

      let finalBlob = rawBlob;
      let duration = elapsedSec;
      let sampleRate = ctxForDecode?.sampleRate ?? 48000;
      let channels = 1;
      let peaks: number[] = [];
      let audioCodec = rawBlob.type || 'audio/webm';

      try {
        const decodeCtx =
          ctxForDecode ??
          options.createAudioContext?.() ??
          (typeof AudioContext !== 'undefined' ? new AudioContext() : null);

        if (decodeCtx && typeof decodeCtx.decodeAudioData === 'function') {
          const rawBytes = await rawBlob.arrayBuffer();
          const decoded = await decodeCtx.decodeAudioData(rawBytes);
          duration = decoded.duration > 0 ? decoded.duration : elapsedSec;
          sampleRate = decoded.sampleRate || sampleRate;
          channels = decoded.numberOfChannels || 1;
          peaks = peaksFromAudioBuffer(decoded, 2000);
          finalBlob = encodeWavBlob(decoded);
          audioCodec = 'PCM 16';
          if (decodeCtx !== ctxForDecode && typeof decodeCtx.close === 'function') {
            void decodeCtx.close().catch(() => {});
          }
        }
      } catch {
        // Fallback to raw recorded blob when decodeAudioData fails or is unsupported.
      } finally {
        releaseCapture();
      }

      const url = createUrl(finalBlob);
      const asset = buildVoiceoverAsset({
        id: idFactory('media'),
        name: options.name,
        url,
        duration,
        sampleRate,
        channels,
        peaks,
        audioCodec,
        importedAt: nowFn(),
      });

      chunks = [];
      setState('idle');
      return { asset, blob: finalBlob, duration };
    },

    cancel(): void {
      if (recorder && recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          // Ignore stop errors during cancel.
        }
      }
      recorder = null;
      chunks = [];
      releaseCapture();
      setState('idle');
    },

    dispose(): void {
      this.cancel();
    },
  };
}
