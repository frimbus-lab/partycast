// Who may act on another member, as tables written from the specification and not from the
// code's rank arithmetic (chat.md §1, §9, §11, §12, §14): kicking and banning, which a
// member's devices follow; recovery links, which their phrase follows; and changing a role.
// Nobody acts on themselves.

import { fc, test } from '@fast-check/vitest';
import type { Member, Role } from '@partycast/protocol';
import { build } from '@partycast/testing';
import { describe, expect } from 'vitest';

import {
  assignableRoles,
  canMakeRecoveryLink,
  canManageDevices,
  canRemove,
  canRemovePhrase,
} from './roles';

const ROLES: readonly Role[] = ['owner', 'admin', 'moderator', 'member', 'newMember'];
const BELOW_ADMIN: readonly Role[] = ['moderator', 'member', 'newMember'];

/** Whom each role may kick or ban, and list and revoke the devices of. */
const REMOVABLE: Readonly<Record<Role, readonly Role[]>> = {
  owner: ROLES,
  admin: BELOW_ADMIN,
  moderator: ['member', 'newMember'],
  member: [],
  newMember: [],
};

/** Whom each role may make a recovery link for, and whose phrase it may remove. */
const RECOVERABLE: Readonly<Record<Role, readonly Role[]>> = {
  owner: ROLES,
  admin: BELOW_ADMIN,
  moderator: [],
  member: [],
  newMember: [],
};

/**
 * Whose role each role may change, which is also the roles it may give: those below its own.
 */
const CHANGEABLE: Readonly<Record<Role, readonly Role[]>> = {
  owner: ['admin', 'moderator', 'member', 'newMember'],
  admin: BELOW_ADMIN,
  moderator: [],
  member: [],
  newMember: [],
};

const role = fc.constantFrom(...ROLES);

describe('who may act on another member', () => {
  test.prop([role, role, fc.boolean()])(
    'follows the tables, and never lets anyone act on themselves',
    (actor, target, themselves) => {
      const me: Member = { ...build('Member'), id: 1, role: actor };
      const member: Member = { ...build('Member'), id: themselves ? 1 : 2, role: target };
      const removes = !themselves && REMOVABLE[actor].includes(target);
      expect(canRemove(me, member)).toBe(removes);
      expect(canManageDevices(me, member)).toBe(removes);
      const recovers = !themselves && RECOVERABLE[actor].includes(target);
      expect(canMakeRecoveryLink(me, member)).toBe(recovers);
      expect(canRemovePhrase(me, member)).toBe(recovers);
      const changes = !themselves && CHANGEABLE[actor].includes(target);
      expect(assignableRoles(me, member)).toEqual(changes ? CHANGEABLE[actor] : []);
    },
  );

  test.prop([role])('lets nobody act while signed out', (target) => {
    const member: Member = { ...build('Member'), id: 2, role: target };
    expect(canRemove(undefined, member)).toBe(false);
    expect(canManageDevices(undefined, member)).toBe(false);
    expect(canMakeRecoveryLink(undefined, member)).toBe(false);
    expect(canRemovePhrase(undefined, member)).toBe(false);
    expect(assignableRoles(undefined, member)).toEqual([]);
  });
});
