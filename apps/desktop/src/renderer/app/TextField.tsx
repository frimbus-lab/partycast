// A labelled text input with its hint and, when there is one, its error, wired up for
// screen readers: the error is announced and described with the hint.

import { type InputHTMLAttributes, type Ref, useEffect, useRef } from 'react';

import { Field } from '../ui/fields';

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
  return (
    <Field id={input.id} label={text.label} hint={text.hint} error={text.error}>
      {(describedBy) => (
        <input {...input} aria-invalid={text.error !== undefined} aria-describedby={describedBy} />
      )}
    </Field>
  );
}

/** A ref that focuses its element once mounted: the one field a screen is for. */
export function useAutoFocus() {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return ref;
}
