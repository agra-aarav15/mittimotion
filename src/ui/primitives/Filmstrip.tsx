import type { CSSProperties } from 'react';
import './primitives.css';

/** Tiny deterministic PRNG so placeholder stills stay stable between renders. */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TONES = ['#111111', '#151515', '#1a1a1a', '#1e1e1e', '#232323'];

/**
 * A drawn stand-in for a real frame thumbnail. Four monochrome compositions
 * picked deterministically from a seed, so the same asset always has the same
 * still. Used for media bins and filmstrips until the decode pipeline can hand
 * us real frames (M3). Never claims to be footage: the surrounding UI labels
 * placeholders honestly.
 */
export function FrameStill({
  seed = 1,
  index,
  className,
  style,
}: {
  seed?: number;
  index?: number;
  className?: string;
  style?: CSSProperties;
}) {
  const rand = mulberry32(seed * 7919 + 17);
  const variant = Math.floor(rand() * 4);
  const bg = TONES[Math.floor(rand() * TONES.length)];
  const a = rand();
  const b = rand();
  const c = rand();
  const shape = '#2c2c2c';
  const shape2 = '#3a3a3a';
  const line = 'rgba(242,240,234,0.22)';

  return (
    <svg
      className={`mm-still ${className ?? ''}`.trim()}
      viewBox="0 0 160 90"
      preserveAspectRatio="xMidYMid slice"
      role="presentation"
      style={style}
    >
      <rect width="160" height="90" fill={bg} />
      {variant === 0 ? (
        // horizon + low sun + walking figures
        <>
          <circle cx={30 + a * 100} cy={54 + b * 8} r={12 + c * 8} fill={shape2} />
          <rect x="0" y="66" width="160" height="24" fill={shape} />
          <path d={`M0 66 H160`} stroke={line} strokeWidth="0.8" />
          {[0, 1, 2].map((i) => (
            <g key={i} fill="#0c0c0c">
              <circle cx={34 + a * 60 + i * 22} cy={56 + i * 2} r="2.4" />
              <rect x={31.5 + a * 60 + i * 22} y={58 + i * 2} width="5" height="12" rx="1" />
            </g>
          ))}
        </>
      ) : variant === 1 ? (
        // architecture: vertical slabs + diagonal
        <>
          <rect x={10 + a * 40} y="0" width={18 + b * 20} height="90" fill={shape} />
          <rect x={74 + b * 30} y="12" width="10" height="78" fill={shape2} />
          <rect x="114" y="0" width="46" height="90" fill={TONES[2]} />
          <path d="M0 74 L160 26" stroke={line} strokeWidth="0.9" />
          <path d="M0 80 L160 32" stroke="rgba(242,240,234,0.08)" strokeWidth="0.8" />
          <rect x="126" y="14" width="22" height="28" fill="rgba(242,240,234,0.06)" />
        </>
      ) : variant === 2 ? (
        // portrait study: head/shoulder abstraction
        <>
          <circle cx={54 + a * 52} cy="34" r="17" fill={shape2} />
          <path d={`M${20 + a * 30} 90 Q${70 + b * 20} 44 ${150} 90 Z`} fill={shape} />
          <path d="M0 20 H160" stroke={line} strokeWidth="0.7" />
          <path d="M0 70 H160" stroke="rgba(242,240,234,0.1)" strokeWidth="0.7" />
        </>
      ) : (
        // texture: rule pattern, ring and ruled band
        <>
          {Array.from({ length: 9 }, (_, i) => (
            <path key={i} d={`M0 ${10 + i * 9} H160`} stroke="rgba(242,240,234,0.07)" strokeWidth="0.7" />
          ))}
          <rect x="0" y="52" width="160" height="38" fill="rgba(0,0,0,0.35)" />
          <circle cx={44 + a * 72} cy={38 + b * 14} r={13 + c * 9} fill="none" stroke="rgba(242,240,234,0.18)" strokeWidth="1.2" />
          <circle cx={44 + a * 72} cy={38 + b * 14} r={4 + c * 2} fill={shape2} />
          <path d={`M8 78 h${22 + a * 30}`} stroke={line} strokeWidth="0.8" />
          <path d={`M${120 - b * 22} 90 L${96 + a * 18} ${44 + c * 16} L160 90`} fill="rgba(0,0,0,0.22)" />
        </>
      )}
      {index != null ? (
        <text
          x="8"
          y="84"
          fill="rgba(242,240,234,0.55)"
          style={{ fontFamily: 'var(--font-mono)', fontSize: 7, letterSpacing: '0.08em' }}
        >
          {String(index).padStart(3, '0')}
        </text>
      ) : null}
    </svg>
  );
}

export interface FilmstripProps {
  seed?: number;
  frames?: number;
  /** px height; defaults to filling the container */
  height?: number | string;
  className?: string;
  showPerforations?: boolean;
  /** frame index burn-in; off for tiny timeline strips */
  showIndex?: boolean;
}

/**
 * A strip of drawn frames with film perforations. Timeline clips and media
 * tiles use it so the editor reads like film, not coloured rectangles.
 */
export function Filmstrip({
  seed = 1,
  frames = 6,
  height = '100%',
  className,
  showPerforations = true,
  showIndex = true,
}: FilmstripProps) {
  return (
    <div className={`mm-filmstrip ${className ?? ''}`.trim()} style={{ height }}>
      {showPerforations ? <span className="mm-filmstrip__perfs mm-filmstrip__perfs--top" aria-hidden="true" /> : null}
      <div className="mm-filmstrip__frames">
        {Array.from({ length: frames }, (_, i) => (
          <span className="mm-filmstrip__frame" key={i}>
            <FrameStill seed={seed + i * 13} index={showIndex ? i + 1 : undefined} />
          </span>
        ))}
      </div>
      {showPerforations ? <span className="mm-filmstrip__perfs mm-filmstrip__perfs--bottom" aria-hidden="true" /> : null}
    </div>
  );
}
