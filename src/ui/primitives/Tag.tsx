import type { ReactNode } from 'react';
import './primitives.css';

export type TagTone = 'outline' | 'neutral' | 'solid' | 'danger' | 'success' | 'warning' | 'accent';

/**
 * Small mono label for state. Semantic tones are only allowed when they mean
 * something: "needs key" is neutral, a failed key test is danger, a validated
 * export is success. Never decorative.
 */
export function Tag({
  tone = 'outline',
  children,
  className,
  title,
}: {
  tone?: TagTone;
  children: ReactNode;
  className?: string;
  title?: string;
}) {
  return (
    <span className={`mm-tag mm-tag--${tone} ${className ?? ''}`.trim()} title={title}>
      {children}
    </span>
  );
}

/** Keyboard keycap, e.g. the command-palette hint. */
export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return <kbd className={`mm-kbd ${className ?? ''}`.trim()}>{children}</kbd>;
}
