import { describe, expect, it } from 'vitest';

import { isNarrow, MEMBERS_BREAKPOINT, membersView, toggledHidden } from './members-panel';

describe('where the member list shows', () => {
  it('is a column in a wide window, unless hidden on that server', () => {
    expect(membersView({ hidden: false, narrow: false, overlay: false })).toBe('column');
    expect(membersView({ hidden: true, narrow: false, overlay: false })).toBe('hidden');
    // Opening over the conversation is for narrow windows only.
    expect(membersView({ hidden: true, narrow: false, overlay: true })).toBe('hidden');
  });

  it('is out of the way in a narrow window until opened over the conversation', () => {
    expect(membersView({ hidden: false, narrow: true, overlay: false })).toBe('hidden');
    expect(membersView({ hidden: false, narrow: true, overlay: true })).toBe('overlay');
    expect(membersView({ hidden: true, narrow: true, overlay: true })).toBe('overlay');
  });

  it('counts a window as narrow below the breakpoint', () => {
    expect(isNarrow(MEMBERS_BREAKPOINT - 1)).toBe(true);
    expect(isNarrow(MEMBERS_BREAKPOINT)).toBe(false);
    expect(isNarrow(900)).toBe(true);
    expect(isNarrow(1280)).toBe(false);
  });

  it('remembers each server on its own when hidden or shown again', () => {
    const a = 'https://a.example';
    const b = 'https://b.example';
    expect(toggledHidden([], a)).toEqual([a]);
    expect(toggledHidden([a, b], a)).toEqual([b]);
    expect(toggledHidden([b], a)).toEqual([b, a]);
  });
});
