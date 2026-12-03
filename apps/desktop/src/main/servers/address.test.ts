import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { parseAddress, parseFingerprint } from './address';

describe('parseAddress (joining.md §4)', () => {
  it.each([
    ['amigos.example.com', 'https://amigos.example.com'],
    ['  Amigos.Example.com  ', 'https://amigos.example.com'],
    ['amigos.example.com:8443', 'https://amigos.example.com:8443'],
    ['https://amigos.example.com/', 'https://amigos.example.com'],
    ['HTTPS://amigos.example.com', 'https://amigos.example.com'],
    ['http://127.0.0.1:7878', 'http://127.0.0.1:7878'],
    ['http://localhost:7878', 'http://localhost:7878'],
  ])('reads %j as %j', (typed, origin) => {
    expect(parseAddress(typed)).toBe(origin);
  });

  it.each([
    ['', 'nothing'],
    ['http://amigos.example.com', 'plain http beyond a loopback host'],
    ['https://amigos.example.com/i/abc', 'a path'],
    ['https://amigos.example.com/?x', 'a query'],
    ['https://amigos.example.com/#pc1-x', 'a fragment'],
    ['https://ana@amigos.example.com', 'user information'],
    ['ftp://amigos.example.com', 'another scheme'],
    ['amigos example.com', 'a space inside'],
    ['https://', 'no host'],
  ])('refuses %j: %s', (typed) => {
    expect(parseAddress(typed)).toBeUndefined();
  });

  test.prop([fc.string({ maxLength: 400 })])(
    'yields only an https origin, or http on a loopback host',
    (typed) => {
      const origin = parseAddress(typed);
      if (origin !== undefined) {
        const url = new URL(origin);
        expect(url.origin).toBe(origin);
        expect(url.protocol === 'https:' || /^(localhost|127\.|\[::1\])/.test(url.host)).toBe(true);
      }
    },
  );
});

describe('parseFingerprint', () => {
  it('reads none, a fingerprint, or not one', () => {
    const fingerprint = 'pc1-kzdvvj2umnduyauf35o36k6kw462mujv';
    expect(parseFingerprint('  ')).toBeUndefined();
    expect(parseFingerprint(` ${fingerprint} `)).toBe(fingerprint);
    expect(parseFingerprint('pc1-nope')).toBeNull();
  });
});
