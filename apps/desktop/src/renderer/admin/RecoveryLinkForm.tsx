// The choices before a recovery link is made (ADR 0034): when the member's devices were
// last active, the admin's confirmation that they are talking to the member, whether their
// other devices are signed out (yes by default) and how long the link works (24 hours by
// default, 7 days at most). The server stays the authority on who may make one.

import type { Member } from '@partycast/protocol';
import { type FormEvent, type RefObject, useId, useRef, useState } from 'react';

import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import type { Translate } from '../i18n/types';
import { Select } from '../ui/controls';
import { FailureNote } from './Feedback';
import { RecoveryDevices } from './RecoveryDevices';
import {
  type CreatedRecoveryLink,
  createRecoveryLink,
  DAY,
  HOUR,
  LIFETIMES,
  type Lifetime,
} from './recovery-api';
import type { AdminServer } from './server';
import { useMemberDevices } from './useMemberDevices';
import { useRequest } from './useRequest';

/** A lifetime as the admin reads it. */
function lifetimeLabel(t: Translate, lifetime: Lifetime): string {
  switch (lifetime) {
    case HOUR:
      return t('recoveryLinks.hour');
    case DAY:
      return t('recoveryLinks.day');
    case 3 * DAY:
      return t('recoveryLinks.threeDays');
    default:
      return t('recoveryLinks.week');
  }
}

export interface RecoveryLinkFormProps {
  readonly target: { readonly server: AdminServer; readonly member: Member };
  readonly on: {
    created(link: CreatedRecoveryLink): void;
    /** Whether a link is being made, which the dialog stays open for. */
    busy(pending: boolean): void;
    cancel(): void;
  };
}

interface Choices {
  readonly confirmed: boolean;
  readonly signOutDevices: boolean;
  readonly expiresIn: Lifetime;
}

export function RecoveryLinkForm({ target, on }: RecoveryLinkFormProps) {
  const { t } = useI18n();
  const { server, member } = target;
  const devices = useMemberDevices(server.connection.rest, member.id);
  const [choices, setChoices] = useState<Choices>({
    confirmed: false,
    signOutDevices: true,
    expiresIn: DAY,
  });
  const create = useCreate(target, on);
  const change = (update: Partial<Choices>) => setChoices({ ...choices, ...update });
  return (
    <form className="admin-form" onSubmit={(event) => create.submit(event, choices)} noValidate>
      <p className="dialog__tip">{t('recoveryLinks.lede', { name: member.nickname })}</p>
      <RecoveryDevices member={member} devices={devices.devices} retry={devices.retry} />
      <ConfirmCheck
        words={{ name: member.nickname, community: server.connection.server.name }}
        field={{ checked: choices.confirmed, missing: create.missing, ref: create.confirm }}
        change={(confirmed) => change({ confirmed })}
      />
      <SignOutCheck name={member.nickname} checked={choices.signOutDevices} change={change} />
      <LifetimeSelect value={choices.expiresIn} change={(expiresIn) => change({ expiresIn })} />
      <p className="field-hint">{t('recoveryLinks.replaces', { name: member.nickname })}</p>
      <FormEnd create={create} cancel={on.cancel} />
    </form>
  );
}

/** Why the server refused, then Cancel and Create. */
function FormEnd({ create, cancel }: { create: ReturnType<typeof useCreate>; cancel(): void }) {
  const { t } = useI18n();
  const refused =
    create.failure && t('recoveryLinks.failed', { reason: failureMessage(t, create.failure) });
  return (
    <>
      <FailureNote text={refused} />
      <div className="button-row dialog__buttons">
        <button type="button" className="button button--quiet" onClick={cancel}>
          {t('admin.cancel')}
        </button>
        <button type="submit" className="button button--primary" disabled={create.pending}>
          {t(create.pending ? 'recoveryLinks.creating' : 'recoveryLinks.create')}
        </button>
      </div>
    </>
  );
}

/** Making the link, once the admin confirmed the person; until then, says so. */
function useCreate(target: RecoveryLinkFormProps['target'], on: RecoveryLinkFormProps['on']) {
  const request = useRequest();
  const [missing, setMissing] = useState(false);
  const confirm = useRef<HTMLInputElement>(null);
  const submit = (event: FormEvent, choices: Choices) => {
    event.preventDefault();
    setMissing(!choices.confirmed);
    if (!choices.confirmed) {
      confirm.current?.focus();
      return;
    }
    const { server, member } = target;
    const { signOutDevices, expiresIn } = choices;
    const where = { server: server.connection.server, member: member.id };
    on.busy(true);
    request.run(
      () => createRecoveryLink(server.connection.rest, where, { expiresIn, signOutDevices }),
      on.created,
      () => on.busy(false),
    );
  };
  return { submit, missing, confirm, pending: request.pending, failure: request.failure };
}

interface ConfirmCheckProps {
  readonly words: { readonly name: string; readonly community: string };
  readonly field: {
    readonly checked: boolean;
    readonly missing: boolean;
    readonly ref: RefObject<HTMLInputElement | null>;
  };
  change(checked: boolean): void;
}

/** "I confirmed outside PartyCast that I am talking to Ana", naming what is at stake. */
function ConfirmCheck({ words, field, change }: ConfirmCheckProps) {
  const { t } = useI18n();
  const error = useId();
  const showError = field.missing && !field.checked;
  return (
    <div>
      <label className="recovery-check">
        <input
          ref={field.ref}
          type="checkbox"
          checked={field.checked}
          aria-invalid={showError}
          aria-describedby={showError ? error : undefined}
          onChange={(event) => change(event.target.checked)}
        />
        <span>{t('recoveryLinks.confirm', words)}</span>
      </label>
      {showError ? (
        <p id={error} className="field-error" role="alert">
          {t('recoveryLinks.confirmNeeded', { name: words.name })}
        </p>
      ) : null}
    </div>
  );
}

interface SignOutCheckProps {
  readonly name: string;
  readonly checked: boolean;
  change(update: { signOutDevices: boolean }): void;
}

function SignOutCheck({ name, checked, change }: SignOutCheckProps) {
  const { t } = useI18n();
  const hint = useId();
  return (
    <div>
      <label className="recovery-check">
        <input
          type="checkbox"
          checked={checked}
          aria-describedby={hint}
          onChange={(event) => change({ signOutDevices: event.target.checked })}
        />
        <span>{t('recoveryLinks.signOut', { name })}</span>
      </label>
      <p id={hint} className="field-hint">
        {t('recoveryLinks.signOutHint', { name })}
      </p>
    </div>
  );
}

function LifetimeSelect({ value, change }: { value: Lifetime; change(value: Lifetime): void }) {
  const { t } = useI18n();
  const id = useId();
  return (
    <div className="invite-form__field">
      <label className="field-label" htmlFor={id}>
        {t('recoveryLinks.lifetime')}
      </label>
      <Select
        id={id}
        value={String(value)}
        onChange={(event) => {
          const chosen = LIFETIMES.find((lifetime) => String(lifetime) === event.target.value);
          if (chosen) {
            change(chosen);
          }
        }}
      >
        {LIFETIMES.map((lifetime) => (
          <option key={lifetime} value={lifetime}>
            {lifetimeLabel(t, lifetime)}
          </option>
        ))}
      </Select>
    </div>
  );
}
