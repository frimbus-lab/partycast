// What a form says around its controls (styles/base.css draws it).
//
// - Field: a control's label, then the control, then its error and its hint, when it has
//   them, wired up for screen readers.
// - FieldError: why a field or the last change was refused, announced when it appears.
// - ErrorNote: a failure told in a note of its own, announced too.

import { type ReactNode, useId } from 'react';

export interface FieldProps {
  /** The control's id, which the label names. */
  readonly id: string;
  readonly label: ReactNode;
  readonly hint?: ReactNode;
  readonly error?: string | undefined;
  /**
   * The control, and whatever shares its row. A function gets the ids of the error and
   * the hint that are shown, for the control's `aria-describedby`.
   */
  readonly children: ReactNode | ((describedBy: string | undefined) => ReactNode);
}

export function Field({ id, label, hint, error, children }: FieldProps) {
  const ids = { hint: useId(), error: useId() };
  const shown = [error ? ids.error : undefined, hint === undefined ? undefined : ids.hint];
  const describedBy = shown.filter(Boolean).join(' ') || undefined;
  return (
    <>
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      {typeof children === 'function' ? children(describedBy) : children}
      <FieldError id={ids.error} text={error} />
      {hint === undefined ? null : (
        <p id={ids.hint} className="field-hint">
          {hint}
        </p>
      )}
    </>
  );
}

export function FieldError({ id, text }: { id?: string; text: string | undefined }) {
  return text ? (
    <p id={id} className="field-error" role="alert">
      {text}
    </p>
  ) : null;
}

export function ErrorNote({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <p className={className ? `note note--error ${className}` : 'note note--error'} role="alert">
      {children}
    </p>
  );
}
