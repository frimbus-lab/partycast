// A password input, labelled with its hint and error like TextField, that hides what was
// typed unless the person presses Show. It holds nothing itself: the value is the owner's,
// who clears it once it is sent. Spelling, autofill suggestions and autocorrection are
// off, so the password reaches no dictionary.

import { type ChangeEvent, type Ref, useId, useState } from 'react';

import { useI18n } from '../i18n/context';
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
  const ids = { hint: useId(), error: useId() };
  return (
    <>
      <label htmlFor={input.id} className="field-label">
        {text.label}
      </label>
      <div className="password-field">
        <input
          {...input}
          type={shown ? 'text' : 'password'}
          className="text-input password-field__input"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          aria-invalid={text.error !== undefined}
          aria-describedby={text.error ? `${ids.error} ${ids.hint}` : ids.hint}
        />
        <ShowButton shown={shown} input={input} toggle={() => setShown(!shown)} />
      </div>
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

interface ShowButtonProps {
  readonly shown: boolean;
  readonly input: PasswordInput;
  toggle(): void;
}

/** Show, a toggle button: pressed while the password shows. */
function ShowButton({ shown, input, toggle }: ShowButtonProps) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      className="button button--small button--quiet"
      aria-label={t('password.showLabel')}
      aria-pressed={shown}
      aria-controls={input.id}
      disabled={input.disabled}
      onClick={toggle}
    >
      {t('password.show')}
    </button>
  );
}
