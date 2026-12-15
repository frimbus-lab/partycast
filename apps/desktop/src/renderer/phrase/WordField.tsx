// One field for one word of the phrase: no autocomplete, autocorrect, spellcheck or
// capitalisation, so the system keeps no copy and suggests nothing. It has no length limit:
// the whole phrase may be typed or pasted into one field, and is spread over the others.

import { useId } from 'react';
import { Field } from '../ui/fields';

export interface WordFieldProps {
  readonly label: string;
  readonly value: string;
  readonly invalid: boolean;
  readonly onChange: (value: string) => void;
}

export function WordField({ label, value, invalid, onChange }: WordFieldProps) {
  const id = useId();
  return (
    <div className="phrase__field">
      <Field id={id} label={label}>
        <input
          id={id}
          className="text-input phrase__input"
          type="text"
          value={value}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          aria-invalid={invalid || undefined}
          onChange={(event) => onChange(event.target.value)}
        />
      </Field>
    </div>
  );
}
