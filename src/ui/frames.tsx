import type { ReactNode } from 'react';
import './frames.css';

/**
 * Frame geometry helpers: the aspect box used for previews/presets and the
 * drawn 9:16 still that stands in for the compositor until the renderer lands.
 * Everything here is monochrome; media colour will come from real frames only.
 */

export type Ratio = '9:16' | '16:9' | '1:1' | '4:5';

/** A letterboxed frame with crop marks. Children render inside the ratio box. */
export function AspectFrame({
  ratio,
  children,
  className,
  marks = true,
}: {
  ratio: Ratio;
  children?: ReactNode;
  className?: string;
  marks?: boolean;
}) {
  const [w, h] = ratio.split(':').map(Number);
  return (
    <div className={`mm-aspect ${className ?? ''}`.trim()} style={{ aspectRatio: `${w} / ${h}` }}>
      {children}
      {marks ? (
        <>
          <span className="crop crop--tl" />
          <span className="crop crop--tr" />
          <span className="crop crop--bl" />
          <span className="crop crop--br" />
        </>
      ) : null}
    </div>
  );
}

/** Tiny wireframe of an aspect ratio for preset pickers. Purely drawn. */
export function AspectDiagram({
  ratio,
  active = false,
  size = 36,
}: {
  ratio: Ratio;
  active?: boolean;
  size?: number;
}) {
  const [w, h] = ratio.split(':').map(Number);
  const maxW = 34;
  const maxH = 28;
  const scale = Math.min(maxW / w, maxH / h);
  const width = Math.round(w * scale);
  const height = Math.round(h * scale);
  const x = (44 - width) / 2;
  const y = (size - height) / 2;
  return (
    <svg
      className={`mm-aspectdiagram ${active ? 'is-active' : ''}`.trim()}
      width={44}
      height={size}
      viewBox={`0 0 44 ${size}`}
      fill="none"
      stroke="currentColor"
      aria-hidden="true"
    >
      <rect x={x} y={y} width={width} height={height} strokeWidth="1" />
      <path d={`M${x} ${y} L${x + width} ${y + height}`} strokeWidth="0.6" opacity="0.25" />
      <path d={`M${x + 3} ${y} v-2 M${x + width - 3} ${y} v-2 M${x} ${y + 3} h-2 M${x} ${y + height - 3} h-2`} strokeWidth="0.8" opacity="0.5" />
    </svg>
  );
}

export interface PreviewStillProps {
  timecode: string;
  caption?: string;
  lowerThird?: { title: string; subtitle: string };
  showGuides?: boolean;
  qualityLabel?: string;
}

/**
 * Drawn stand-in for the program monitor. It is shown only when no project is
 * supplied to PreviewStage; once a project is loaded the real canvas
 * compositor (PreviewCanvas) renders the monitor instead. The UI labels it as
 * a mock still so nobody mistakes this for decoded footage.
 */
