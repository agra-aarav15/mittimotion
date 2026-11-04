import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Tooltip } from './Tooltip';
import './primitives.css';

export type IconButtonSize = 'xs' | 'sm' | 'md' | 'lg';

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  /** accessible name - required, no icon-only button ships without one */
  label: string;
  icon: ReactNode;
  tooltip?: string;
  tooltipSide?: 'top' | 'right' | 'bottom' | 'left';
  size?: IconButtonSize;
  active?: boolean;
  variant?: 'ghost' | 'outline';
}

export function IconButton({
  label,
  icon,
  tooltip,
  tooltipSide = 'top',
  size = 'md',
  active = false,
  variant = 'ghost',
  className,
  type = 'button',
  ...rest
}: IconButtonProps) {
  const cls = [
    'mm-iconbtn',
    `mm-iconbtn--${size}`,
    `mm-iconbtn--${variant}`,
    active ? 'is-active' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  const button = (
    <button type={type} aria-label={label} className={cls} aria-pressed={active || undefined} {...rest}>
      {icon}
    </button>
  );

  if (!tooltip) return button;
  return (
    <Tooltip label={tooltip} side={tooltipSide}>
      {button}
    </Tooltip>
  );
}
