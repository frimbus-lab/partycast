// What linked devices left for this one to see (ADR 0032), under User Settings → Devices:
// servers a linked device joined that this one has not yet, with why and Try again;
// servers a linked device left; and messages for a device no shared server took yet.
// Each the person can act on is dismissible.

import { useState } from 'react';

import type { NoticeRetry, SiblingNotice } from '../../shared/sibling-sync';
import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import type { Translate } from '../i18n/types';

export function Notices({ notices }: { notices: readonly SiblingNotice[] }) {
  const { t } = useI18n();
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const hide = (ref: string) => setHidden((before) => new Set(before).add(ref));
  const shown = notices.filter((notice) => !hidden.has(noticeKey(notice)));
  if (shown.length === 0) {
    return null;
  }
  return (
    <section className="user-settings__group" aria-labelledby="my-devices-notices">
      <h2 id="my-devices-notices" className="user-settings__subheading">
        {t('myDevices.noticesHeading')}
      </h2>
      <ul className="admin-list my-notices">
        {shown.map((notice) => (
          <li key={noticeKey(notice)} className="admin-list__item">
            <Notice notice={notice} hide={hide} />
          </li>
        ))}
      </ul>
    </section>
  );
}

const noticeKey = (notice: SiblingNotice) =>
  notice.kind === 'undelivered' ? `undelivered-${notice.device ?? ''}` : notice.ref;

function Notice({ notice, hide }: { notice: SiblingNotice; hide(ref: string): void }) {
  const { t } = useI18n();
  const device = notice.device ?? t('myDevices.anotherDevice');
  if (notice.kind === 'undelivered') {
    return <p>{t('myDevices.undelivered', { count: notice.messages, device })}</p>;
  }
  const server = notice.server.name;
  if (notice.kind === 'left') {
    return (
      <div className="admin-list__row">
        <p className="admin-list__name">{t('myDevices.left', { device, server })}</p>
        <Dismiss noticeRef={notice.ref} hide={hide} />
      </div>
    );
  }
  return <Invitation notice={{ notice, device }} hide={hide} />;
}

type InvitationNotice = Extract<SiblingNotice, { kind: 'invitation' }>;

interface InvitationProps {
  readonly notice: { readonly notice: InvitationNotice; readonly device: string };
  hide(ref: string): void;
}

/** A server a linked device joined: why this one has not, and Try again where it may help. */
function Invitation({ notice: { notice, device }, hide }: InvitationProps) {
  const { t } = useI18n();
  const { bridge } = useServices();
  const [retried, setRetried] = useState<NoticeRetry | 'failed'>();
  const server = notice.server.name;
  const status = retried ?? notice.status;
  const retry = () =>
    bridge.devices.retryNotice(notice.ref).then(setRetried, (error: unknown) => {
      console.error('Could not retry the invitation', error);
      setRetried('failed');
    });
  return (
    <div className="my-notice">
      <p>{t('myDevices.invitation', { device, server })}</p>
      <p className="field-hint" role="status">
        {retryText(t, status, { server, device })}
      </p>
      <div className="user-settings__actions">
        {status !== 'expired' && status !== 'joined' ? (
          <button type="button" className="button button--small" onClick={() => void retry()}>
            {t('linkGuest.retry')}
          </button>
        ) : null}
        <Dismiss noticeRef={notice.ref} hide={hide} />
      </div>
    </div>
  );
}

function retryText(
  t: Translate,
  status: NoticeRetry | 'failed',
  names: { readonly server: string; readonly device: string },
): string {
  if (status === 'joined') {
    return t('myDevices.joined', { server: names.server });
  }
  if (status === 'invalid') {
    return t('myDevices.invalid');
  }
  return t(`myDevices.invitationStatus.${status}`, names);
}

/** Forgets the notice in the main process, and hides it here at once. */
function Dismiss({ noticeRef, hide }: { noticeRef: string; hide(ref: string): void }) {
  const { t } = useI18n();
  const { bridge } = useServices();
  const dismiss = () => {
    hide(noticeRef);
    bridge.devices.dismissNotice(noticeRef).catch((error: unknown) => {
      console.error('Could not dismiss the notice', error);
    });
  };
  return (
    <button type="button" className="button button--small button--quiet" onClick={dismiss}>
      {t('myDevices.dismiss')}
    </button>
  );
}
