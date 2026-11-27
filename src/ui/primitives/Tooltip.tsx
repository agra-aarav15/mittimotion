import type { ReactNode } from 'react';
import './primitives.css';

export type TooltipSide = 'top' | 'right' | 'bottom' | 'left';
export type TooltipAlign = 'start' | 'center' | 'end';

/**
 * CSS-only tooltip: shows on hover and on keyboard focus-within.
 * The trigger must still carry its own accessible name (we never make the
 * tooltip the only label). No portal, no JS timers.
 *
 * `align` exists because a centred bubble on a trigger that sits against the right
 * edge of a scroll container widens that container's scrollWidth and produces a
 * phantom horizontal scrollbar. Anchoring to the trigger's own edge keeps the
 * tooltip inside the parent.
 */
export function Tooltip({
  label,
  side = 'top',
  align = 'center',
  children,
}: {
  label?: string;
  side?: TooltipSide;
  align?: TooltipAlign;
  children: ReactNode;
}) {
  if (!label) return <>{children}</>;
  return (
    <span
      className={`mm-tip mm-tip--${side}`}
      data-tip={label}
      data-align={side === 'top' || side === 'bottom' ? align : undefined}
    >
      {children}
    </span>
  );
}
