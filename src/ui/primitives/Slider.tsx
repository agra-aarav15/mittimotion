import { useId } from 'react';
import './primitives.css';

export interface SliderProps {
  /** visible label; if omitted pass ariaLabel */
  label?: string;
  ariaLabel?: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (value: number) => void;
  /** fires when the user releases the thumb / leaves the slider (one undo step per drag) */
  onCommit?: (value: number) => void;
  format?: (value: number) => string;
  disabled?: boolean;
  /** compact variant hides the value readout */
  hideValue?: boolean;
  className?: string;
}

/**
 * Native range input, restyled with hairline track and paper thumb.
 * Keyboard support is native: arrows step, Home/End jump to the ends.
 */
export function Slider({
  label,
  ariaLabel,
  value,
  min = 0,
  max = 100,
  step = 1,
  onChange,
  onCommit,
  format,
  disabled,
  hideValue,
  className,
}: SliderProps) {
  const id = useId();
  const readout = format ? format(value) : String(Math.round(value * 100) / 100);
  return (
    <div className={`mm-slider ${disabled ? 'is-disabled' : ''} ${className ?? ''}`.trim()}>
      {(label || !hideValue) && (
        <div className="mm-slider__head">
          {label ? (
            <label className="mm-slider__label" htmlFor={id}>
              {label}
            </label>
          ) : (
            <span />
          )}
          {!hideValue ? <span className="mm-slider__value t-num">{readout}</span> : null}
        </div>
      )}
      <input
        id={id}
        className="mm-slider__input"
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label ? undefined : ariaLabel}
        aria-valuetext={readout}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerUp={(e) => onCommit?.(Number(e.currentTarget.value))}
        onKeyUp={(e) => onCommit?.(Number(e.currentTarget.value))}
        onBlur={(e) => onCommit?.(Number(e.currentTarget.value))}
      />
    </div>
  );
}
