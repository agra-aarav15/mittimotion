/**
 * Live program monitor canvas.
 *
 * Renders the real project through the same deterministic compositor the
 * exporter uses, so the preview is genuine: text, captions, motion graphics,
 * transitions, keyframes and safe guides all come from `renderFrame`.
 *
 * Media is fed by the preview-mode frame source (one muted video element per
 * asset, seeked into place). A clip whose media cannot be decoded yet — or whose
 * project entry is a bin-only stand-in — paints a labelled slate, so the monitor
 * always shows the cut instead of a hole. The slate is drawn as a real
 * CanvasImageSource, so the compositor's geometry, colour and keyframes still
 * apply to it and nothing about the frame is faked.
 *
 * A video element is created lazily on first ask and needs a moment to buffer;
 * while it warms up this component keeps redrawing on animation frames so the
 * slate swaps to live pixels as soon as they exist, without the user scrubbing.
 */
import { useCallback, useEffect, useRef } from 'react';
import { drawSafeZones, renderFrame } from '@/core/render';
import type { FrameSize, FrameSource } from '@/core/renderer';
import { createSeekBarrier } from '@/core/render/seekBarrier';
import { createReadinessGate } from '@/core/render/readiness';
import { createFrameSource } from '@/media/decode';
import { motionDrawer } from '@/motion/drawer';
import type { Clip, Project } from '@/core/types';

export interface PreviewCanvasProps {
  project: Project;
  timeSec: number;
  width: number;
  height: number;
  showGuides?: boolean;
  className?: string;
}

