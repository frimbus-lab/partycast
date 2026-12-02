// Who belongs to the server: those online under their role's heading, highest first
// (Owner, Admins, Moderators, Members, then New members, ADR 0024), and everyone offline
// together at the end, dimmed. The heading says the role, so rows carry no role label.

import type { Member, PresenceStatus, Role } from '@partycast/protocol';
import { useEffect, useRef } from 'react';

import type { AdminServer } from '../admin/server';
import { useI18n } from '../i18n/context';
import type { Translate } from '../i18n/types';
import { presenceOf, type ServerState } from '../store/server-state';
import { CloseIcon } from '../ui/icons';
import { Avatar } from './Avatar';
import { MemberActions } from './MemberActions';
import type { MembersPanel } from './useMembersPanel';

export interface MemberListProps {
  readonly state: ServerState;
  /** Where the list shows, when it is the server's panel: it may then close itself. */
  readonly panel?: MembersPanel;
  /** The server, for the moderation each row offers those who may use it. */
  readonly server?: AdminServer;
}

/** The roles that head a group of those online, highest first. */
const GROUPED_ROLES: readonly Role[] = ['owner', 'admin', 'moderator', 'member', 'newMember'];

/** A role a newer server adds is grouped with the members, as it ranks. */
const groupOf = (role: string): Role => GROUPED_ROLES.find((known) => known === role) ?? 'member';

export function MemberList({ state, panel, server }: MemberListProps) {
  const { t, locale } = useI18n();
  const members = [...state.members.values()].sort((a, b) =>
    a.nickname.localeCompare(b.nickname, locale),
  );
  const online = members.filter((member) => state.online.has(member.id));
  const offline = members.filter((member) => !state.online.has(member.id));
  const shared = {
    me: state.me?.id,
    presence: (memberId: number) => presenceOf(state, memberId),
    server,
  };
  const groups = [
    ...GROUPED_ROLES.map((role) => {
      const inRole = online.filter((member) => groupOf(member.role) === role);
      return {
        key: role,
        title: t(`shell.groups.${role}`, { count: inRole.length }),
        members: inRole,
      };
    }),
    { key: 'offline', title: t('shell.offline', { count: offline.length }), members: offline },
  ];
  return (
    <aside ref={panel?.listRef} id="members" className="members" aria-labelledby="members-title">
      <MembersHeading count={members.length} panel={panel} />
      {groups.map(({ key, ...group }) => (
        <MemberGroup key={key} group={{ ...group, ...shared }} />
      ))}
    </aside>
  );
}

/** "Members" and how many, and a button that closes the list where it covers the chat. */
function MembersHeading({ count, panel }: { count: number; panel: MembersPanel | undefined }) {
  const { t } = useI18n();
  const close = useRef<HTMLButtonElement>(null);
  const over = panel?.view === 'overlay';
  useEffect(() => {
    if (over) {
      close.current?.focus();
    }
  }, [over]);
  return (
    <div className="members__header">
      <h2 id="members-title" className="section-title" tabIndex={-1}>
        {t('shell.membersHeading', { count })}
      </h2>
      {over ? (
        <button
          ref={close}
          type="button"
          className="icon-button icon-button--small"
          aria-label={t('shell.hideMembers')}
          onClick={panel.close}
        >
          <CloseIcon />
        </button>
      ) : null}
    </div>
  );
}

interface MemberGroupProps {
  readonly title: string;
  readonly members: readonly Member[];
  readonly me: number | undefined;
  readonly presence: (memberId: number) => PresenceStatus;
  readonly server: AdminServer | undefined;
}

function MemberGroup({ group }: { group: MemberGroupProps }) {
  if (group.members.length === 0) {
    return null;
  }
  // Offline members are dimmed.
  const offline = group.members.every((member) => group.presence(member.id) === 'offline');
  return (
    <section className={offline ? 'members__group members__group--offline' : 'members__group'}>
      <h3 className="members__heading">{group.title}</h3>
      <ul className="members__list">
        {group.members.map((member) => (
          <MemberItem
            key={member.id}
            member={member}
            mark={{ me: member.id === group.me, presence: group.presence(member.id) }}
            server={group.server}
          />
        ))}
      </ul>
    </section>
  );
}

interface MemberMark {
  readonly me: boolean;
  readonly presence: PresenceStatus;
}

interface MemberItemProps {
  readonly member: Member;
  readonly mark: MemberMark;
  readonly server: AdminServer | undefined;
}

function MemberItem({ member, mark, server }: MemberItemProps) {
  const { t, formatDate } = useI18n();
  return (
    <li className="member" title={t('shell.memberSince', { date: formatDate(member.joinedAt) })}>
      <Avatar name={member.nickname} presence={mark.presence} picture={member.avatar} />
      <span className="member__name">
        {mark.me ? t('shell.you', { name: member.nickname }) : member.nickname}
      </span>
      {mark.presence === 'idle' ? (
        <span className="visually-hidden">, {t('presence.idle')}</span>
      ) : null}
      {server ? <MemberActions server={server} member={member} /> : null}
    </li>
  );
}

/** Roles a newer server adds read as plain members. */
export function roleLabel(t: Translate, role: string): string {
  switch (role) {
    case 'owner':
      return t('roles.owner');
    case 'admin':
      return t('roles.admin');
    case 'moderator':
      return t('roles.moderator');
    case 'newMember':
      return t('roles.newMember');
    default:
      return t('roles.member');
  }
}
