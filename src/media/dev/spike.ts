/**
 * M0 SPIKE — throwaway harness, not imported by the app.
 *
 * Proves the whole export chain in a real Chromium:
 *   File -> mediabunny demux/probe -> WebCodecs decode -> canvas composite
 *        -> WebCodecs H.264 encode -> mediabunny MP4 mux -> bytes out.
 *
 * Also reports which audio encoders actually exist in the browser
 * (WebCodecs has no AAC encoder; mediabunny can provide one through the
 * `@mediabunny/aac-encoder` extension package).
 *
 * Driven by `node src/media/dev/run-spike.mjs` (Playwright + installed Chrome).
 * Output bytes are collected in `window.__SPIKE__.outputs` for the runner to save.
 */
import {
  ALL_FORMATS,
  AudioBufferSink,
  AudioBufferSource,
  BlobSource,
  BufferTarget,
  CanvasSource,
  EncodedPacketSink,
  Input,
  Mp4OutputFormat,
  Output,
  Quality,
  VideoSampleSink,
  WebMOutputFormat,
  canEncodeAudio,
  canEncodeVideo,
  getEncodableAudioCodecs,
  getEncodableVideoCodecs,
} from 'mediabunny';
import type { InputAudioTrack, InputVideoTrack } from 'mediabunny';

const WIDTH = 1280;
const HEIGHT = 720;
const FPS = 30;
const VIDEO_BITRATE = 4_000_000;
const AUDIO_BITRATE = 128_000;
const WEBM_SECONDS = 3;

interface SpikeOutput {
  name: string;
  mime: string;
  bytes: number;
  base64: string;
}

interface SpikeReport {
  [key: string]: unknown;
}

interface SpikeState {
  ready: boolean;
  done: boolean;
  error?: string;
  report: SpikeReport;
  outputs: SpikeOutput[];
}

declare global {
  interface Window {
    __SPIKE__: SpikeState;
  }
}

const state: SpikeState = { ready: false, done: false, report: {}, outputs: [] };
window.__SPIKE__ = state;

const logEl = document.getElementById('log');
const fileEl = document.getElementById('file');

function log(message: string, extra?: unknown): void {
  const line = `[spike] ${message}${extra === undefined ? '' : ` ${JSON.stringify(extra)}`}`;
  console.log(line);
  if (logEl) logEl.textContent += `${line}\n`;
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return `${err.name}: ${err.message}`;
  return String(err);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function makeCanvas(width: number, height: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('2D canvas context unavailable');
  return { canvas, ctx };
}

interface ProbeSummary {
  duration: number;
  video: Record<string, unknown> | null;
  audio: Record<string, unknown> | null;
  decoderConfig: { codec: string; hasDescription: boolean } | null;
}

async function probeFile(file: File): Promise<{
  input: Input;
  duration: number;
  videoTrack: InputVideoTrack | null;
  audioTrack: InputAudioTrack | null;
  summary: ProbeSummary;
}> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  const duration = await input.computeDuration();
  const videoTrack = await input.getPrimaryVideoTrack();
  const audioTrack = await input.getPrimaryAudioTrack();

  const video = videoTrack
    ? {
        codec: await videoTrack.getCodec(),
        codedWidth: await videoTrack.getCodedWidth(),
        codedHeight: await videoTrack.getCodedHeight(),
        displayWidth: await videoTrack.getDisplayWidth(),
        displayHeight: await videoTrack.getDisplayHeight(),
        rotation: await videoTrack.getRotation(),
        canDecode: await videoTrack.canDecode(),
        fps: (await videoTrack.computePacketStats(90)).averagePacketRate,
      }
    : null;
  const audio = audioTrack
    ? {
        codec: await audioTrack.getCodec(),
        sampleRate: await audioTrack.getSampleRate(),
        numberOfChannels: await audioTrack.getNumberOfChannels(),
        canDecode: await audioTrack.canDecode(),
      }
    : null;

  const rawConfig = videoTrack ? await videoTrack.getDecoderConfig() : null;
  const decoderConfig = rawConfig
    ? { codec: rawConfig.codec, hasDescription: rawConfig.description !== undefined }
    : null;

  return {
    input,
    duration,
    videoTrack,
    audioTrack,
    summary: { duration, video, audio, decoderConfig },
  };
}

