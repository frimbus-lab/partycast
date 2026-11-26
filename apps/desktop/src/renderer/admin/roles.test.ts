import type { Member } from '@partycast/protocol';
import { build } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import { canManageChannels, invitableRoles } from './roles';

const as = (role: string) => ({ ...build('Member'), role }) as Member;

describe('admin permissions (chat.md §1)', () => {
  it('lets admins and owners manage channels', () => {
    for (const role of ['owner', 'admin']) {
      expect(canManageChannels(as(role))).toBe(true);
    }
    for (const role of ['moderator', 'member', 'superstar']) {
      expect(canManageChannels(as(role))).toBe(false);
    }
    expect(canManageChannels(undefined)).toBe(false);
  });

  it('invites as member, or as a role below one’s own, highest first', () => {
    expect(invitableRoles(as('owner'))).toEqual(['admin', 'moderator', 'member']);
    expect(invitableRoles(as('admin'))).toEqual(['moderator', 'member']);
    expect(invitableRoles(as('moderator'))).toEqual(['member']);
    expect(invitableRoles(as('member'))).toEqual(['member']);
    expect(invitableRoles(undefined)).toEqual([]);
  });
});
