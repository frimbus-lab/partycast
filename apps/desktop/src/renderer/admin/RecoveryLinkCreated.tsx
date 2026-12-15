// A new recovery link, shown this once with a Copy button that takes focus. The main
// process copies it, only as a recovery link of this server, and clears the clipboard
// later if it still holds it. Nothing here logs it or keeps it once the dialog closes.

import { useEffect, useId, useRef, useState } from 'react';

import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import { Button } from '../ui/buttons';
import { DialogButtons } from '../ui/Dialog';
import { ErrorNote, Field } from '../ui/fields';
import { COPIED_MS } from './InviteDialog';
import type { CreatedRecoveryLink } from './recovery-api';
import { useDateTime } from './useDateTime';

export interface RecoveryLinkCreatedProps {
  readonly target: { readonly origin: string; readonly name: string };
  readonly created: CreatedRecoveryLink;
  done(): void;
}

export function RecoveryLinkCreated({ target, created, done }: RecoveryLinkCreatedProps) {
  const { t } = useI18n();
  const doneButton = useRef<HTMLButtonElement>(null);
  const { name } = target;
  useEffect(() => {
    if (created.link === undefined) {
      doneButton.current?.focus();
    }
  }, [created.link]);
  return (
    <>
      {created.link === undefined ? (
        <ErrorNote>{t('recoveryLinks.unverified')}</ErrorNote>
      ) : (
        <CreatedLink origin={target.origin} link={created.link} />
      )}
      <CreatedNotes name={name} created={created} />
      <DialogButtons>
        <Button ref={doneButton} variant="primary" onClick={done}>
          {t('recoveryLinks.done')}
        </Button>
      </DialogButtons>
    </>
  );
}

/** Shown once, until when it works, and what opening it does to the member's devices. */
function CreatedNotes({ name, created }: { name: string; created: CreatedRecoveryLink }) {
  const { t } = useI18n();
  const dateTime = useDateTime();
  return (
    <>
      <p>{t('recoveryLinks.shownOnce', { name })}</p>
      <p>
        {t('recoveryLinks.worksUntil', { date: dateTime(created.expiresAt) })}{' '}
        {created.signOutDevices
          ? t('recoveryLinks.willSignOut', { name })
          : t('recoveryLinks.keepsDevices', { name })}
      </p>
    </>
  );
}

type CopyState = 'idle' | 'copied' | 'failed';

function CreatedLink({ origin, link }: { origin: string; link: string }) {
  const { t } = useI18n();
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const [state, copy] = useCopy(origin, link);
  useEffect(() => button.current?.focus(), []);
  return (
    <div className="created-link">
      <Field id={id} label={t('recoveryLinks.link')}>
        <div className="created-link__row">
          <input
            id={id}
            className="text-input origin created-link__input"
            value={link}
            readOnly
            onFocus={(event) => event.currentTarget.select()}
          />
          <Button ref={button} variant="primary" onClick={copy}>
            {t(state === 'copied' ? 'admin.invite.copied' : 'admin.invite.copy')}
          </Button>
        </div>
      </Field>
      <p className={state === 'failed' ? 'field-error' : 'field-hint'} aria-live="polite">
        {state === 'failed' ? t('admin.invite.copyFailed') : null}
        {state === 'copied' ? t('recoveryLinks.copyCleared') : null}
      </p>
    </div>
  );
}

/** Has the main process copy `link`, and says for a moment whether that worked. */
function useCopy(origin: string, link: string): [CopyState, () => void] {
  const { bridge, clock } = useServices();
  const [state, setState] = useState<CopyState>('idle');
  useEffect(() => {
    if (state !== 'copied') {
      return;
    }
    const timer = clock.setTimeout(() => setState('idle'), COPIED_MS * 3);
    return () => clock.clearTimeout(timer);
  }, [clock, state]);
  const copy = () => {
    bridge.recovery.copyLink(origin, link).then(
      (result) => setState(result.ok ? 'copied' : 'failed'),
      () => setState('failed'),
    );
  };
  return [state, copy];
}
