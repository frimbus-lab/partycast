// Every member with their role, highest first: a choice of role for each member the
// signed-in admin ranks above (chat.md §1), and Kick and Ban in the row's menu for each
// member a moderator or above ranks above (§9). Where the server takes recovery links,
// admins also find "Create a recovery link" there, and the usable links below (§12). The list is the store's, so changes from
// anyone show at once through `memberUpdated` and `memberRemoved`.

import type { Member, Role } from '@partycast/protocol';
import { type ChangeEvent, useEffect, useId, useRef, useState } from 'react';

import { rank } from '../chat/actions/permissions';
import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import { Avatar } from '../shell/Avatar';
import { MemberActions } from '../shell/MemberActions';
import { roleLabel } from '../shell/MemberList';
import type { ServerConnection } from '../store/server-connection';
import { presenceOf } from '../store/server-state';
import { Select } from '../ui/controls';
import { changeRole } from './api';
import { FailureNote } from './Feedback';
import { selectedSection } from './MemberRemoval';
import { NewMembers } from './NewMembers';
import { RecoveryAdmin } from './RecoveryLinks';
import { adminRoleLabel, assignableRoles, canMakeRecoveryLink, canManageServer } from './roles';
import type { TabProps } from './server';
import { useRequest } from './useRequest';

export function MembersTab({ server }: TabProps) {
  const { t } = useI18n();
  const all = [...server.state.members.values()];
  const waiting = all.filter((member) => member.role === 'newMember');
  const members = useSteadyOrder(all.filter((member) => member.role !== 'newMember'));
  const hint = canManageServer(server.state.me) ? 'fixedHint' : 'removeHint';
  const [recovering, setRecovering] = useState<Member>();
  const recovery = canManageServer(server.state.me) && server.state.recoveryLinks;
  const recoverFor = (member: Member) =>
    recovery && canMakeRecoveryLink(server.state.me, member)
      ? () => setRecovering(member)
      : undefined;
  return (
    <>
      <NewMembers server={server} members={waiting} />
      <p className="field-hint">{t(`admin.members.${hint}`)}</p>
      <ul className="admin-list">
        {members.map((member) => (
          <MemberRow key={member.id} server={server} member={member} recover={recoverFor(member)} />
        ))}
      </ul>
      {recovery ? (
        <RecoveryAdmin
          server={server}
          recovering={recovering}
          close={() => setRecovering(undefined)}
        />
      ) : null}
    </>
  );
}

/**
 * Members highest role first, then by nickname, in the order they had when the tab
 * opened: a role change does not move a row, so focus stays where the admin is working.
 * Members who join meanwhile come last.
 */
function useSteadyOrder(members: readonly Member[]): Member[] {
  const { locale } = useI18n();
  const order = useRef<readonly number[]>([]);
  const byId = new Map(members.map((member) => [member.id, member]));
  const kept = order.current.filter((id) => byId.has(id));
  const added = members
    .filter((member) => !kept.includes(member.id))
    .sort((a, b) => rank(b.role) - rank(a.role) || a.nickname.localeCompare(b.nickname, locale))
    .map((member) => member.id);
  order.current = [...kept, ...added];
  return order.current.flatMap((id) => byId.get(id) ?? []);
}

interface MemberRowProps extends TabProps {
  readonly member: Member;
  /** Opens the recovery link dialog for the member, where the admin may make one. */
  readonly recover: (() => void) | undefined;
}

function MemberRow({ server, member, recover }: MemberRowProps) {
  const { t } = useI18n();
  const { state } = server;
  const me = state.me?.id === member.id;
  const roles = assignableRoles(state.me, member);
  const role = useRoleChange(server.connection, member);
  return (
    <li className="admin-list__item">
      <div className="admin-list__row">
        <Avatar
          name={member.nickname}
          presence={presenceOf(state, member.id)}
          picture={member.avatar}
        />
        <span className="admin-list__name">
          {me ? t('shell.you', { name: member.nickname }) : member.nickname}
        </span>
        {roles.length > 0 ? (
          <RoleControl member={member} roles={roles} role={role} />
        ) : (
          <span className="admin-list__meta">{adminRoleLabel(t, member.role)}</span>
        )}
        <MemberActions
          server={server}
          member={member}
          options={{ focusAfter: selectedSection, ...(recover ? { recover } : {}) }}
        />
      </div>
      <FailureNote text={role.refused} />
    </li>
  );
}

/**
 * Changing `member`'s role, which happens only on Apply: arrowing through a closed select
 * fires a change for every role passed, so choosing alone must not send anything. The
 * chosen role shows until the store has the change; a refusal shows the role as the
 * server has it again, with the reason.
 */
function useRoleChange(connection: ServerConnection, member: Member) {
  const { t } = useI18n();
  const request = useRequest();
  const [chosen, setChosen] = useState<Role>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new role from the server replaces the choice
  useEffect(() => setChosen(undefined), [member.role]);
  const choose = (role: Role) => {
    request.reset();
    setChosen(role === member.role ? undefined : role);
  };
  const apply = (role: Role) =>
    request.run(
      () => changeRole(connection.rest, member.id, role),
      () => undefined,
      () => setChosen(undefined),
    );
  const refused =
    request.failure &&
    t('admin.members.failed', {
      name: member.nickname,
      reason: failureMessage(t, request.failure),
    });
  return { chosen, shown: chosen ?? member.role, choose, apply, pending: request.pending, refused };
}

interface RoleControlProps {
  readonly member: Member;
  readonly roles: readonly Role[];
  readonly role: ReturnType<typeof useRoleChange>;
}

/** The role select, and Apply once another role is chosen. */
function RoleControl({ member, roles, role }: RoleControlProps) {
  const { t } = useI18n();
  const { chosen } = role;
  return (
    <>
      <RoleSelect member={member} choice={{ roles, value: role.shown }} change={role.choose} />
      {chosen ? (
        <button
          type="button"
          className="button button--small button--primary"
          aria-label={t('admin.members.applyLabel', {
            name: member.nickname,
            role: roleLabel(t, chosen),
          })}
          disabled={role.pending}
          onClick={() => role.apply(chosen)}
        >
          {t('admin.members.apply')}
        </button>
      ) : null}
    </>
  );
}

interface RoleSelectProps {
  readonly member: Member;
  readonly choice: { readonly roles: readonly Role[]; readonly value: string };
  change(role: Role): void;
}

/** The roles `member` may be given; a role this client does not know shows as unknown. */
function RoleSelect({ member, choice, change }: RoleSelectProps) {
  const { t } = useI18n();
  const id = useId();
  const { roles, value } = choice;
  const known = roles.find((role) => role === value);
  const choose = ({ target }: ChangeEvent<HTMLSelectElement>) => {
    const role = roles.find((candidate) => candidate === target.value);
    if (role) {
      change(role);
    }
  };
  return (
    <>
      <label className="visually-hidden" htmlFor={id}>
        {t('admin.members.role', { name: member.nickname })}
      </label>
      <Select id={id} className="admin-list__select" value={known ?? ''} onChange={choose}>
        {known ? null : <UnknownRoleOption />}
        {roles.map((role) => (
          <option key={role} value={role}>
            {roleLabel(t, role)}
          </option>
        ))}
      </Select>
    </>
  );
}

/** Stands for a role a newer server gave, which this client cannot offer. */
function UnknownRoleOption() {
  const { t } = useI18n();
  return (
    <option value="" disabled>
      {t('admin.unknownRole')}
    </option>
  );
}
