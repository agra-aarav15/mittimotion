/**
 * The MittiMotion Studio Editing Bay emblem.
 *
 * Matches the Stitch reference SVG (viewBox 0 0 88 88): dual angled M wings —
 * brushed warm-silver left wing and terracotta right wing — with unique SVG
 * gradient IDs per instance so multiple marks on one screen never collide.
 */
import { useId, type CSSProperties } from 'react';
import './BrandMark.css';

export type BrandMarkSize = 'xs' | 'sm' | 'md' | 'lg' | 'hero' | number;

export interface BrandMarkProps {
  /** named step (xs 16, sm 22, md 28, lg 40, hero 88) or an exact pixel size */
  size?: BrandMarkSize;
  /** kept for API compatibility; subtle eased hover nudge only */
  animated?: boolean;
  /** render the MittiMotion serif wordmark beside the emblem */
  showWordmark?: boolean;
  /** second line of the lockup (e.g. "Studio bay") */
  subtitle?: string;
  className?: string;
}

const NAMED_SIZES: Record<'xs' | 'sm' | 'md' | 'lg' | 'hero', number> = {
  xs: 16,
  sm: 22,
  md: 28,
  lg: 40,
  hero: 88,
};

export function BrandMark({
  size = 'md',
  animated = false,
  showWordmark = false,
  subtitle,
  className,
}: BrandMarkProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const silverId = `mm-silver-${uid}`;
  const accentId = `mm-accent-${uid}`;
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
        viewBox="0 0 88 88"
        width={pixels}
        height={pixels}
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        role={showWordmark ? 'img' : undefined}
        aria-label={showWordmark ? 'MittiMotion' : undefined}
        aria-hidden={showWordmark ? undefined : true}
        focusable="false"
      >
        <defs>
          <linearGradient id={silverId} x1="12" y1="20" x2="36" y2="68" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#F4F1EF" />
            <stop offset="100%" stopColor="#8F9599" />
          </linearGradient>
          <linearGradient id={accentId} x1="44" y1="20" x2="72" y2="68" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FFB59E" />
            <stop offset="52%" stopColor="#D97757" />
            <stop offset="100%" stopColor="#8C3B22" />
          </linearGradient>
        </defs>
        <path d="M10 68L18 18L26 31L22 68H10Z" fill="#5A6065" />
        <path d="M18 18H30L42.5 46V63L24 31L18 18Z" fill={`url(#${silverId})`} />
        <path d="M78 68L70 18L62 31L66 68H78Z" fill="#522112" />
        <path d="M70 18H58L45.5 46V63L64 31L70 18Z" fill={`url(#${accentId})`} />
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
