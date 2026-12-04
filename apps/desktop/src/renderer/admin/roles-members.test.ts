// The rank rules for a member's devices and recovery phrase, as a table (chat.md §1, §11,
// §14): devices follow kicking, phrases follow recovery links; nobody acts on themselves.

import { fc, test } from '@fast-check/vitest';
import type { Member, Role } from '@partycast/protocol';
import { build } from '@partycast/testing';
import { describe, expect } from 'vitest';

import { canManageDevices, canRemovePhrase } from './roles';

const ROLES: readonly Role[] = ['owner', 'admin', 'moderator', 'member', 'newMember'];
const BELOW_ADMIN: readonly Role[] = ['moderator', 'member', 'newMember'];

/** Whom each role may list and revoke the devices of: as kicking. */
const DEVICES: Readonly<Record<Role, readonly Role[]>> = {
  owner: ROLES,
  admin: BELOW_ADMIN,
  moderator: ['member', 'newMember'],
  member: [],
  newMember: [],
};

/** Whose recovery phrase each role may remove: as recovery links. */
const PHRASES: Readonly<Record<Role, readonly Role[]>> = {
  owner: ROLES,
  admin: BELOW_ADMIN,
  moderator: [],
  member: [],
  newMember: [],
};

const role = fc.constantFrom(...ROLES);

describe('who may act on a member’s devices and phrase', () => {
  test.prop([role, role, fc.boolean()])(
    'follows the table, and never lets anyone act on themselves',
    (actor, target, themselves) => {
      const me: Member = { ...build('Member'), id: 1, role: actor };
      const member = { id: themselves ? 1 : 2, role: target };
      expect(canManageDevices(me, member)).toBe(!themselves && DEVICES[actor].includes(target));
      expect(canRemovePhrase(me, member)).toBe(!themselves && PHRASES[actor].includes(target));
    },
  );

  test.prop([role])('lets nobody act while signed out', (target) => {
    expect(canManageDevices(undefined, { id: 2, role: target })).toBe(false);
    expect(canRemovePhrase(undefined, { id: 2, role: target })).toBe(false);
  });
});
