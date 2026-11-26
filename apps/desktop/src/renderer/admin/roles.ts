// What the member may administer (docs/spec/chat.md §1), so the views offer only the
// controls their role may use. The server checks every request again and stays
// authoritative; a role a newer server adds ranks as member.

import type { Member, Role } from '@partycast/protocol';

import { rank } from '../chat/actions/permissions';

/** Every role, highest first. */
export const ROLES: readonly Role[] = ['owner', 'admin', 'moderator', 'member'];

const ADMIN = rank('admin');

/** Create, rename, reorder and delete channels. */
export function canManageChannels(me: Member | undefined): boolean {
  return me !== undefined && rank(me.role) >= ADMIN;
}

/** The roles `me` may invite as: `member`, and every role below their own, highest first. */
export function invitableRoles(me: Member | undefined): Role[] {
  if (!me) {
    return [];
  }
  return ROLES.filter((role) => role === 'member' || rank(role) < rank(me.role));
}
