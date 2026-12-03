import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { createTranslator } from '../i18n/translate';
import { waitText } from './join-failure';

describe('waitText', () => {
  const { t } = createTranslator('en');

  it.each([
    [0.4, '1 second'],
    [2, '2 seconds'],
    [89, '89 seconds'],
    [90, '2 minutes'],
    [900, '15 minutes'],
    [86_400, '24 hours'],
  ])('says %f seconds as %j', (seconds, words) => {
    expect(waitText(t, seconds)).toBe(words);
  });

  test.prop([fc.integer({ min: 0, max: 172_800 })])('never says less than the wait', (seconds) => {
    const [count, unit] = waitText(t, seconds).split(' ');
    const scale = unit?.startsWith('hour') ? 3600 : unit?.startsWith('minute') ? 60 : 1;
    expect(Number(count) * scale).toBeGreaterThanOrEqual(seconds);
  });
});
