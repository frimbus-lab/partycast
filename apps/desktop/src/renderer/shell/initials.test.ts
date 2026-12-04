import { describe, expect, it } from 'vitest';

import { initials } from './initials';

describe('initials', () => {
  it('takes the first letter of the first two words', () => {
    expect(initials('os amigos da guilda')).toBe('OA');
    expect(initials('  Ébano ')).toBe('É');
  });

  it('shows a question mark for a name with no letters to take', () => {
    expect(initials('   ')).toBe('?');
  });
});