/** Capability matrix: WebCodecs + mediabunny's own encoder availability. */
async function capabilities(): Promise<Record<string, unknown>> {
  const videoConfigs: VideoEncoderConfig[] = [
    { codec: 'avc1.42001f', width: WIDTH, height: HEIGHT, bitrate: VIDEO_BITRATE, framerate: FPS },
    { codec: 'avc1.640028', width: WIDTH, height: HEIGHT, bitrate: VIDEO_BITRATE, framerate: FPS },
    { codec: 'vp09.00.10.08', width: WIDTH, height: HEIGHT, bitrate: VIDEO_BITRATE, framerate: FPS },
    { codec: 'vp8', width: WIDTH, height: HEIGHT, bitrate: VIDEO_BITRATE, framerate: FPS },
  ];
  const videoEncoder: Record<string, unknown> = {};
  for (const config of videoConfigs) {
    try {
      videoEncoder[config.codec] = (await VideoEncoder.isConfigSupported(config)).supported;
    } catch (err) {
      videoEncoder[config.codec] = `error: ${errorMessage(err)}`;
    }
  }

  const audioConfigs: AudioEncoderConfig[] = [
    { codec: 'mp4a.40.2', sampleRate: 48_000, numberOfChannels: 2, bitrate: AUDIO_BITRATE },
    { codec: 'opus', sampleRate: 48_000, numberOfChannels: 2, bitrate: AUDIO_BITRATE },
    { codec: 'flac', sampleRate: 48_000, numberOfChannels: 2 },
  ];
  const audioEncoder: Record<string, unknown> = {};
  for (const config of audioConfigs) {
    try {
      audioEncoder[config.codec] = (await AudioEncoder.isConfigSupported(config)).supported;
    } catch (err) {
      audioEncoder[config.codec] = `error: ${errorMessage(err)}`;
    }
  }

  const mediabunny: Record<string, unknown> = {
    canEncodeVideoAvc: await canEncodeVideo('avc', {
      width: WIDTH,
      height: HEIGHT,
      frameRate: FPS,
      quality: new Quality({ bitrate: VIDEO_BITRATE }),
    }),
    canEncodeVideoVp9: await canEncodeVideo('vp9', {
      width: WIDTH,
      height: HEIGHT,
      frameRate: FPS,
      quality: new Quality({ bitrate: VIDEO_BITRATE }),
    }),
    canEncodeAudioAac: await canEncodeAudio('aac', {
      numberOfChannels: 2,
      sampleRate: 48_000,
      quality: new Quality({ bitrate: AUDIO_BITRATE }),
    }),
    canEncodeAudioOpus: await canEncodeAudio('opus', {
      numberOfChannels: 2,
      sampleRate: 48_000,
      quality: new Quality({ bitrate: AUDIO_BITRATE }),
    }),
    encodableVideoCodecs: await getEncodableVideoCodecs(),
    encodableAudioCodecs: await getEncodableAudioCodecs(),
  };

  return {
    userAgent: navigator.userAgent,
    hasVideoDecoder: typeof VideoDecoder !== 'undefined',
    hasVideoEncoder: typeof VideoEncoder !== 'undefined',
    hasAudioDecoder: typeof AudioDecoder !== 'undefined',
    hasAudioEncoder: typeof AudioEncoder !== 'undefined',
    hasOfflineAudioContext: typeof OfflineAudioContext !== 'undefined',
    videoEncoder,
    audioEncoder,
    mediabunny,
  };
}

