import { useId } from 'react';
import './primitives.css';

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps {
  label?: string;
  ariaLabel?: string;
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  disabled?: boolean;
  size?: 'sm' | 'md';
  id?: string;
  className?: string;
}

/** Labelled native select with a drawn chevron. */
export function Select({
  label,
  ariaLabel,
  value,
  onChange,
  options,
  disabled,
  size = 'md',
  id,
  className,
}: SelectProps) {
  const autoId = useId();
  const selectId = id ?? autoId;
  return (
    <div className={`mm-select mm-select--${size} ${disabled ? 'is-disabled' : ''} ${className ?? ''}`.trim()}>
      {label ? (
        <label className="mm-select__label" htmlFor={selectId}>
          {label}
        </label>
      ) : null}
      <span className="mm-select__control">
        <select
          id={selectId}
          className="mm-select__native"
          value={value}
          aria-label={label ? undefined : ariaLabel}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
        >
          {options.map((o) => (
            <option key={o.value} value={o.value} disabled={o.disabled}>
              {o.label}
            </option>
          ))}
        </select>
        <svg
          className="mm-select__chev"
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m6.5 9.5 5.5 5.5 5.5-5.5" />
        </svg>
      </span>
    </div>
  );
}
