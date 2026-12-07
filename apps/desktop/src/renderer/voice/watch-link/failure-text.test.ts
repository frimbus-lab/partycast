import { describe, expect, it } from 'vitest';

import { createTranslator } from '../../i18n/translate';
import { failureText } from './WatchLinkDialog';

describe('why a watch link could not be created', () => {
  const { t } = createTranslator('en');

  it('names the reasons the server gives for watch links', () => {
    expect(failureText(t, 'unreachable')).toBe(
      'Couldn’t start web watching: the stream couldn’t be reached.',
    );
    expect(failureText(t, { refused: { reason: 'feature_disabled' } })).toBe(
      'This server doesn’t offer web watching.',
    );
    expect(failureText(t, { refused: { reason: 'forbidden' } })).toBe(
      'Your role can’t invite people to watch.',
    );
  });

  it('says any other failure as other requests do', () => {
    expect(failureText(t, { refused: { reason: 'rate_limited' } })).toMatch(
      /^Couldn’t create the link: /,
    );
  });
});