/** Explicit WebCodecs VideoDecoder sanity check (raw packets, not the sink). */
async function decodeWithWebCodecs(videoTrack: InputVideoTrack): Promise<Record<string, unknown>> {
  const config = await videoTrack.getDecoderConfig();
  if (!config) return { ok: false, reason: 'no decoder config' };
  const packets = new EncodedPacketSink(videoTrack);
  let decoded = 0;
  let error: string | null = null;
  const decoder = new VideoDecoder({
    output: (frame) => {
      decoded += 1;
      frame.close();
    },
    error: (err) => {
      error = errorMessage(err);
    },
  });
  const chunks: EncodedVideoChunk[] = [];
  let packet = await packets.getFirstPacket();
  for (let i = 0; i < 12 && packet; i += 1) {
    chunks.push(
      new EncodedVideoChunk({
        type: packet.type,
        timestamp: Math.round(packet.timestamp * 1_000_000),
        duration: Math.round(packet.duration * 1_000_000),
        data: packet.data,
      }),
    );
    packet = await packets.getNextPacket(packet);
  }
  try {
    decoder.configure(config);
    for (const chunk of chunks) decoder.decode(chunk);
    await decoder.flush();
    decoder.close();
  } catch (err) {
    error = errorMessage(err);
    try {
      decoder.close();
    } catch {
      /* already closed */
    }
  }
  return { ok: error === null, decodedFrames: decoded, configuredChunks: chunks.length, decoderConfigCodec: config.codec, error };
}

/** Preview path sanity check: HTMLVideoElement seeking, as MediaFrameSource preview will do. */
async function checkVideoElement(file: File): Promise<Record<string, unknown>> {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.preload = 'auto';
  video.src = url;
  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error('video element failed to load metadata'));
    });
    await new Promise<void>((resolve, reject) => {
      video.onseeked = () => resolve();
      video.onerror = () => reject(new Error('video element seek failed'));
      video.currentTime = 1;
    });
    const { canvas, ctx } = makeCanvas(320, 180);
    ctx.drawImage(video, 0, 0, 320, 180);
    return {
      ok: true,
      duration: video.duration,
      videoWidth: video.videoWidth,
      videoHeight: video.videoHeight,
      canvasSize: `${canvas.width}x${canvas.height}`,
    };
  } catch (err) {
    return { ok: false, error: errorMessage(err) };
  } finally {
    URL.revokeObjectURL(url);
    video.removeAttribute('src');
    video.load();
  }
}

interface DecodedAudioMix {
  mix: AudioBuffer;
  sampleRate: number;
  channels: number;
  chunks: number;
}

/** Decode the fixture's audio track into one AudioBuffer (export mix path). */
async function decodeAudioMix(audioTrack: InputAudioTrack, duration: number): Promise<DecodedAudioMix> {
  const sampleRate = await audioTrack.getSampleRate();
  const channels = await audioTrack.getNumberOfChannels();
  const length = Math.max(1, Math.ceil(duration * sampleRate));
  const actx = new OfflineAudioContext(channels, length, sampleRate);
  const mix = actx.createBuffer(channels, length, sampleRate);
  const sink = new AudioBufferSink(audioTrack);
  let chunks = 0;
  for await (const wrapped of sink.buffers(0, duration)) {
    const start = Math.max(0, Math.round(wrapped.timestamp * sampleRate));
    if (start >= length) break;
    for (let ch = 0; ch < channels; ch += 1) {
      const dst = mix.getChannelData(ch);
      const src = wrapped.buffer.getChannelData(Math.min(ch, wrapped.buffer.numberOfChannels - 1));
      dst.set(src.subarray(0, Math.min(src.length, length - start)), start);
    }
    chunks += 1;
  }
  return { mix, sampleRate, channels, chunks };
}

interface EncodedFile {
  blob: Blob;
  mime: string;
  audioCodecUsed: string | null;
  frames: number;
  seconds: number;
  timings: Record<string, number>;
}

