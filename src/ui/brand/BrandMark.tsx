/**
 * The MittiMotion signature emblem.
 *
 * One scale-independent inline-SVG definition: a glossy obsidian squircle with a
 * warm inner rim, three tapered orange motion trails, and an ivory play triangle
 * split into twin pause bars by a negative-space cut, finished with a kinetic
 * spark. It is a real two-tone emblem rather than a 1.5px wireframe, and it reads
 * from a 16px favicon up to a 1024px hero.
 *
 * `scripts/generate-icons.mjs` rasterises the exact same geometry into the
 * platform assets (favicon, .ico, Linux PNGs, Android mipmaps and splash), so the
 * shipped app and the OS icons are the same mark.
 */
import { useId } from 'react';
import type { CSSProperties } from 'react';
import './BrandMark.css';

export type BrandMarkSize = 'xs' | 'sm' | 'md' | 'lg' | 'hero' | number;

export interface BrandMarkProps {
  /** named step (xs 16, sm 20, md 28, lg 36, hero 64) or an exact pixel size */
  size?: BrandMarkSize;
  /** kinetic trails + glyph breathing; automatically off under reduced motion */
  animated?: boolean;
  /** render the MittiMotion lockup beside the badge */
  showWordmark?: boolean;
  /** second line of the lockup (e.g. "Studio") */
  subtitle?: string;
  className?: string;
}

const NAMED_SIZES: Record<'xs' | 'sm' | 'md' | 'lg' | 'hero', number> = {
  xs: 16,
  sm: 20,
  md: 28,
  lg: 36,
  hero: 64,
};

/**
 * A tapered bar: the convex hull of two circles, drawn as a capsule with
 * different end radii. Every trail is horizontal, so the hull is exact.
 */
function taperedBar(ax: number, ay: number, bx: number, by: number, ra: number, rb: number): string {
  return [
    `M ${ax} ${ay - ra}`,
    `L ${bx} ${by - rb}`,
    `A ${rb} ${rb} 0 0 1 ${bx} ${by + rb}`,
    `L ${ax} ${ay + ra}`,
    `A ${ra} ${ra} 0 0 1 ${ax} ${ay - ra}`,
    'Z',
  ].join(' ');
}

/** Trail geometry in the 100×100 emblem space: staggered, tapering toward the glyph. */
const TRAILS = [
  { d: taperedBar(13, 31, 33.5, 31, 5.2, 2.3), delay: 0 },
  { d: taperedBar(11, 50, 37.5, 50, 6, 2.7), delay: 1 },
  { d: taperedBar(13, 69, 33.5, 69, 5.2, 2.3), delay: 2 },
];

/** Kinetic sparkle: a four-point star, one tapered tip per axis. */
const SPARK_CENTER: [number, number] = [77.5, 24.5];
const SPARK_TIPS: [number, number][] = [
  [83.3, 24.5],
  [71.7, 24.5],
  [77.5, 30.3],
  [77.5, 18.7],
];
const SPARK_PATHS = SPARK_TIPS.map(([bx, by]) =>
  taperedBar(SPARK_CENTER[0], SPARK_CENTER[1], bx, by, 1.3, 0.26),
);

/**
 * Detail ladder, mirrored by `scripts/generate-icons.mjs` so the SVG and the
 * raster icons degrade identically: below ~26px the negative-space slot is
 * sub-pixel and the twin bars unioned with the triangle read as a slab, so the
 * emblem drops back to trails + the solid play apex.
 */
function isFullDetail(pixels: number): boolean {
  return pixels >= 26;
}

