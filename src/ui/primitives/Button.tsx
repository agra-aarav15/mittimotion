import type { ButtonHTMLAttributes, ReactNode } from 'react';
import './primitives.css';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'dashed';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  iconLeft?: ReactNode;
  iconRight?: ReactNode;
  block?: boolean;
  /** square icon-leading button, keeps the label optional */
  iconOnly?: boolean;
}

/**
 * The one button. Paper fill for the next action, hairline for everything else.
 * No rounded blobs: 2px corners, mono-adjacent labels, generous padding.
 */
export function Button({
  variant = 'secondary',
  size = 'md',
  iconLeft,
  iconRight,
  block = false,
  iconOnly = false,
  className,
  children,
  type = 'button',
  ...rest
}: ButtonProps) {
  const cls = [
    'mm-btn',
    `mm-btn--${variant}`,
    `mm-btn--${size}`,
    block ? 'mm-btn--block' : '',
    iconOnly ? 'mm-btn--icon-only' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <button type={type} className={cls} {...rest}>
      {iconLeft ? <span className="mm-btn__icon">{iconLeft}</span> : null}
      {children != null && children !== false ? <span className="mm-btn__label">{children}</span> : null}
      {iconRight ? <span className="mm-btn__icon">{iconRight}</span> : null}
    </button>
  );
}
