import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import './primitives.css';

export interface MenuItem {
  id: string;
  label: string;
  icon?: ReactNode;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  onSelect?: () => void;
}

export interface MenuSeparator {
  kind: 'separator';
  id: string;
}

export type MenuEntry = MenuItem | MenuSeparator;

export interface MenuProps {
  items: MenuEntry[];
  /** accessible name of the menu */
  label: string;
  align?: 'start' | 'end';
  className?: string;
  children: ReactNode;
}

function isSeparator(entry: MenuEntry): entry is MenuSeparator {
  return (entry as MenuSeparator).kind === 'separator';
}

/**
 * Small popover menu for row actions. Trigger is any button you pass; the
 * wrapper handles outside-click, Escape, and focus moving into the menu.
 */
export function Menu({ items, label, align = 'end', className, children }: MenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    const focusTimer = window.setTimeout(() => itemRefs.current.find(Boolean)?.focus(), 0);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.clearTimeout(focusTimer);
    };
  }, [open]);

  function onMenuKeyDown(event: React.KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const focusables = itemRefs.current.filter((el): el is HTMLButtonElement => Boolean(el));
    if (focusables.length === 0) return;
    const current = focusables.findIndex((el) => el === document.activeElement);
    const delta = event.key === 'ArrowDown' ? 1 : -1;
    focusables[(current + delta + focusables.length) % focusables.length]?.focus();
  }

  return (
    <span ref={rootRef} className={`mm-menu ${className ?? ''}`.trim()}>
      <span className="mm-menu__trigger" onClick={() => setOpen((v) => !v)} role="presentation">
        {children}
      </span>
      {open ? (
        <span className={`mm-menu__popup mm-menu__popup--${align}`} role="menu" aria-label={label} onKeyDown={onMenuKeyDown}>
          {items.map((entry, index) =>
            isSeparator(entry) ? (
              <span key={entry.id} className="mm-menu__separator" role="separator" />
            ) : (
              <button
                key={entry.id}
                ref={(el) => {
                  itemRefs.current[index] = el;
                }}
                type="button"
                role="menuitem"
                className={`mm-menu__item ${entry.danger ? 'is-danger' : ''}`.trim()}
                disabled={entry.disabled}
                onClick={() => {
                  setOpen(false);
                  entry.onSelect?.();
                }}
              >
                {entry.icon ? <span className="mm-menu__icon">{entry.icon}</span> : <span className="mm-menu__icon" />}
                <span className="mm-menu__label">{entry.label}</span>
                {entry.shortcut ? <span className="mm-menu__shortcut t-mono">{entry.shortcut}</span> : null}
              </button>
            ),
          )}
        </span>
      ) : null}
    </span>
  );
}
