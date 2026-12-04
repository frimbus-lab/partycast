// How Server settings → Access says who can get in (joining.md §4).

import type { Translate } from '../i18n/types';
import type { PasswordRole } from './access-api';

/** The words for the role people who join with the password get. */
export function roleWords(t: Translate, role: PasswordRole): string {
  return t(role === 'member' ? 'access.roleMember' : 'access.roleNewMember');
}

/** The ways in besides the password: invitations, and requests where the server takes them. */
export function waysWithout(t: Translate, requests: boolean): string {
  return t(requests ? 'access.waysInviteOrRequest' : 'access.waysInvite');
}
