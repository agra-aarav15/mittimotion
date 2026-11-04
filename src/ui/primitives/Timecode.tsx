import './primitives.css';

/**
 * Convert seconds to HH:MM:SS:FF. Frames are floor(frame % fps) so the
 * readout never rounds forward past the clip boundary.
 */
export function formatTimecode(seconds: number, fps = 30, withFrames = true): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const totalFrames = Math.floor(safe * fps + 1e-6);
  const frames = withFrames ? totalFrames % Math.max(1, Math.round(fps)) : 0;
  const totalSeconds = Math.floor(totalFrames / Math.max(1, Math.round(fps)));
  const s = totalSeconds % 60;
  const m = Math.floor(totalSeconds / 60) % 60;
  const h = Math.floor(totalSeconds / 3600);
  const pad = (n: number, width = 2) => String(n).padStart(width, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}${withFrames ? `:${pad(frames)}` : ''}`;
}

/** Short clock format for durations: 0:42 / 4:07 */
export function formatDuration(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const total = Math.round(safe);
  const s = total % 60;
  const m = Math.floor(total / 60) % 60;
  const h = Math.floor(total / 3600);
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export interface TimecodeProps {
  seconds: number;
  fps?: number;
  frames?: boolean;
  className?: string;
  /** dim secondary timecode (e.g. total duration) */
  dim?: boolean;
  label?: string;
}

export function Timecode({ seconds, fps = 30, frames = true, className, dim, label }: TimecodeProps) {
  return (
    <span
      className={`mm-timecode t-mono ${dim ? 'is-dim' : ''} ${className ?? ''}`.trim()}
      aria-label={label ? `${label} ${formatTimecode(seconds, fps, frames)}` : undefined}
    >
      {formatTimecode(seconds, fps, frames)}
    </span>
  );
}
