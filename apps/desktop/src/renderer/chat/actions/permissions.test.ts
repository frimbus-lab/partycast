import { build } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import { canDelete, canEdit, rank } from './permissions';

const member = (id: number, role: string) => ({ ...build('Member', { id }), role }) as never;

describe('message permissions (chat.md §1)', () => {
  it('ranks roles, reading unknown ones as member', () => {
    const roles = ['newMember', 'member', 'moderator', 'admin', 'owner'];
    expect(roles.map(rank)).toEqual([0, 1, 2, 3, 4]);
    expect(rank('superstar')).toBe(rank('member'));
  });

  it('lets only the author edit', () => {
    expect(canEdit(member(1, 'member'), { authorId: 1 })).toBe(true);
    expect(canEdit(member(1, 'owner'), { authorId: 2 })).toBe(false);
    expect(canEdit(undefined, { authorId: 1 })).toBe(false);
    expect(canEdit(member(1, 'owner'), {})).toBe(false);
  });

  it('lets the author delete, and moderators and above delete anyone’s', () => {
    expect(canDelete(member(1, 'member'), { authorId: 1 })).toBe(true);
    expect(canDelete(member(1, 'member'), { authorId: 2 })).toBe(false);
    expect(canDelete(member(1, 'superstar'), { authorId: 2 })).toBe(false);
    for (const role of ['moderator', 'admin', 'owner']) {
      expect(canDelete(member(1, role), { authorId: 2 })).toBe(true);
      expect(canDelete(member(1, role), {})).toBe(true);
    }
    expect(canDelete(undefined, { authorId: 2 })).toBe(false);
  });
});
