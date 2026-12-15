// A password input, labelled with its hint and error like TextField, that hides what was
// typed unless the person presses Show. It holds nothing itself: the value is the owner's,
// who clears it once it is sent. Spelling, autofill suggestions and autocorrection are
// off, so the password reaches no dictionary.

import { type ChangeEvent, type Ref, useState } from 'react';

import { useI18n } from '../i18n/context';
import { Button } from '../ui/buttons';
import { Field } from '../ui/fields';
import type { FieldText } from './TextField';

export interface PasswordInput {
  readonly id: string;
  readonly value: string;
  readonly disabled: boolean;
  /** `new-password` where one is chosen, `current-password` where one is given. */
  readonly autoComplete: 'new-password' | 'current-password';
  readonly ref?: Ref<HTMLInputElement>;
  onChange(event: ChangeEvent<HTMLInputElement>): void;
}

export function PasswordField({ text, input }: { text: FieldText; input: PasswordInput }) {
  const [shown, setShown] = useState(false);
  return (
    <Field id={input.id} label={text.label} hint={text.hint} error={text.error}>
      {(describedBy) => (
        <div className="password-field">
          <input
            {...input}
            type={shown ? 'text' : 'password'}
            className="text-input password-field__input"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            aria-invalid={text.error !== undefined}
            aria-describedby={describedBy}
          />
          <ShowButton shown={shown} input={input} toggle={() => setShown(!shown)} />
        </div>
      )}
    </Field>
  );
}

interface ShowButtonProps {
  readonly shown: boolean;
  readonly input: PasswordInput;
  toggle(): void;
}

/** Show, a toggle button: pressed while the password shows. */
function ShowButton({ shown, input, toggle }: ShowButtonProps) {
  const { t } = useI18n();
  return (
    <Button
      variant="quiet"
      small
      aria-label={t('password.showLabel')}
      aria-pressed={shown}
      aria-controls={input.id}
      disabled={input.disabled}
      onClick={toggle}
    >
      {t('password.show')}
    </Button>
  );
}
