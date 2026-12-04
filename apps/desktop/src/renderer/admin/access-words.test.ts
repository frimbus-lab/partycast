import { describe, expect, it } from 'vitest';

import { createTranslator } from '../i18n/translate';
import { roleWords, waysWithout } from './access-words';

describe('the words of Server settings → Access', () => {
  const { t } = createTranslator('en');

  it('says which role the password grants', () => {
    expect(roleWords(t, 'member')).toBe('members, at once');
    expect(roleWords(t, 'newMember')).toContain('new members');
  });

  it('names requests only where the server takes them', () => {
    expect(waysWithout(t, false)).toBe('with an invitation link');
    expect(waysWithout(t, true)).not.toBe(waysWithout(t, false));
  });
});