/** Runs the export loop: decode frames -> composite canvas -> encode -> mux. */
async function encodeOutput(opts: {
  file: File;
  videoTrack: InputVideoTrack;
  audioTrack: InputAudioTrack | null;
  duration: number;
  format: 'mp4' | 'webm';
  videoCodec: 'avc' | 'vp9';
  maxSeconds?: number;
}): Promise<EncodedFile> {
  const { file, videoTrack, audioTrack, duration, format, videoCodec } = opts;
  const seconds = Math.min(opts.maxSeconds ?? duration, duration);
  const frames = Math.max(1, Math.round(seconds * FPS));
  const timings: Record<string, number> = {};
  const startedAt = performance.now();

  const { canvas, ctx } = makeCanvas(WIDTH, HEIGHT);
  const target = new BufferTarget();
  const output = new Output({
    format:
      format === 'mp4'
        ? new Mp4OutputFormat({ fastStart: 'in-memory' })
        : new WebMOutputFormat(),
    target,
  });

  const videoSource = new CanvasSource(canvas, {
    codec: videoCodec,
    quality: new Quality({ bitrate: VIDEO_BITRATE }),
    keyFrameInterval: 2,
  });
  output.addVideoTrack(videoSource, { frameRate: FPS });

  // Audio: prefer AAC for MP4, always Opus for WebM. Never add a track we can't encode.
  const audioCandidates: string[] =
    format === 'mp4' ? ['aac', 'opus'] : ['opus'];
  let audioCodecUsed: string | null = null;
  let audioSource: AudioBufferSource | null = null;
  if (audioTrack) {
    const numberOfChannels = await audioTrack.getNumberOfChannels();
    const sampleRate = await audioTrack.getSampleRate();
    for (const codec of audioCandidates) {
      const ok = await canEncodeAudio(codec as 'aac' | 'opus', {
        numberOfChannels,
        sampleRate,
        quality: new Quality({ bitrate: AUDIO_BITRATE }),
      });
      if (!ok) continue;
      audioSource = new AudioBufferSource({
        codec: codec as 'aac' | 'opus',
        quality: new Quality({ bitrate: AUDIO_BITRATE }),
      });
      audioCodecUsed = codec;
      output.addAudioTrack(audioSource, {});
      break;
    }
  }

  await output.start();
  timings.start = performance.now() - startedAt;

  // --- video: sequential decode via the WebCodecs-backed sink, encode from canvas ---
  const sink = new VideoSampleSink(videoTrack);
  const timestamps: number[] = [];
  for (let i = 0; i < frames; i += 1) {
    timestamps.push(Math.min(i / FPS, Math.max(0, duration - 1e-4)));
  }
  const videoStart = performance.now();
  let index = 0;
  for await (const sample of sink.samplesAtTimestamps(timestamps)) {
    const time = index / FPS;
    // Neutral monitor clearance: this canvas is a decode/encode probe surface,
    // so it stays colour-neutral rather than taking the warm studio chrome.
    ctx.fillStyle = '#0a0a0a';
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    if (sample) {
      sample.draw(ctx, 0, 0, WIDTH, HEIGHT);
      sample.close();
    }
    // A tiny overlay so we can tell decoded frames apart from a blank canvas.
    ctx.fillStyle = '#f2f0ea';
    ctx.font = '28px monospace';
    ctx.fillText(`M0 SPIKE  ${time.toFixed(2)}s`, 40, HEIGHT - 48);
    await videoSource.add(time, 1 / FPS);
    index += 1;
  }
  videoSource.close();
  timings.video = performance.now() - videoStart;

  // --- audio: decode to one AudioBuffer, then encode via mediabunny ---
  if (audioSource && audioTrack) {
    const audioStart = performance.now();
    const decoded = await decodeAudioMix(audioTrack, seconds);
    await audioSource.add(decoded.mix);
    audioSource.close();
    timings.audio = performance.now() - audioStart;
    log(`audio: decoded ${decoded.chunks} chunks, ${decoded.channels}ch @ ${decoded.sampleRate}Hz -> ${audioCodecUsed}`);
  }

  const muxStart = performance.now();
  await output.finalize();
  timings.mux = performance.now() - muxStart;
  const mime = await output.getMimeType();
  const buffer = (target as BufferTarget).buffer;
  if (!buffer) throw new Error('muxer produced no buffer');
  const blob = new Blob([buffer], { type: format === 'mp4' ? 'video/mp4' : 'video/webm' });
  timings.total = performance.now() - startedAt;

  return {
    blob,
    mime,
    audioCodecUsed,
    frames: index,
    seconds: index / FPS,
    timings,
  };
}

