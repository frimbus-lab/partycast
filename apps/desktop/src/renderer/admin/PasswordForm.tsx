// The server password in Server settings → Access (joining.md §4): when it was last set,
// a new one with the role people who join with it get, and removing it. The length rule
// (8 to 128 characters after NFC) is checked here first, as the server checks it. What
// was typed is cleared the moment it is sent, whatever the answer, and is never logged.

import type { PasswordAccess } from '@partycast/protocol';
import { type FormEvent, useId, useRef, useState } from 'react';

import { PasswordField } from '../app/PasswordField';
import { useRequest } from '../app/useRequest';
import { useI18n } from '../i18n/context';
import type { Failure } from '../i18n/failures';
import { failureMessage } from '../i18n/failures';
import type { Translate } from '../i18n/types';
import { Button } from '../ui/buttons';
import { Dialog, DialogTitle } from '../ui/Dialog';
import { FieldError } from '../ui/fields';
import {
  PASSWORD_ROLES,
  type PasswordRole,
  passwordProblem,
  passwordRole,
  removeServerPassword,
  setServerPassword,
} from './access-api';
import { roleWords, waysWithout } from './access-words';
import { ConfirmButtons } from './ConfirmButtons';
import type { AdminServer } from './server';

export interface PasswordFormProps {
  readonly server: AdminServer;
  /** The password as the server has it, and whether it takes requests to join. */
  readonly current: PasswordAccess & { readonly requests: boolean };
  readonly on: {
    /** A change was made: what it means, in words. */
    changed(notice: string): void;
    /** The admin started another change: the last notice no longer applies. */
    editing(): void;
  };
}

export function PasswordForm({ server, current, on }: PasswordFormProps) {
  const { t } = useI18n();
  const [removing, setRemoving] = useState(false);
  return (
    <section aria-labelledby="access-password" className="admin-form">
      <h3 id="access-password" className="admin-heading">
        {t('access.password')}
      </h3>
      <PasswordStatus current={current} />
      <NewPassword server={server} current={current} on={on} />
      {current.set ? (
        <div className="button-row">
          <Button variant="danger" onClick={() => setRemoving(true)}>
            {t('access.remove')}
          </Button>
        </div>
      ) : null}
      {removing ? (
        <RemoveDialog
          server={server}
          requests={current.requests}
          on={{ close: () => setRemoving(false), changed: on.changed }}
        />
      ) : null}
    </section>
  );
}

/** Whether a password is set, and since when. */
function PasswordStatus({ current }: { current: PasswordAccess }) {
  const { t, formatDate } = useI18n();
  if (!current.set) {
    return <p>{t('access.passwordNone')}</p>;
  }
  return current.changedAt === undefined ? null : (
    <p>{t('access.passwordSince', { date: formatDate(current.changedAt) })}</p>
  );
}

/** A new password and its role, sent on Set or Change. */
function NewPassword({ server, current, on }: PasswordFormProps) {
  const { t } = useI18n();
  const form = usePasswordForm(server, current, on);
  return (
    <form className="admin-form" onSubmit={form.submit} noValidate>
      <PasswordField
        text={{ label: t('access.field'), hint: t('access.fieldHint'), error: form.error }}
        input={{
          id: 'server-password',
          ref: form.input,
          value: form.password,
          disabled: form.pending,
          autoComplete: 'new-password',
          onChange: (event) => form.type(event.target.value),
        }}
      />
      <RoleChoice role={form.role} disabled={form.pending} change={form.choose} />
      {current.set ? <p className="field-hint">{t('access.roleHint')}</p> : null}
      <FieldError text={form.refused} />
      <div className="button-row">
        <Button type="submit" variant="primary" disabled={form.pending}>
          {t(form.pending ? 'access.saving' : current.set ? 'access.change' : 'access.set')}
        </Button>
      </div>
    </form>
  );
}

