// How a person gets into a server reached by its address (joining.md §4): the server
// password where it takes one, optional where it also takes requests, and what a request
// means where it takes them. An invitation link needs neither, so it shows nothing.

import type { RefObject } from 'react';

import { PasswordField } from '../app/PasswordField';
import { useI18n } from '../i18n/context';
import type { JoinWay } from './join-failure';

export interface WayInProps {
  readonly way: JoinWay;
  readonly field: {
    readonly value: string;
    readonly error: string | undefined;
    readonly disabled: boolean;
    readonly input: RefObject<HTMLInputElement | null>;
  };
  change(password: string): void;
}

export function WayIn({ way, field, change }: WayInProps) {
  const { t } = useI18n();
  if (way.kind !== 'address') {
    return null;
  }
  const hint = way.request ? 'joinAddress.passwordOrRequestHint' : 'joinAddress.passwordHint';
  return (
    <>
      {way.password ? (
        <PasswordField
          text={{ label: t('joinAddress.password'), hint: t(hint), error: field.error }}
          input={{
            id: 'join-password',
            ref: field.input,
            value: field.value,
            disabled: field.disabled,
            autoComplete: 'current-password',
            onChange: (event) => change(event.target.value),
          }}
        />
      ) : null}
      {way.request ? <p className="field-hint">{t('joinAddress.request')}</p> : null}
    </>
  );
}
