import './primitives.css';

export interface ToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
  /** icon-only switch with aria-label fallback */
  ariaLabel?: string;
  className?: string;
}

/** Switch with a real role="switch"; the whole row is the hit target. */
export function Toggle({
  checked,
  onChange,
  label,
  description,
  disabled,
  ariaLabel,
  className,
}: ToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      className={`mm-toggle ${checked ? 'is-on' : ''} ${disabled ? 'is-disabled' : ''} ${className ?? ''}`.trim()}
      onClick={() => onChange(!checked)}
    >
      <span className="mm-toggle__copy">
        <span className="mm-toggle__label">{label}</span>
        {description ? <span className="mm-toggle__desc">{description}</span> : null}
      </span>
      <span className="mm-toggle__track" aria-hidden="true">
        <span className="mm-toggle__thumb" />
      </span>
    </button>
  );
}