async function run(file: File): Promise<void> {
  const report: SpikeReport = state.report;
  try {
    log(`file: ${file.name} (${file.size} bytes, ${file.type || 'no mime'})`);

    report.capabilities = await capabilities();
    log('capabilities', report.capabilities);

    const probed = await probeFile(file);
    report.probe = probed.summary;
    log('probe', probed.summary);
    if (!probed.videoTrack) throw new Error('fixture has no video track');

    report.webCodecsDecode = await decodeWithWebCodecs(probed.videoTrack);
    log('explicit VideoDecoder', report.webCodecsDecode);
    report.videoElementPreview = await checkVideoElement(file);
    log('HTMLVideoElement preview', report.videoElementPreview);

    // Full-length MP4: H.264 video + best available audio.
    const mp4 = await encodeOutput({
      file,
      videoTrack: probed.videoTrack,
      audioTrack: probed.audioTrack,
      duration: probed.duration,
      format: 'mp4',
      videoCodec: 'avc',
    });
    log('mp4 encoded', {
      mime: mp4.mime,
      bytes: mp4.blob.size,
      audioCodecUsed: mp4.audioCodecUsed,
      frames: mp4.frames,
      timings: mp4.timings,
    });
    state.outputs.push({
      name: 'spike-h264.mp4',
      mime: mp4.mime,
      bytes: mp4.blob.size,
      base64: bytesToBase64(new Uint8Array(await mp4.blob.arrayBuffer())),
    });

    // Short WebM fallback: VP9 + Opus.
    const webm = await encodeOutput({
      file,
      videoTrack: probed.videoTrack,
      audioTrack: probed.audioTrack,
      duration: probed.duration,
      format: 'webm',
      videoCodec: 'vp9',
      maxSeconds: WEBM_SECONDS,
    });
    log('webm encoded', {
      mime: webm.mime,
      bytes: webm.blob.size,
      audioCodecUsed: webm.audioCodecUsed,
      frames: webm.frames,
      timings: webm.timings,
    });
    state.outputs.push({
      name: 'spike-vp9.webm',
      mime: webm.mime,
      bytes: webm.blob.size,
      base64: bytesToBase64(new Uint8Array(await webm.blob.arrayBuffer())),
    });

    report.outputs = state.outputs.map(({ name, mime, bytes }) => ({ name, mime, bytes }));
    report.mediaSummary = {
      mp4: { audioCodecUsed: mp4.audioCodecUsed, frames: mp4.frames, seconds: mp4.seconds, timings: mp4.timings },
      webm: { audioCodecUsed: webm.audioCodecUsed, frames: webm.frames, seconds: webm.seconds, timings: webm.timings },
    };
    log('SPIKE OK');
  } catch (err) {
    state.error = errorMessage(err);
    report.error = state.error;
    log(`SPIKE FAILED: ${state.error}`);
    throw err;
  } finally {
    state.done = true;
  }
}

fileEl?.addEventListener('change', () => {
  const file = (fileEl as HTMLInputElement).files?.[0];
  if (!file) return;
  void run(file).catch(() => {
    /* error captured in state.report */
  });
});

state.ready = true;
log('harness ready — waiting for fixture file');
