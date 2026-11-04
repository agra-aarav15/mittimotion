import type { ReactNode } from 'react';
import './primitives.css';

export interface EmptyStateProps {
  /** mono eyebrow above the headline */
  kicker?: string;
  title: string;
  body?: string;
  actions?: ReactNode;
  /** small honest footnote, e.g. "needs a provider key" */
  note?: string;
  variant?: 'default' | 'inline';
  className?: string;
}

/**
 * Empty states carry the editorial weight of the app: big Bricolage line,
 * hairline frame, one or two real actions, an honest note. No illustration,
 * no emoji.
 */
export function EmptyState({ kicker, title, body, actions, note, variant = 'default', className }: EmptyStateProps) {
  return (
    <div className={`mm-empty mm-empty--${variant} ${className ?? ''}`.trim()}>
      {kicker ? <p className="t-eyebrow mm-empty__kicker">{kicker}</p> : null}
      <h3 className="mm-empty__title">{title}</h3>
      {body ? <p className="mm-empty__body">{body}</p> : null}
      {actions ? <div className="mm-empty__actions">{actions}</div> : null}
      {note ? <p className="mm-empty__note t-meta">{note}</p> : null}
    </div>
  );
}
