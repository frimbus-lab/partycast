import { describe, expect, it } from 'vitest';

import { releaseNotesUrl, UPDATE_GUIDE_URL } from './releases';

describe('release links', () => {
  it('link a stable version to its release notes on GitHub', () => {
    expect(releaseNotesUrl('1.4.0')).toBe(
      'https://github.com/frimbus-lab/partycast/releases/tag/v1.4.0',
    );
    expect(UPDATE_GUIDE_URL).toMatch(/^https:\/\/github\.com\/frimbus-lab\/partycast\//);
  });

  it('refuse anything a server could use to point elsewhere', () => {
    for (const version of ['1.4', '1.5.0-rc.1', '1.4.0/../../evil', ' 1.4.0', 'v1.4.0', '']) {
      expect(releaseNotesUrl(version), version).toBeUndefined();
    }
  });
});
