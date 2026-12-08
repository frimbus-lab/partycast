// Kicking and banning one member (chat.md §9), for moderators and above on a member ranked
// below them: the words each question uses, and the request it sends once confirmed.
// Both the member list and the server settings ask through MemberActions' menu.

import type { Member } from '@partycast/protocol';
import { useRequest } from '../app/useRequest';
import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import { banMember, kickMember } from './api';
import type { AdminServer } from './server';

export type Removal = 'kick' | 'ban';

export interface MemberRemovalProps {
  readonly server: AdminServer;
  readonly member: Member;
}

/** The question's title and body, the button, and the button while it sends. */
export const WORDS = {
  kick: [
    'admin.members.kickTitle',
    'admin.members.kickBody',
    'admin.members.kick',
    'admin.members.kicking',
  ],
  ban: [
    'admin.members.banTitle',
    'admin.members.banBody',
    'admin.members.ban',
    'admin.members.banning',
  ],
} as const;

/** Sends the removal; `done` runs once the server has removed the member. */
export function useRemoval(
  { server, member, removal }: MemberRemovalProps & { removal: Removal },
  done: () => void,
) {
  const { t } = useI18n();
  const request = useRequest();
  const { rest } = server.connection;
  const send = () =>
    removal === 'kick' ? kickMember(rest, member.id) : banMember(rest, member.id);
  const confirm = () => request.run<unknown>(send, done);
  const refused =
    request.failure &&
    t('admin.members.removeFailed', {
      name: member.nickname,
      reason: failureMessage(t, request.failure),
    });
  return { confirm, refused, pending: request.pending };
}

/** Where focus goes once a member is removed from the settings: the section's tab. */
export const selectedSection = (): HTMLElement | null =>
  document.querySelector<HTMLElement>('.server-settings [role="tab"][aria-selected="true"]');
