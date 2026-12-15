import type { Member } from '@partycast/protocol';
import { build } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import {
  canApprove,
  canManageChannels,
  canManageServer,
  canSkipApproval,
  invitableRoles,
} from './roles';

const as = (role: string) => ({ ...build('Member'), role }) as Member;

// Who may act on another member, by role, is a table in roles-members.test.ts.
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
});
