import { test } from '@fast-check/vitest';
import type { Member } from '@partycast/protocol';
import { arbitrary, build } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import { rank } from '../chat/actions/permissions';
import {
  assignableRoles,
  canApprove,
  canManageChannels,
  canManageServer,
  canRemove,
  canSkipApproval,
  invitableRoles,
} from './roles';

const as = (role: string) => ({ ...build('Member'), role }) as Member;

describe('admin permissions (chat.md §1)', () => {
  it('lets admins and owners manage channels and the server', () => {
    for (const role of ['owner', 'admin']) {
      expect(canManageChannels(as(role))).toBe(true);
      expect(canManageServer(as(role))).toBe(true);
    }
    for (const role of ['moderator', 'member', 'superstar']) {
      expect(canManageChannels(as(role))).toBe(false);
      expect(canManageServer(as(role))).toBe(false);
    }
    expect(canManageChannels(undefined)).toBe(false);
    expect(canManageServer(undefined)).toBe(false);
  });

  it('invites as member, or as a role below one’s own, highest first', () => {
    expect(invitableRoles(as('owner'))).toEqual(['admin', 'moderator', 'member']);
    expect(invitableRoles(as('admin'))).toEqual(['moderator', 'member']);
    expect(invitableRoles(as('moderator'))).toEqual(['member']);
    expect(invitableRoles(as('member'))).toEqual(['member']);
    expect(invitableRoles(as('newMember'))).toEqual([]);
    expect(invitableRoles(undefined)).toEqual([]);
  });

  it('lets moderators and above skip approval and approve new members (ADR 0024)', () => {
    expect(canSkipApproval(as('moderator'))).toBe(true);
    expect(canSkipApproval(as('member'))).toBe(false);
    expect(canApprove(as('moderator'), as('newMember'))).toBe(true);
    expect(canApprove(as('moderator'), as('member'))).toBe(false);
    expect(canApprove(as('member'), as('newMember'))).toBe(false);
  });

  test.prop([arbitrary('Member'), arbitrary('Member')])(
    'offers a role change only when both roles rank below the actor’s',
    (actor, member) => {
      const roles = assignableRoles(actor, member);
      const allowed = rank(actor.role) >= rank('admin') && rank(member.role) < rank(actor.role);
      expect(roles.length > 0).toBe(allowed && actor.id !== member.id);
      for (const role of roles) {
        expect(rank(role)).toBeLessThan(rank(actor.role));
      }
    },
  );

  it('lists the roles an owner can give an admin, keeping the current one', () => {
    const owner = { ...as('owner'), id: 1 };
    expect(assignableRoles(owner, { ...as('admin'), id: 2 })).toEqual([
      'admin',
      'moderator',
      'member',
      'newMember',
    ]);
    expect(assignableRoles(owner, { ...owner })).toEqual([]);
    expect(assignableRoles(undefined, as('member'))).toEqual([]);
  });

  test.prop([arbitrary('Member'), arbitrary('Member')])(
    'offers kicking and banning to moderators and above, on lower roles, and to owners on anyone else',
    (actor, member) => {
      const above = rank(member.role) < rank(actor.role) || actor.role === 'owner';
      const allowed = rank(actor.role) >= rank('moderator') && above && actor.id !== member.id;
      expect(canRemove(actor, member)).toBe(allowed);
    },
  );

  it('lets an owner remove another owner, never themselves', () => {
    const owner = { ...as('owner'), id: 1 };
    expect(canRemove(owner, { ...as('owner'), id: 2 })).toBe(true);
    expect(canRemove(owner, owner)).toBe(false);
    expect(canRemove({ ...as('admin'), id: 3 }, owner)).toBe(false);
  });
});
