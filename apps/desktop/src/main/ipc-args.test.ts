import { describe, expect, it } from 'vitest';

import { isOriginText, isText, MAX_ORIGIN_LENGTH } from './ipc-args';

describe('the checks of arguments from the renderer', () => {
  it('take text up to the length given, and nothing that is not text', () => {
    expect([isText('', 0), isText('abc', 3), isText('abcd', 3)]).toEqual([true, true, false]);
    expect([isText(3, 8), isText(null, 8), isText(['a'], 8), isText(undefined, 8)]).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });

  it('take a canonical origin of a bounded length', () => {
    expect(isOriginText('https://party.example')).toBe(true);
    expect(isOriginText('http://127.0.0.1:8080')).toBe(true);
    expect(isOriginText('https://party.example/')).toBe(false);
    expect(isOriginText('party.example')).toBe(false);
    expect(isOriginText({ origin: 'https://party.example' })).toBe(false);
    // No origin is this long (a host has 253 characters at most): refused, as before the
    // bound, which only spares reading it.
    expect(isOriginText(`https://${'a.'.repeat(MAX_ORIGIN_LENGTH)}example`)).toBe(false);
  });
});