export function BrandMark({
  size = 'md',
  animated = false,
  showWordmark = false,
  subtitle,
  className,
}: BrandMarkProps) {
  const pixels = typeof size === 'number' ? size : NAMED_SIZES[size];
  const full = isFullDetail(pixels);
  // Gradient ids must be unique per instance: several marks can share a page.
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const id = (name: string) => `bm-${uid}-${name}`;
  const classes = [
    'brandmark',
    animated ? 'brandmark--animated' : '',
    showWordmark ? 'brandmark--lockup' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <span
      className={classes}
      style={{ ['--brandmark-size' as string]: `${pixels}px` } as CSSProperties}
    >
      <svg
        className="brandmark__svg"
        viewBox="0 0 100 100"
        width={pixels}
        height={pixels}
        role={showWordmark ? 'img' : undefined}
        aria-label={showWordmark ? 'MittiMotion' : undefined}
        aria-hidden={showWordmark ? undefined : true}
        focusable="false"
      >
        <defs>
          {/* Obsidian bevel: dark at the top, a touch warmer at the bottom. */}
          <linearGradient id={id('bevel')} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#0b0a09" />
            <stop offset="0.58" stopColor="#100e0c" />
            <stop offset="1" stopColor="#171412" />
          </linearGradient>
          {/* Radiant orange, hottest behind the trails. */}
          <linearGradient id={id('trail')} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#ff6a1a" />
            <stop offset="0.55" stopColor="#e07a4f" />
            <stop offset="1" stopColor="#f3a26d" />
          </linearGradient>
          <linearGradient id={id('glyph')} x1="0.1" y1="0" x2="0.5" y2="1">
            <stop offset="0" stopColor="#fffdf9" />
            <stop offset="0.62" stopColor="#fff6ed" />
            <stop offset="1" stopColor="#efe4d6" />
          </linearGradient>
          {/* Inner specular rim: warm highlight top-left, milled dark right. */}
          <linearGradient id={id('rim')} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#ff8a4c" stopOpacity="0.28" />
            <stop offset="0.52" stopColor="#ff8a4c" stopOpacity="0.06" />
            <stop offset="1" stopColor="#26211d" stopOpacity="1" />
          </linearGradient>
          <radialGradient id={id('gloss')} cx="0.32" cy="0.2" r="0.66">
            <stop offset="0" stopColor="#fff6ed" stopOpacity="0.16" />
            <stop offset="0.6" stopColor="#fff6ed" stopOpacity="0.035" />
            <stop offset="1" stopColor="#fff6ed" stopOpacity="0" />
          </radialGradient>
          <clipPath id={id('badge')}>
            <rect x="0" y="0" width="100" height="100" rx="22" />
          </clipPath>
          {/* The negative-space cut that splits the play triangle between the bars. */}
          <mask id={id('cut')}>
            <rect x="0" y="0" width="100" height="100" fill="#ffffff" />
            <rect x="51" y="18" width="3.4" height="64" rx="1.7" fill="#000000" />
          </mask>
        </defs>

        {/* Badge: obsidian squircle, glass gloss, inner rim. */}
        <rect x="0" y="0" width="100" height="100" rx="22" fill={`url(#${id('bevel')})`} />
        <g clipPath={`url(#${id('badge')})`}>
          <ellipse cx="30" cy="17" rx="48" ry="34" fill={`url(#${id('gloss')})`} />
        </g>
        <rect
          x="1.1"
          y="1.1"
          width="97.8"
          height="97.8"
          rx="21"
          fill="none"
          stroke={`url(#${id('rim')})`}
          strokeWidth="2.2"
        />

        {/* Speed trails with staggered momentum. */}
        <g className="brandmark__trails">
          {TRAILS.map((trail) => (
            <path
              key={trail.delay}
              className="brandmark__trail"
              d={trail.d}
              fill={`url(#${id('trail')})`}
            />
          ))}
        </g>

        {/* Play apex, cut by the negative-space slot. */}
        <g mask={full ? `url(#${id('cut')})` : undefined}>
          <polygon points="43.5,26.5 43.5,73.5 82,50" fill={`url(#${id('glyph')})`} />
        </g>
        {/* Twin pause bars: the other half of the play/pause morph. */}
        {full ? (
          <g className="brandmark__bars" fill={`url(#${id('glyph')})`}>
            <rect x="43.5" y="26" width="7.6" height="48" rx="2.6" />
            <rect x="54.4" y="26" width="7.6" height="48" rx="2.6" />
          </g>
        ) : null}

        {/* Kinetic sparkle. */}
        {full ? (
          <g className="brandmark__spark" fill="#fffdf9" opacity="0.95">
            {SPARK_PATHS.map((d) => (
              <path key={d} d={d} />
            ))}
          </g>
        ) : null}
      </svg>

      {showWordmark ? (
        <span className="brandmark__lockup">
          <span className="brandmark__word">MittiMotion</span>
          {subtitle ? <span className="brandmark__sub">{subtitle}</span> : null}
        </span>
      ) : null}
    </span>
  );
}

export default BrandMark;
