// The recovery links that can still be used (chat.md §12), in Server settings → Members:
// whom each recovers, who made it, when it expires and whether it signs out the member's
// other devices, with Revoke under the rules for making one. Codes are never listed.

import type { Member, RecoveryLinkInfo } from '@partycast/protocol';
import { KeyRound } from 'lucide-react';
import { useState } from 'react';

import { formerName } from '../chat/names';
import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import type { Translate } from '../i18n/types';
import { Dialog } from '../ui/Dialog';
import { EmptyState } from '../ui/placeholders';
import { FailureNote, Loading } from './Feedback';
import { RecoveryLinkDialog } from './RecoveryLinkDialog';
import { revokeRecoveryLink } from './recovery-api';
import { canMakeRecoveryLink } from './roles';
import type { AdminServer, TabProps } from './server';
import { type Loaded, useRecoveryLinks } from './useAdminData';
import { useDateTime } from './useDateTime';
import { useRequest } from './useRequest';

export interface RecoveryLinksProps extends TabProps {
  readonly links: { readonly list: Loaded<RecoveryLinkInfo[]>; reload(): void };
}

export function RecoveryLinks({ server, links }: RecoveryLinksProps) {
  const { t } = useI18n();
  return (
    <section aria-labelledby="recovery-links-title">
      <h3 id="recovery-links-title" className="admin-heading" tabIndex={-1}>
        {t('recoveryLinks.heading')}
      </h3>
      <p className="field-hint">{t('recoveryLinks.note')}</p>
      <Loading loaded={links.list} retry={links.reload}>
        {(list) =>
          list.length === 0 ? (
            <EmptyState icon={KeyRound} title={t('recoveryLinks.none')} />
          ) : (
            <ul className="admin-list">
              {list.map((link) => (
                <RecoveryLinkRow key={link.id} server={server} link={link} settled={links.reload} />
              ))}
            </ul>
          )
        }
      </Loading>
    </section>
  );
}

interface RowProps extends TabProps {
  readonly link: RecoveryLinkInfo;
  /** A revoke settled, either way: the list reloads. */
  settled(): void;
}

function RecoveryLinkRow({ server, link, settled }: RowProps) {
  const { t } = useI18n();
  const dateTime = useDateTime();
  const [confirming, setConfirming] = useState(false);
  const { state } = server;
  const member = state.members.get(link.memberId);
  const name = member?.nickname ?? t('recoveryLinks.formerMember');
  // A member who left can be revoked for by owners; the server decides in the end.
  const mayRevoke = member ? canMakeRecoveryLink(state.me, member) : state.me?.role === 'owner';
  return (
    <li className="admin-list__item">
      <div className="admin-list__row">
        <span className="admin-list__name">{name}</span>
        <span className="admin-list__meta">{linkFacts(t, server, link, dateTime)}</span>
        {mayRevoke ? <RevokeButton name={name} revoke={() => setConfirming(true)} /> : null}
      </div>
      {confirming ? (
        <RevokeDialog
          revoke={{ server, link, name }}
          on={{ close: () => setConfirming(false), settled }}
        />
      ) : null}
    </li>
  );
}

function RevokeButton({ name, revoke }: { name: string; revoke(): void }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      className="button button--small button--danger admin-list__revoke"
      aria-label={t('recoveryLinks.revokeLabel', { name })}
      onClick={revoke}
    >
      {t('recoveryLinks.revoke')}
    </button>
  );
}

/** Who made it, when it expires, and whether it signs out the member's other devices. */
function linkFacts(
  t: Translate,
  server: AdminServer,
  link: RecoveryLinkInfo,
  dateTime: (seconds: number) => string,
): string {
  const maker =
    link.createdBy === undefined
      ? t('recoveryLinks.madeByHost')
      : t('recoveryLinks.madeBy', { name: formerName(t, server.state, link.createdBy, undefined) });
  return [
    maker,
    t('recoveryLinks.expires', { date: dateTime(link.expiresAt) }),
    t(link.signOutDevices ? 'recoveryLinks.signsOut' : 'recoveryLinks.keeps'),
  ].join(' · ');
}

interface RevokeProps {
  readonly revoke: TabProps & { readonly link: RecoveryLinkInfo; readonly name: string };
  readonly on: { close(): void; settled(): void };
}

/** Asks before revoking; Cancel has focus first. A refusal stays shown, with the reason. */
function RevokeDialog({ revoke: { server, link, name }, on }: RevokeProps) {
  const { t } = useI18n();
  const request = useRequest();
  const title = t('recoveryLinks.revokeTitle', { name });
  const done = () => {
    on.close();
    on.settled();
  };
  const confirm = () =>
    request.run(() => revokeRecoveryLink(server.connection.rest, link.id), done, on.settled);
  const refused =
    request.failure &&
    t('recoveryLinks.revokeFailed', { reason: failureMessage(t, request.failure) });
  return (
    <Dialog options={{ label: title, alert: true, close: on.close, className: 'confirm' }}>
      <h2 className="dialog__title">{title}</h2>
      <p>{t('recoveryLinks.revokeBody')}</p>
      <FailureNote text={refused} />
      <RevokeButtons pending={request.pending} on={{ cancel: on.close, confirm }} />
    </Dialog>
  );
}

interface RevokeButtonsProps {
  readonly pending: boolean;
  readonly on: { cancel(): void; confirm(): void };
}

/** Cancel, which has focus first, and Revoke, disabled while the revoke is sent. */
function RevokeButtons({ pending, on }: RevokeButtonsProps) {
  const { t } = useI18n();
  return (
    <div className="button-row dialog__buttons">
      <button type="button" className="button button--quiet" data-autofocus onClick={on.cancel}>
        {t('admin.cancel')}
      </button>
      <button
        type="button"
        className="button button--danger"
        disabled={pending}
        onClick={on.confirm}
      >
        {t(pending ? 'recoveryLinks.revoking' : 'recoveryLinks.revoke')}
      </button>
    </div>
  );
}

export interface RecoveryAdminProps extends TabProps {
  /** The member whose recovery link dialog is open, if any. */
  readonly recovering: Member | undefined;
  close(): void;
}

/** The usable links, and the dialog that makes one, which reloads them. */
export function RecoveryAdmin({ server, recovering, close }: RecoveryAdminProps) {
  const links = useRecoveryLinks(server.connection.rest);
  return (
    <>
      <RecoveryLinks server={server} links={links} />
      {recovering ? (
        <RecoveryLinkDialog
          target={{ server, member: recovering }}
          on={{ close, created: links.reload }}
        />
      ) : null}
    </>
  );
}
