/**
 * The MittiMotion signature emblem.
 *
 * A bold M monogram in the surrounding ink colour with a single orange chip
 * stamped into its lower counter. Two shapes, no gradient and no stroke, so the
 * silhouette holds from a 16px favicon up to a 512px launch screen. The M
 * inherits `currentColor`, so the same component works on light and dark
 * surfaces; the orange chip is the only colour.
 *
 * The geometry matches `brand/mark.svg`.
 */
import type { CSSProperties } from 'react';
import './BrandMark.css';

export type BrandMarkSize = 'xs' | 'sm' | 'md' | 'lg' | 'hero' | number;

export interface BrandMarkProps {
  /** named step (xs 16, sm 20, md 28, lg 36, hero 64) or an exact pixel size */
  size?: BrandMarkSize;
  /** kept for API compatibility; the flat mark has no kinetic animation */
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

/** 64-cell geometry: M monogram, lower counter left open for the chip. */
const MARK_PATH = 'M10 54 V10 H21 L32 26 L43 10 H54 V54 H44 V32 L32 46 L20 32 V54 Z';
/** The one accent: an 18-unit chip filling the M's lower counter. */
const CHIP = { x: 23, y: 33, size: 18 };
const ACCENT = '#FF6A1A';

export function BrandMark({
  size = 'md',
  animated = false,
  showWordmark = false,
  subtitle,
  className,
}: BrandMarkProps) {
  const pixels = typeof size === 'number' ? size : NAMED_SIZES[size];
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
        viewBox="0 0 64 64"
        width={pixels}
        height={pixels}
        role={showWordmark ? 'img' : undefined}
        aria-label={showWordmark ? 'MittiMotion' : undefined}
        aria-hidden={showWordmark ? undefined : true}
        focusable="false"
      >
        <path d={MARK_PATH} fill="currentColor" />
        <rect fill={ACCENT} x={CHIP.x} y={CHIP.y} width={CHIP.size} height={CHIP.size} />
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