import type {
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';
import './primitives.css';

/* ---------------------------------------------------------------------------
 * Field: label + control + hint/error wrapper. Labels are always programmatic,
 * never placeholders standing in for a label.
 * ------------------------------------------------------------------------- */

export interface FieldProps {
  label?: string;
  htmlFor?: string;
  hint?: string;
  error?: string;
  optional?: boolean;
  className?: string;
  children: ReactNode;
}

export function Field({ label, htmlFor, hint, error, optional, className, children }: FieldProps) {
  return (
    <div className={`mm-field ${className ?? ''}`.trim()}>
      {label ? (
        <div className="mm-field__head">
          <label className="mm-field__label" htmlFor={htmlFor}>
            {label}
          </label>
          {optional ? <span className="mm-field__optional t-meta">optional</span> : null}
        </div>
      ) : null}
      {children}
      {error ? (
        <p className="mm-field__hint mm-field__hint--error" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="mm-field__hint">{hint}</p>
      ) : null}
    </div>
  );
}

export function TextInput({
  className,
  mono = false,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & { mono?: boolean }) {
  return <input className={`mm-input ${mono ? 't-mono' : ''} ${className ?? ''}`.trim()} {...rest} />;
}

export function TextArea({
  className,
  ...rest
}: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={`mm-textarea ${className ?? ''}`.trim()} {...rest} />;
}

export function SelectInput({
  className,
  children,
  ...rest
}: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className="mm-selectbox">
      <select className={`mm-selectbox__native ${className ?? ''}`.trim()} {...rest}>
        {children}
      </select>
      <svg
        className="mm-selectbox__chev"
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
  );
}

/** Two fields on one line, collapsing to one column on mobile. */
export function FieldRow({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={`mm-field-row ${className ?? ''}`.trim()}>{children}</div>;
}
