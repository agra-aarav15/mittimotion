import { useRef } from 'react';
import type { ReactNode } from 'react';
import './primitives.css';

export interface TabItem {
  id: string;
  label: string;
  count?: number;
  icon?: ReactNode;
  disabled?: boolean;
}

export interface TabsProps {
  items: TabItem[];
  value: string;
  onChange: (id: string) => void;
  ariaLabel: string;
  variant?: 'underline' | 'segmented' | 'rail';
  className?: string;
}

/**
 * Tabs with roving focus. Arrow keys move between tabs, Home/End jump to the
 * ends, selection follows focus — the pattern expected from desktop editors.
 */
export function Tabs({ items, value, onChange, ariaLabel, variant = 'underline', className }: TabsProps) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const enabled = items.filter((t) => !t.disabled);

  function move(delta: number | 'first' | 'last') {
    if (enabled.length === 0) return;
    const currentIndex = enabled.findIndex((t) => t.id === value);
    let nextIndex: number;
    if (delta === 'first') nextIndex = 0;
    else if (delta === 'last') nextIndex = enabled.length - 1;
    else nextIndex = (Math.max(0, currentIndex) + delta + enabled.length) % enabled.length;
    const next = enabled[nextIndex];
    onChange(next.id);
    const target = items.findIndex((t) => t.id === next.id);
    refs.current[target]?.focus();
  }

  return (
    <div
      className={`mm-tabs mm-tabs--${variant} ${className ?? ''}`.trim()}
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
          e.preventDefault();
          move(1);
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
          e.preventDefault();
          move(-1);
        } else if (e.key === 'Home') {
          e.preventDefault();
          move('first');
        } else if (e.key === 'End') {
          e.preventDefault();
          move('last');
        }
      }}
    >
      {items.map((item, i) => {
        const selected = item.id === value;
        return (
          <button
            key={item.id}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`mm-tab-${item.id}`}
            aria-selected={selected}
            aria-controls={`mm-tabpanel-${item.id}`}
            tabIndex={selected ? 0 : -1}
            disabled={item.disabled}
            className={`mm-tabs__tab ${selected ? 'is-selected' : ''}`.trim()}
            onClick={() => onChange(item.id)}
          >
            {item.icon ? <span className="mm-tabs__icon">{item.icon}</span> : null}
            <span className="mm-tabs__label">{item.label}</span>
            {item.count != null ? <span className="mm-tabs__count t-num">{item.count}</span> : null}
          </button>
        );
      })}
    </div>
  );
}
