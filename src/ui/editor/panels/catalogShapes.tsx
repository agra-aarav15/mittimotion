/**
 * Element and layout previews: inline SVG drawn from the catalog data itself.
 * Shapes come from the element ShapeStyle, layouts from their normalised rects.
 * No emoji, no glyph fonts, no image assets.
 */
import type { ReactNode } from 'react';
import type { ShapeStyle } from '@/core/types';

// ---------------------------------------------------------------------------
// element previews
// ---------------------------------------------------------------------------

/** Fill with an explicit alpha, for SVG previews of translucent shapes. */
function fade(fill: string, alpha: number): string {
  if (!fill || fill === 'transparent') return 'transparent';
  const hex = /^#([0-9a-f]{6})$/i.exec(fill.trim());
  if (hex) {
    const value = Number.parseInt(hex[1], 16);
    return `rgba(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}, ${alpha})`;
  }
  return fill;
}

/**
 * An inline SVG preview of an element's ShapeStyle. The sample subject is drawn
 * first so bars, frames, rings and callouts read the way they will on a clip;
 * strokes are the catalog's own stroke colour. No emoji, no glyph fonts.
 */
export function elementShape(shape: Partial<ShapeStyle> & { kind: ShapeStyle['kind'] }): ReactNode {
  const kind = shape.kind;
  const fill = shape.fill ?? 'transparent';
  const stroke = shape.stroke ?? undefined;
  const strokeWidth = shape.strokeWidth && shape.strokeWidth > 0 ? shape.strokeWidth : undefined;
  const radius = Math.max(0, (shape.radius ?? 0.06) * 24);
  const subject = 'rgba(242, 240, 234, 0.16)';
  const progress = shape.progress ?? 0.65;

  let art: ReactNode;
  switch (kind) {
    case 'ellipse':
      art = <ellipse cx="48" cy="32" rx="18" ry="18" fill={fill} stroke={stroke} strokeWidth={strokeWidth} />;
      break;
    case 'triangle':
      art = <polygon points="48,16 67,48 29,48" fill={fill} stroke={stroke} strokeWidth={strokeWidth} />;
      break;
    case 'star':
      art = <polygon points="48,14 55,28 70,30 59,41 62,56 48,49 34,56 37,41 26,30 41,28" fill={fill} stroke={stroke} strokeWidth={strokeWidth} />;
      break;
    case 'ring':
      art = <circle cx="48" cy="32" r="15" fill="none" stroke={stroke ?? fill} strokeWidth={strokeWidth ?? 3} />;
      break;
    case 'line':
      art = <line x1="22" y1="32" x2="74" y2="32" stroke={stroke ?? fill} strokeWidth={strokeWidth ?? 3} strokeLinecap="round" />;
      break;
    case 'arrow':
      art = <path d="M26 46 L70 18 M70 18 L54 17 M70 18 L69 34" fill="none" stroke={stroke ?? fill} strokeWidth={strokeWidth ?? 3} strokeLinecap="round" strokeLinejoin="round" />;
      break;
    case 'frame':
      art = <rect x="20" y="14" width="56" height="36" rx={radius * 0.5} fill="none" stroke={stroke ?? fill} strokeWidth={strokeWidth ?? 3} />;
      break;
    case 'highlight':
      art = <rect x="22" y="30" width="52" height="12" rx="6" fill={fade(fill, 0.72)} stroke={stroke} strokeWidth={strokeWidth} />;
      break;
    case 'progress':
      art = (
        <g>
          <rect x="22" y="28" width="52" height="8" rx="4" fill={fade(fill, 0.3)} />
          <rect x="22" y="28" width={52 * progress} height="8" rx="4" fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
        </g>
      );
      break;
    case 'speech-bubble':
      art = <path d={`M24 16 H72 A${radius} ${radius} 0 0 1 72 ${16 + radius} V${46 - radius} A${radius} ${radius} 0 0 1 ${72 - radius} 46 H36 L26 54 V46 H${24 + radius} A${radius} ${radius} 0 0 1 24 ${46 - radius} V${16 + radius} A${radius} ${radius} 0 0 1 ${24 + radius} 16 Z`} fill={fill} stroke={stroke} strokeWidth={strokeWidth} />;
      break;
    case 'grid':
      art = (
        <g stroke={stroke ?? fill} strokeWidth={strokeWidth ?? 1} fill="none">
          <rect x="20" y="14" width="56" height="36" />
          <line x1="38.67" y1="14" x2="38.67" y2="50" />
          <line x1="57.33" y1="14" x2="57.33" y2="50" />
          <line x1="20" y1="26" x2="76" y2="26" />
          <line x1="20" y1="38" x2="76" y2="38" />
        </g>
      );
      break;
    case 'backdrop':
      art = <rect x="16" y="18" width="64" height="28" rx="4" fill={fill} />;
      break;
    case 'icon': {
      const iconFill = fill === 'transparent' ? 'rgba(242, 240, 234, 0.7)' : fill;
      if (shape.icon === 'check') {
        art = <path d="M26 34 L40 46 L70 18" fill="none" stroke={iconFill} strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />;
      } else if (shape.icon === 'sparkle') {
        art = (
          <g fill={iconFill}>
            <polygon points="38,12 42,26 56,30 42,34 38,48 34,34 20,30 34,26" />
            <polygon points="62,28 65,37 74,40 65,43 62,52 59,43 50,40 59,37" />
          </g>
        );
      } else if (shape.icon === 'zap') {
        art = <polygon points="53,10 32,36 46,36 42,54 64,26 50,26" fill={iconFill} />;
      } else {
        art = <path d="M48 52 C22 38 20 26 28 20 C35 14 44 18 48 24 C52 18 61 14 68 20 C76 26 74 38 48 52 Z" fill={iconFill} />;
      }
      break;
    }
    default:
      art = <rect x="22" y="18" width="52" height="28" rx={radius} fill={fill} stroke={stroke} strokeWidth={strokeWidth} />;
      break;
  }

  return (
    <svg
      className="catalog-tile__svg"
      viewBox="0 0 96 64"
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
      focusable="false"
    >
      <ellipse cx="48" cy="34" rx="13" ry="13" fill={subject} />
      <rect x="15" y="44" width="66" height="4" rx="2" fill={subject} />
      {art}
    </svg>
  );
}

// ---------------------------------------------------------------------------
// layout previews
// ---------------------------------------------------------------------------

/** The normalised slot rects of one layout, drawn as a diagram. */
export function layoutDiagram(
  rects: Array<{ x: number; y: number; w: number; h: number }>,
): ReactNode {
  return (
    <svg
      className="catalog-layout__svg"
      viewBox="0 0 100 56"
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="0" y="0" width="100" height="56" fill="var(--surface-1)" />
      {rects.map((rect, index) => (
        <rect
          key={index}
          x={rect.x * 100}
          y={rect.y * 56}
          width={rect.w * 100}
          height={rect.h * 56}
          fill="var(--surface-3)"
          stroke="var(--line-strong)"
          strokeWidth="1"
        />
      ))}
    </svg>
  );
}