export function PreviewStill({ timecode, caption, lowerThird, showGuides = true }: PreviewStillProps) {
  return (
    <svg viewBox="0 0 270 480" className="mm-previewstill" role="img" aria-label="Drawn mock still — no project loaded to composite">
      <rect width="270" height="480" fill="#0d0d0d" />

      {/* back wall: hairline texture, not a gradient */}
      <path d="M0 96h270M0 192h270M0 288h270M0 384h270" stroke="#f2f0ea" strokeOpacity="0.028" strokeWidth="1" />

      {/* window: light through a four-pane sash, rooftops outside */}
      <g>
        <rect x="150" y="42" width="100" height="176" fill="#8f8c83" opacity="0.52" />
        <path d="M158 190h26v-16h14v10h18v-20h20v26" fill="#0b0b0b" opacity="0.5" />
        <path d="M158 150h12v-16h10v8h12" fill="#0b0b0b" opacity="0.32" />
        <path d="M150 214h100" stroke="#080808" strokeWidth="2.4" />
        <rect x="150" y="42" width="100" height="176" fill="none" stroke="#080808" strokeWidth="3" />
        <path d="M150 104h100M150 162h100M200 42v176" stroke="#080808" strokeWidth="2.4" />
        <path d="M236 42h14v176h-14z" fill="#080808" opacity="0.5" />
        <path d="M150 140h86" stroke="#080808" strokeWidth="0.4" opacity="0.4" />
      </g>

      {/* light spill on the floor */}
      <path d="M156 220 96 372h128l-30-152z" fill="#f2f0ea" opacity="0.035" />

      {/* pendant lamp */}
      <path d="M64 0v54" stroke="#f2f0ea" strokeOpacity="0.22" strokeWidth="1" />
      <path d="M52 68 64 54l12 14z" fill="#0b0b0b" stroke="#f2f0ea" strokeOpacity="0.18" strokeWidth="0.8" />
      <circle cx="64" cy="72" r="11" fill="#f2f0ea" opacity="0.05" />

      {/* figure */}
      <circle cx="96" cy="242" r="27" fill="#060606" />
      <path d="M60 292c6-19 18-28 36-28s31 9 37 28l9 96H52z" fill="#060606" />
      <path d="M117 218c8 7 12 16 13 27" stroke="#f2f0ea" strokeOpacity="0.24" strokeWidth="1.4" fill="none" />
      <path d="M128 262c5 12 8 26 9 40" stroke="#f2f0ea" strokeOpacity="0.12" strokeWidth="1.2" fill="none" />

      {/* room */}
      <path d="M0 372h270" stroke="#f2f0ea" strokeOpacity="0.16" strokeWidth="1" />
      <rect y="372" width="270" height="108" fill="#0a0a0a" />
      <rect x="14" y="336" width="80" height="36" fill="#141414" />
      <path d="M14 336h80" stroke="#f2f0ea" strokeOpacity="0.14" strokeWidth="1" />
      <rect x="180" y="352" width="36" height="20" fill="#101010" />
      <path d="M226 390c14-20 26-25 44-22" stroke="#f2f0ea" strokeOpacity="0.12" strokeWidth="1.2" fill="none" />

      {/* left edge falloff, drawn flat */}
      <path d="M0 0h54L0 480z" fill="#000" opacity="0.35" />

      {showGuides ? (
        <g stroke="#f2f0ea" strokeOpacity="0.2" strokeWidth="0.7" strokeDasharray="3 4" fill="none">
          <path d="M90 0v480M180 0v480M0 160h270M0 320h270" />
          <rect x="27" y="48" width="216" height="384" strokeOpacity="0.1" />
          <path d="M127 240h16M135 232v16" strokeOpacity="0.32" />
        </g>
      ) : null}

      {/* lower third motion graphic */}
      {lowerThird ? (
        <g>
          <path d="M24 332h64" stroke="#f2f0ea" strokeWidth="1" strokeOpacity="0.8" />
          <text x="24" y="350" fill="#f2f0ea" style={{ fontFamily: 'var(--font-mono)', fontSize: 8.5, letterSpacing: '0.16em' }}>
            {lowerThird.title}
          </text>
          <text x="24" y="362" fill="#f2f0ea" fillOpacity="0.55" style={{ fontFamily: 'var(--font-mono)', fontSize: 6.5, letterSpacing: '0.18em' }}>
            {lowerThird.subtitle}
          </text>
        </g>
      ) : null}

      {/* caption */}
      {caption ? (
        <g>
          <rect x="39" y="404" width="192" height="26" fill="#080808" opacity="0.72" />
          <text
            x="135"
            y="421"
            textAnchor="middle"
            fill="#f2f0ea"
            style={{ fontFamily: 'var(--font-ui)', fontSize: 12, fontWeight: 500, letterSpacing: '-0.01em' }}
          >
            {caption}
          </text>
        </g>
      ) : null}

      {/* monitor readouts */}
      <g>
        <rect x="10" y="10" width="62" height="15" fill="#080808" opacity="0.6" />
        <text x="15" y="20.5" fill="#f2f0ea" fillOpacity="0.75" style={{ fontFamily: 'var(--font-mono)', fontSize: 7, letterSpacing: '0.08em' }}>
          {timecode}
        </text>
        <text x="258" y="471" textAnchor="end" fill="#f2f0ea" fillOpacity="0.4" style={{ fontFamily: 'var(--font-mono)', fontSize: 6, letterSpacing: '0.14em' }}>
          1080 × 1920 · 30
        </text>
      </g>
    </svg>
  );
}

/** Used by the editor stage and mobile preview. */
export function MonitorFrame({
  ratio = '9:16',
  children,
  className,
}: {
  ratio?: Ratio;
  children: ReactNode;
  className?: string;
}) {
  return (
    <AspectFrame ratio={ratio} className={`mm-monitor ${className ?? ''}`.trim()}>
      {children}
    </AspectFrame>
  );
}
