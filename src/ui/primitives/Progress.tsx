import './primitives.css';

export interface ProgressProps {
  /** 0..1 */
  value: number;
  label?: string;
  /** show "42%" on the right */
  showValue?: boolean;
  /** mono line under the bar, e.g. "frames 120 / 300" */
  detail?: string;
  className?: string;
}

/** Determinate progress only. No indeterminate spinners pretending to work. */
export function Progress({ value, label, showValue = true, detail, className }: ProgressProps) {
  const clamped = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
  const pct = Math.round(clamped * 100);
  return (
    <div className={`mm-progress ${className ?? ''}`.trim()}>
      {label || showValue ? (
        <div className="mm-progress__head">
          {label ? <span className="mm-progress__label">{label}</span> : <span />}
          {showValue ? <span className="mm-progress__value t-num">{pct}%</span> : null}
        </div>
      ) : null}
      <div
        className="mm-progress__track"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-label={label ?? 'Progress'}
      >
        <div className="mm-progress__fill" style={{ width: `${pct}%` }} />
      </div>
      {detail ? <p className="mm-progress__detail t-mono">{detail}</p> : null}
    </div>
  );
}
