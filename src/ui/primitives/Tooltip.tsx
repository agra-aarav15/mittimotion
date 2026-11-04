import type { ReactNode } from 'react';
import './primitives.css';

export type TooltipSide = 'top' | 'right' | 'bottom' | 'left';

/**
 * CSS-only tooltip: shows on hover and on keyboard focus-within.
 * The trigger must still carry its own accessible name (we never make the
 * tooltip the only label). No portal, no JS timers.
 */
export function Tooltip({
  label,
  side = 'top',
  children,
}: {
  label?: string;
  side?: TooltipSide;
  children: ReactNode;
}) {
  if (!label) return <>{children}</>;
  return (
    <span className={`mm-tip mm-tip--${side}`} data-tip={label}>
      {children}
    </span>
  );
}
