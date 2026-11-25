// A labelled text input with its hint and, when there is one, its error, wired up for
// screen readers: the error is announced and described with the hint.

import { type InputHTMLAttributes, type Ref, useEffect, useId, useRef } from 'react';

export interface FieldText {
  readonly label: string;
  readonly hint: string;
  readonly error: string | undefined;
}

export type FieldInput = InputHTMLAttributes<HTMLInputElement> & {
  readonly id: string;
  readonly ref?: Ref<HTMLInputElement>;
};

export function TextField({ text, input }: { text: FieldText; input: FieldInput }) {
  const ids = { hint: useId(), error: useId() };
  return (
    <>
      <label htmlFor={input.id} className="field-label">
        {text.label}
      </label>
      <input
        {...input}
        aria-invalid={text.error !== undefined}
        aria-describedby={text.error ? `${ids.error} ${ids.hint}` : ids.hint}
      />
      {text.error ? (
        <p id={ids.error} className="field-error" role="alert">
          {text.error}
        </p>
      ) : null}
      <p id={ids.hint} className="field-hint">
        {text.hint}
      </p>
    </>
  );
}

/** A ref that focuses its element once mounted: the one field a screen is for. */
export function useAutoFocus() {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return ref;
}