/** What the form holds and its check; the typed password is cleared once it is sent. */
function usePasswordForm(
  server: AdminServer,
  current: PasswordFormProps['current'],
  on: PasswordFormProps['on'],
) {
  const { t } = useI18n();
  const send = useSendPassword(server, on);
  const input = useRef<HTMLInputElement>(null);
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<PasswordRole>(passwordRole(current.role));
  const [error, setError] = useState<string>();
  const edited =
    <T,>(change: (value: T) => void) =>
    (value: T) => {
      setError(undefined);
      send.reset();
      on.editing();
      change(value);
    };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const problem = passwordProblem(password);
    setError(problem && t(`access.${problem}`));
    if (problem) {
      input.current?.focus();
    } else {
      setPassword('');
      send.run(password, role);
    }
  };
  const [type, choose] = [edited(setPassword), edited(setRole)];
  return { password, role, error, input, submit, type, choose, ...send.state };
}

/** Sends a password and its role; says what it means once the server took it. */
function useSendPassword(server: AdminServer, on: PasswordFormProps['on']) {
  const { t } = useI18n();
  const request = useRequest();
  const run = (password: string, role: PasswordRole) => {
    const community = server.connection.server.name;
    const set = t('access.didSet', { community, role: roleWords(t, role) });
    request.run(
      () => setServerPassword(server.connection.rest, password, role),
      () => on.changed(`${set} ${t('access.unaffected')}`),
    );
  };
  const refused = request.failure && setRefusal(t, request.failure);
  return { run, reset: request.reset, state: { pending: request.pending, refused } };
}

/** Why the server refused a password, in the words of joining.md §4 where it has some. */
function setRefusal(t: Translate, failure: Failure): string {
  if (failure.reason === 'bad_request') {
    return t('access.badPassword');
  }
  if (failure.reason === 'busy') {
    return t('access.busy');
  }
  return t('access.setFailed', { reason: failureMessage(t, failure) });
}

interface RoleChoiceProps {
  readonly role: PasswordRole;
  readonly disabled: boolean;
  change(role: PasswordRole): void;
}

/** New member, who waits for approval, or member, at once: the roles a password may grant. */
function RoleChoice({ role, disabled, change }: RoleChoiceProps) {
  const { t } = useI18n();
  const name = useId();
  return (
    <fieldset className="access__roles">
      <legend className="field-label">{t('access.role')}</legend>
      {PASSWORD_ROLES.map((choice) => (
        <label key={choice} className="access__role">
          <input
            type="radio"
            name={name}
            value={choice}
            checked={role === choice}
            disabled={disabled}
            onChange={() => change(choice)}
          />
          <span>
            {t(`access.${choice}`)}
            <span className="field-hint"> — {t(`access.${choice}Hint`)}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

interface RemoveDialogProps {
  readonly server: AdminServer;
  readonly requests: boolean;
  readonly on: { close(): void; changed(notice: string): void };
}

/** "Remove the server password?", saying who can get in afterwards. */
function RemoveDialog({ server, requests, on }: RemoveDialogProps) {
  const { t } = useI18n();
  const request = useRequest();
  const title = t('access.removeTitle');
  const ways = waysWithout(t, requests);
  const confirm = () =>
    request.run(
      () => removeServerPassword(server.connection.rest),
      () => {
        on.close();
        on.changed(`${t('access.didRemove', { ways })} ${t('access.unaffected')}`);
      },
    );
  const refused =
    request.failure && t('access.removeFailed', { reason: failureMessage(t, request.failure) });
  return (
    <Dialog options={{ label: title, alert: true, close: on.close, className: 'confirm' }}>
      <DialogTitle>{title}</DialogTitle>
      <p>{t('access.removeBody', { ways })}</p>
      <p>{t('access.unaffected')}</p>
      <FieldError text={refused} />
      <ConfirmButtons
        pending={request.pending}
        words={{ act: t('access.remove'), acting: t('access.removing') }}
        on={{ cancel: on.close, confirm }}
      />
    </Dialog>
  );
}
