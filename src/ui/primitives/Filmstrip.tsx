import type { CSSProperties } from 'react';
import './primitives.css';

/** Tiny deterministic PRNG so the placeholder slate stays stable between renders. */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Warm-charcoal tonal steps for the celluloid slate. No colour, no scenery. */
const SLATE_STEPS = ['#1e1b18', '#232019', '#27231f'] as const;
/** Warm ivory hairlines: tick marks, registration marks, framing guides. */
const SLATE_TICK = 'rgba(245, 236, 224, 0.13)';
const SLATE_MARK = 'rgba(245, 236, 224, 0.17)';
const SLATE_GUIDE = 'rgba(245, 236, 224, 0.09)';

/**
 * Honest cinema slate for a still we do not have.
 *
 * This is deliberately NOT an illustration: a real frame we cannot show is
 * represented as unexposed film - warm-charcoal tonal steps, 1px frame tick
 * marks, registration corners and a centred aperture guide. Nothing here
 * pretends to be footage, and there are no coloured gradients or fake
 * landscapes. The real frame is rendered by the caller when one exists.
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
  const a = rand();
  const b = rand();
  const c = rand();

  const topBand = Math.round(18 + a * 10);
  const bottomBand = Math.round(58 + b * 10);
  const seamX = Math.round(22 + c * 116);
  const ticks = Array.from({ length: 11 }, (_, i) => 8 + i * 14.4);

  return (
    <svg
      className={`mm-still ${className ?? ''}`.trim()}
      viewBox="0 0 160 90"
      preserveAspectRatio="xMidYMid slice"
      role="presentation"
      style={style}
    >
      {/* Unexposed film: three warm-charcoal tonal steps, no hue. */}
      <rect width="160" height="90" fill={SLATE_STEPS[0]} />
      <rect width="160" height={topBand} fill={SLATE_STEPS[2]} fillOpacity="0.55" />
      <rect y={bottomBand} width="160" height={90 - bottomBand} fill={SLATE_STEPS[1]} />
      <rect x={seamX} y="0" width="1" height="90" fill={SLATE_GUIDE} />

      {/* Frame tick marks: 1px hairlines along the top and bottom edges. */}
      {ticks.map((x, i) => (
        <g key={i}>
          <line x1={x} y1="0" x2={x} y2={i % 2 === 0 ? 4 : 2.5} stroke={SLATE_TICK} strokeWidth="1" />
          <line x1={x} y1="90" x2={x} y2={i % 2 === 0 ? 86 : 87.5} stroke={SLATE_TICK} strokeWidth="1" />
        </g>
      ))}

      {/* Registration corners. */}
      <path d="M6 14 V6 H14" fill="none" stroke={SLATE_MARK} strokeWidth="1" />
      <path d="M146 6 H154 V14" fill="none" stroke={SLATE_MARK} strokeWidth="1" />
      <path d="M154 76 V84 H146" fill="none" stroke={SLATE_MARK} strokeWidth="1" />
      <path d="M14 84 H6 V76" fill="none" stroke={SLATE_MARK} strokeWidth="1" />

      {/* Centred aperture guide, the only "composition" on the slate. */}
      <rect x="18" y="14" width="124" height="62" fill="none" stroke={SLATE_GUIDE} strokeWidth="1" />
      <line x1="18" y1="45" x2="142" y2="45" stroke={SLATE_GUIDE} strokeWidth="1" />
      <line x1="80" y1="14" x2="80" y2="76" stroke={SLATE_GUIDE} strokeWidth="1" />

      {index != null ? (
        <text
          x="8"
          y="84"
          fill="rgba(245, 236, 224, 0.72)"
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
  /** real still (asset thumbnail) repeated across the frames */
  thumbnailUrl?: string;
  /** alias for `thumbnailUrl` */
  src?: string;
}

/**
 * A strip of frames with film perforations. Timeline clips and media tiles use
 * it so the editor reads like film, not coloured rectangles.
 *
 * When a real still is available every frame paints that still (crisp, real
 * pixels, hairline dividers). When it is not, the frames fall back to the
 * honest celluloid slate above - never a fabricated landscape.
 */
export function Filmstrip({
  seed = 1,
  frames = 6,
  height = '100%',
  className,
  showPerforations = true,
  showIndex = true,
  thumbnailUrl,
  src,
}: FilmstripProps) {
  const still = thumbnailUrl ?? src;
  const lastFrame = Math.max(1, frames - 1);

  return (
    <div className={`mm-filmstrip ${className ?? ''}`.trim()} style={{ height }}>
      {showPerforations ? <span className="mm-filmstrip__perfs mm-filmstrip__perfs--top" aria-hidden="true" /> : null}
      <div className="mm-filmstrip__frames">
        {Array.from({ length: frames }, (_, i) =>
          still ? (
            <span
              className="mm-filmstrip__frame is-still"
              key={i}
              style={{
                backgroundImage: `url(${still})`,
                backgroundPosition: `${Math.round((i / lastFrame) * 100)}% 50%`,
              }}
            />
          ) : (
            <span className="mm-filmstrip__frame" key={i}>
              <FrameStill seed={seed + i * 13} index={showIndex ? i + 1 : undefined} />
            </span>
          ),
        )}
      </div>
      {showPerforations ? <span className="mm-filmstrip__perfs mm-filmstrip__perfs--bottom" aria-hidden="true" /> : null}
    </div>
  );
}
