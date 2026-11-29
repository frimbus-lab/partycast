// Creating invitations, and the usable ones with a way to revoke each (chat.md §2).
// Invitations have no realtime events, so the list reloads after every change here,
// whether the server made it or not: a revoke of an invitation already gone is a
// `not_found` that the reloaded list resolves.

import type { Invitation } from '@partycast/protocol';
import { Ticket } from 'lucide-react';
import { type RefObject, useEffect, useRef, useState } from 'react';

import { useI18n } from '../i18n/context';
import { EmptyState } from '../ui/placeholders';
import { Loading } from './Feedback';
import { InvitationRow } from './InvitationRow';
import { type Created, CreatedResult } from './InviteDialog';
import { InviteForm } from './InviteForm';
import type { TabProps } from './server';
import { useInvitations } from './useAdminData';

export interface InvitationsTabProps extends TabProps {
  /** Called with whether an invitation is being created, which the settings stay open for. */
  busy(pending: boolean): void;
}

export function InvitationsTab({ server, busy }: InvitationsTabProps) {
  const { t } = useI18n();
  const { connection, state } = server;
  const { list, reload } = useInvitations(connection.rest);
  const heading = useRef<HTMLHeadingElement>(null);
  const [created, setCreated] = useState<Created & { readonly key: number }>();
  const create = (link?: string) => {
    busy(false);
    setCreated({ key: (created?.key ?? 0) + 1, link });
    reload();
  };
  return (
    <>
      <h3 className="admin-heading">{t('admin.invitations.create')}</h3>
      <InviteForm connection={connection} me={state.me} on={{ created: create, busy }} />
      {created ? (
        <CreatedResult key={created.key} origin={connection.server.origin} created={created} />
      ) : null}
      <h3 ref={heading} className="admin-heading" tabIndex={-1}>
        {t('admin.invitations.active')}
      </h3>
      <Loading loaded={list} retry={reload}>
        {(invitations) => (
          <InvitationList server={server} invitations={invitations} on={{ reload, heading }} />
        )}
      </Loading>
    </>
  );
}

interface ListProps extends TabProps {
  readonly invitations: readonly Invitation[];
  readonly on: { reload(): void; readonly heading: RefObject<HTMLElement | null> };
}

function InvitationList({ server, invitations, on }: ListProps) {
  const { t } = useI18n();
  const list = useRef<HTMLUListElement>(null);
  const settled = useFocusAfterRevoke(invitations, list, on.heading);
  if (invitations.length === 0) {
    return (
      <EmptyState icon={Ticket} title={t('admin.invitations.none')}>
        <p>{t('admin.invitations.noneHint')}</p>
      </EmptyState>
    );
  }
  return (
    <ul ref={list} className="admin-list">
      {invitations.map((invitation, index) => (
        <InvitationRow
          key={invitation.id}
          server={server}
          invitation={invitation}
          settled={() => {
            settled(index);
            on.reload();
          }}
        />
      ))}
    </ul>
  );
}

/**
 * Once the list reloads after a revoke, focus that was on the revoked row (now gone)
 * moves to the row that took its place, the one before it, or the list's heading.
 */
function useFocusAfterRevoke(
  invitations: readonly Invitation[],
  list: RefObject<HTMLUListElement | null>,
  heading: RefObject<HTMLElement | null>,
) {
  const revoked = useRef<number>(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the list reloads
  useEffect(() => {
    const index = revoked.current;
    revoked.current = undefined;
    const active = document.activeElement;
    if (index === undefined || (active !== null && active !== document.body)) {
      return;
    }
    const buttons = [...(list.current?.querySelectorAll<HTMLElement>('.admin-list__revoke') ?? [])];
    (buttons[Math.min(index, buttons.length - 1)] ?? heading.current)?.focus();
  }, [invitations]);
  return (index: number) => {
    revoked.current = index;
  };
}
