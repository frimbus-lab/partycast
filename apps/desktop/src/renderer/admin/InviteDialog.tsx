// "Invite people", from the server menu: create a link, then copy it. The link carries the
// invitation code, which works for anyone who has it, so it is shown and copied but
// never logged. The renderer has no clipboard permission: the main process copies the
// link, and only a link to this server with its pinned fingerprint.

import type { Member } from '@partycast/protocol';
import { useEffect, useId, useRef, useState } from 'react';

import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import type { ServerConnection } from '../store/server-connection';
import { Dialog } from '../ui/Dialog';
import { useFocusLater } from '../ui/useFocusLater';
import { InviteForm } from './InviteForm';

/** How long "Copied" shows before the button reads "Copy" again. */
export const COPIED_MS = 2_000;

export interface InviteDialogProps {
  readonly connection: ServerConnection;
  readonly me: Member | undefined;
  close(): void;
}

/** What creating gave: a link to show, or none when the server's could not be verified. */
export interface Created {
  readonly link: string | undefined;
}

export function InviteDialog({ connection, me, close }: InviteDialogProps) {
  const { t } = useI18n();
  const { created, busy, on, another } = useInviteSteps();
  const title = t('admin.invite.title', { name: connection.server.name });
  // A request in flight creates an invitation whatever happens, so its link must be shown.
  const closeUnlessBusy = () => (busy ? undefined : close());
  return (
    <Dialog options={{ label: title, close: closeUnlessBusy, className: 'invite' }}>
      <h2 className="dialog__title">{title}</h2>
      <p className="dialog__tip">{t('admin.invite.lede')}</p>
      {created ? (
        <>
          <CreatedResult origin={connection.server.origin} created={created} />
          <CreatedButtons another={another} done={close} focusDone={created.link === undefined} />
        </>
      ) : (
        <InviteForm connection={connection} me={me} on={{ ...on, cancel: close }} />
      )}
    </Dialog>
  );
}

/**
 * The form, then what it created, and back. Each swap of the dialog's content moves focus
 * into the new content: the form's first choice after "Create another link"; the Copy
 * button, or Done when there is no link to copy, after creating (CreatedLink, CreatedButtons).
 */
function useInviteSteps() {
  const [created, setCreated] = useState<Created>();
  const [busy, setBusy] = useState(false);
  const focusLater = useFocusLater();
  const show = (link?: string) => {
    setBusy(false);
    setCreated({ link });
  };
  const another = () => {
    setCreated(undefined);
    focusLater(() => document.querySelector<HTMLElement>('.invite select'));
  };
  return { created, busy, another, on: { created: show, busy: setBusy } };
}

/** The new link to copy, or why there is none although the invitation exists. */
export function CreatedResult({ origin, created }: { origin: string; created: Created }) {
  const { t } = useI18n();
  if (created.link === undefined) {
    return (
      <p className="note note--error" role="alert">
        {t('admin.invite.unverified')}
      </p>
    );
  }
  return <CreatedLink origin={origin} link={created.link} />;
}

type CopyState = 'idle' | 'copied' | 'failed';

/** A new invitation's link, read-only and selectable, with a Copy button that takes focus. */
function CreatedLink({ origin, link }: { origin: string; link: string }) {
  const { t } = useI18n();
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const [state, copy] = useCopy(origin, link);
  useEffect(() => button.current?.focus(), []);
  return (
    <div className="created-link">
      <label className="field-label" htmlFor={id}>
        {t('admin.invite.link')}
      </label>
      <div className="created-link__row">
        <input
          id={id}
          className="text-input origin created-link__input"
          value={link}
          readOnly
          onFocus={(event) => event.currentTarget.select()}
        />
        <button ref={button} type="button" className="button button--primary" onClick={copy}>
          {t(state === 'copied' ? 'admin.invite.copied' : 'admin.invite.copy')}
        </button>
      </div>
      <p className={state === 'failed' ? 'field-error' : 'field-hint'} aria-live="polite">
        {t(state === 'failed' ? 'admin.invite.copyFailed' : 'admin.invite.linkHint')}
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
    const timer = clock.setTimeout(() => setState('idle'), COPIED_MS);
    return () => clock.clearTimeout(timer);
  }, [clock, state]);
  const copy = () => {
    bridge.servers.copyInvitationLink(origin, link).then(
      (result) => setState(result.ok ? 'copied' : 'failed'),
      () => setState('failed'),
    );
  };
  return [state, copy];
}

interface CreatedButtonsProps {
  another(): void;
  done(): void;
  /** Done takes focus, when there is no link whose Copy button would. */
  readonly focusDone: boolean;
}

/** After creating: another link, or done. */
function CreatedButtons({ another, done, focusDone }: CreatedButtonsProps) {
  const { t } = useI18n();
  const doneButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focusDone) {
      doneButton.current?.focus();
    }
  }, [focusDone]);
  return (
    <div className="button-row dialog__buttons">
      <button type="button" className="button button--quiet" onClick={another}>
        {t('admin.invite.another')}
      </button>
      <button ref={doneButton} type="button" className="button button--primary" onClick={done}>
        {t('admin.invite.done')}
      </button>
    </div>
  );
}
