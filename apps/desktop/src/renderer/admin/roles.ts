// What the member may administer (docs/spec/chat.md §1), so the views offer only the
// controls their role may use. The server checks every request again and stays
// authoritative; a role a newer server adds ranks as member.

import type { Member, Role } from '@partycast/protocol';

import { rank } from '../chat/actions/permissions';
import type { Translate } from '../i18n/types';
import { roleLabel } from '../shell/MemberList';

/** Every role, highest first. */
export const ROLES: readonly Role[] = ['owner', 'admin', 'moderator', 'member'];

const ADMIN = rank('admin');

/** Create, rename, reorder and delete channels. */
export function canManageChannels(me: Member | undefined): boolean {
  return me !== undefined && rank(me.role) >= ADMIN;
}

/** Change the server's own profile, its icon, and see invitations and the audit log. */
export function canManageServer(me: Member | undefined): boolean {
  return canManageChannels(me);
}

const MODERATOR = rank('moderator');

/** Open the server settings: moderators see members and bans, admins everything. */
export function canOpenSettings(me: Member | undefined): boolean {
  return me !== undefined && rank(me.role) >= MODERATOR;
}

/**
 * Kick or ban `member`, or lift a ban on someone who had their role (chat.md §9):
 * moderators and above, on a role below their own; owners on anyone. Never themselves.
 */
export function canRemove(me: Member | undefined, member: Pick<Member, 'id' | 'role'>): boolean {
  if (me === undefined || me.id === member.id || rank(me.role) < MODERATOR) {
    return false;
  }
  return me.role === 'owner' || rank(member.role) < rank(me.role);
}

/** The roles `me` may invite as: `member`, and every role below their own, highest first. */
export function invitableRoles(me: Member | undefined): Role[] {
  if (!me) {
    return [];
  }
  return ROLES.filter((role) => role === 'member' || rank(role) < rank(me.role));
}

/**
 * The roles `me` may choose for `member`, the current one included, or none when `me`
 * may not change it: both roles must rank below `me`'s, so nobody changes their own.
 */
export function assignableRoles(me: Member | undefined, member: Member): Role[] {
  if (!me || me.id === member.id || rank(me.role) < ADMIN || rank(member.role) >= rank(me.role)) {
    return [];
  }
  return ROLES.filter((role) => rank(role) < rank(me.role));
}

/**
 * A role's name where admins decide on it: one a newer server adds reads as an unknown
 * role here, not as the member it ranks with, so nobody mistakes it for `member`.
 */
export function adminRoleLabel(t: Translate, role: string): string {
  return (ROLES as readonly string[]).includes(role) ? roleLabel(t, role) : t('admin.unknownRole');
}