/** Neutral slate that stands in for an unavailable source frame. */
function makeSlate(label: string, width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(2, Math.round(width));
  canvas.height = Math.max(2, Math.round(height));
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.fillStyle = '#111214';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Faint diagonal hatch so the slate reads as "media missing", not "black edit".
  ctx.strokeStyle = 'rgba(242, 240, 234, 0.07)';
  ctx.lineWidth = 2;
  const step = Math.max(18, Math.round(canvas.width / 14));
  for (let x = -canvas.height; x < canvas.width; x += step) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + canvas.height, canvas.height);
    ctx.stroke();
  }

  ctx.fillStyle = 'rgba(242, 240, 234, 0.5)';
  ctx.font = `${Math.max(11, Math.round(canvas.width / 26))}px 'JetBrains Mono', ui-monospace, monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const short = label.length > 26 ? `${label.slice(0, 25)}…` : label;
  ctx.fillText(short, canvas.width / 2, canvas.height / 2);
  return canvas;
}

/** How long we keep redrawing while a video buffers, in animation frames. */
const WARMUP_FRAMES = 240;

export function PreviewCanvas({
  project,
  timeSec,
  width,
  height,
  showGuides = false,
  className,
}: PreviewCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sourceRef = useRef<ReturnType<typeof createFrameSource> | null>(null);
  const barrierRef = useRef<ReturnType<typeof createSeekBarrier> | null>(null);
  const drawRef = useRef<() => void>(() => {});
  const slateRef = useRef(new Map<string, HTMLCanvasElement>());
  const warmupRef = useRef(0);
  const rafRef = useRef<number>(0);

  // One preview frame source, one seek barrier and one readiness gate for the
  // life of the component. The barrier is what makes a scrub frame-accurate: a
  // seek is dispatched once, the preview source seeks the video elements inside
  // that dispatch and holds it open, and the monitor repaints when the last hold
  // lands. The gate is the same idea for "asset decoded yet?" (video loadeddata,
  // image load): it fires onIdle instead of the monitor polling for pixels.
  useEffect(() => {
    const barrier = createSeekBarrier();
    const readiness = createReadinessGate({ onIdle: () => drawRef.current() });
    barrierRef.current = barrier;
    const source = createFrameSource({ mode: 'preview', barrier, readiness });
    sourceRef.current = source;
    const slates = slateRef.current;
    return () => {
      source.dispose();
      sourceRef.current = null;
      // Barrier after source: decode removes its listener and releases holds.
      barrier.dispose();
      barrierRef.current = null;
      readiness.reset();
      slates.clear();
      cancelAnimationFrame(rafRef.current);
    };
  }, []);

  // Re-point the source at the current project (assets may be added/removed).
  useEffect(() => {
    void sourceRef.current?.prepare(project);
  }, [project]);

  // Dispatch the seek for the time this render is showing. requestSeek dedupes
  // overlapping requests and returns the seek's holds: a seek that nothing had
  // to wait for was already painted by the draw effect, so only a held seek
  // needs the extra repaint when it completes.
  useEffect(() => {
    const barrier = barrierRef.current;
    if (!barrier) return;
    let cancelled = false;
    void barrier
      .requestSeek(timeSec)
      .then((result) => {
        if (!cancelled && result.holds.length > 0) drawRef.current();
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [timeSec]);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const real = sourceRef.current;
    if (!canvas || !real) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const assets = new Map(project.media.map((asset) => [asset.id, asset]));
    const slates = slateRef.current;
    const size: FrameSize = { width, height };
    let warming = false;

    const slateFor = (clip: Clip, target: FrameSize): CanvasImageSource | null => {
      const asset = clip.mediaId ? assets.get(clip.mediaId) : undefined;
      if (!asset) return null;
      warming = true;
      const key = `${asset.id}:${target.width}x${target.height}`;
      let slate = slates.get(key);
      if (!slate) {
        const long = Math.max(asset.width || target.width, 1);
        const ratio = (asset.height || target.height) / long;
        const scaled = Math.min(long, 720);
        slate = makeSlate(asset.name, scaled, scaled * ratio);
        slates.set(key, slate);
      }
      return slate;
    };

    const source: FrameSource = {
      getFrame(clip: Clip, sourceTime: number, target: FrameSize) {
        const frame = real.getFrame(clip, sourceTime, target);
        // A <video> that has not buffered yet paints nothing; treat it as missing
        // so the slate fills the slot instead of a black hole.
        if (frame instanceof HTMLVideoElement && (frame.readyState < 2 || frame.videoWidth === 0)) {
          return slateFor(clip, target);
        }
        return frame ?? slateFor(clip, target);
      },
      prefetch(clip: Clip, sourceTime: number) {
        real.prefetch?.(clip, sourceTime);
      },
    };

    ctx.clearRect(0, 0, width, height);
    if (project.clips.length === 0) {
      ctx.fillStyle = '#0a0a0a';
      ctx.fillRect(0, 0, width, height);

      const cx = width / 2;
      const cy = height / 2;
      ctx.strokeStyle = 'rgba(242, 240, 234, 0.12)';
      ctx.lineWidth = 1;

      ctx.beginPath();
      ctx.moveTo(cx - 16, cy);
      ctx.lineTo(cx + 16, cy);
      ctx.moveTo(cx, cy - 16);
      ctx.lineTo(cx, cy + 16);
      ctx.stroke();

      ctx.fillStyle = 'rgba(242, 240, 234, 0.45)';
      ctx.font = `500 ${Math.max(11, Math.round(width / 36))}px 'JetBrains Mono', ui-monospace, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Standby · no timeline clips', cx, cy - 36);

      ctx.fillStyle = 'rgba(242, 240, 234, 0.25)';
      ctx.font = `400 ${Math.max(9, Math.round(width / 44))}px 'Bricolage Grotesque', system-ui, sans-serif`;
      ctx.fillText('Drag footage from the media bin or drop files here', cx, cy + 32);

      if (showGuides) {
        drawSafeZones(ctx, size);
      }
      return;
    }

    try {
      renderFrame(ctx, { project, time: timeSec, size, source, motion: motionDrawer, showGuides });
    } catch (error) {
      // One bad frame must not kill the monitor: paint the slate and move on.
      // The reason is still reported — a silently dark monitor is undebuggable,
      // and a failing frame is a real defect, not a cosmetic one.
      console.error('[preview] frame render failed:', error);
      ctx.fillStyle = '#0a0a0a';
      ctx.fillRect(0, 0, width, height);
    }

    // Keep repainting while media warms up so the slate becomes pixels on its own.
    cancelAnimationFrame(rafRef.current);
    if (warming && warmupRef.current < WARMUP_FRAMES) {
      warmupRef.current += 1;
      rafRef.current = requestAnimationFrame(draw);
    } else if (!warming) {
      warmupRef.current = 0;
    }
  }, [project, timeSec, width, height, showGuides]);

  // The readiness gate and seek completions fire outside React's render cycle;
  // they call through this ref so they repaint the latest props, not the ones
  // captured when the effect was set up.
  useEffect(() => {
    drawRef.current = draw;
  }, [draw]);

  useEffect(() => {
    draw();
  }, [draw]);

  return (
    <canvas
      ref={canvasRef}
      width={width}
      height={height}
      className={className}
      style={{ width: '100%', height: '100%', display: 'block' }}
      aria-label={`Program monitor at ${timeSec.toFixed(2)} seconds`}
    />
  );
}
