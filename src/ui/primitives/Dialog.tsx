import { useEffect, useId, useRef } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { IconButton } from './IconButton';
import './primitives.css';

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  kicker?: string;
  description?: string;
  children?: ReactNode;
  footer?: ReactNode;
  /** px, defaults to 520 */
  width?: number;
  className?: string;
  /** hide the close button for forced flows such as onboarding */
  hideClose?: boolean;
}

/**
 * Modal dialog. Escape closes, focus moves in and is restored on close, Tab is
 * trapped inside. Rendered in a portal so no panel/stacking context clips it.
 */
export function Dialog({
  open,
  onClose,
  title,
  kicker,
  description,
  children,
  footer,
  width = 520,
  className,
  hideClose,
}: DialogProps) {
  const titleId = useId();
  const descId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    restoreRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const focusTimer = window.setTimeout(() => {
      const first = panelRef.current?.querySelector<HTMLElement>(
        '[data-autofocus], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href]',
      );
      first?.focus();
    }, 0);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const nodeList = panelRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
      );
      if (!nodeList || nodeList.length === 0) return;
      const focusables = Array.from(nodeList);
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('keydown', onKeyDown);
      restoreRef.current?.focus?.();
    };
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div
      className={`mm-dialog-backdrop ${className?.includes('mm-sheet') ? 'mm-dialog-backdrop--sheet' : ''}`.trim()}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        className={`mm-dialog ${className ?? ''}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        style={{ '--dialog-w': `${width}px` } as CSSProperties}
      >
        <header className="mm-dialog__head">
          <div className="mm-dialog__titles">
            {kicker ? <p className="t-eyebrow">{kicker}</p> : null}
            <h2 className="mm-dialog__title" id={titleId}>
              {title}
            </h2>
            {description ? (
              <p className="mm-dialog__desc" id={descId}>
                {description}
              </p>
            ) : null}
          </div>
          {hideClose ? null : (
            <IconButton label="Close" tooltip="Close" size="sm" icon={<CloseGlyph />} onClick={onClose} />
          )}
        </header>
        {children ? <div className="mm-dialog__body">{children}</div> : null}
        {footer ? <footer className="mm-dialog__foot">{footer}</footer> : null}
      </div>
    </div>,
    document.body,
  );
}

function CloseGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
      <path d="M6.2 6.2l11.6 11.6M17.8 6.2 6.2 17.8" />
    </svg>
  );
}

export interface SheetProps extends Omit<DialogProps, 'className'> {
  side?: 'bottom' | 'right';
}

/** Bottom sheet (mobile) / side sheet (right, desktop) built on the dialog. */
export function Sheet({ side = 'bottom', ...rest }: SheetProps) {
  return <Dialog {...rest} className={`mm-sheet mm-sheet--${side}`} hideClose={rest.hideClose} />;
}
