import { fc, test } from '@fast-check/vitest';
import { describe, expect } from 'vitest';

import { isOrigin } from './origin';
import {
  defaultPort,
  dnsHost,
  formatOrigin,
  ipv4Host,
  origin,
  originParts,
} from './test-support/arbitraries';

/** Each rule of identity spec §2, broken on its own. */
const brokenOrigins: Record<string, fc.Arbitrary<string>> = {
  'a path, query, fragment or trailing slash': fc
    .tuple(origin, fc.constantFrom('/', '/path', '?q=1', '#top', '\n', ' '))
    .map(([text, suffix]) => `${text}${suffix}`),
  'the default port written out': originParts.map((parts) =>
    formatOrigin({ ...parts, port: defaultPort(parts.scheme) }),
  ),
  'a port with a leading zero or sign': fc
    .tuple(originParts, fc.integer({ min: 1, max: 65535 }), fc.constantFrom('0', '+', '-'))
    .map(
      ([parts, port, prefix]) => `${formatOrigin({ ...parts, port: undefined })}:${prefix}${port}`,
    ),
  'a port out of range': fc
    .tuple(originParts, fc.oneof(fc.constant(0), fc.integer({ min: 65536, max: 999_999 })))
    .map(([parts, port]) => formatOrigin({ ...parts, port })),
  'an empty port': originParts.map((parts) => `${formatOrigin({ ...parts, port: undefined })}:`),
  'user information': originParts.map(({ scheme, host }) => `${scheme}://user@${host}`),
  'a trailing dot': originParts.map((parts) => formatOrigin({ ...parts, host: `${parts.host}.` })),
  'http to a host that is not loopback': fc
    .oneof(
      dnsHost.filter((host) => host !== 'localhost'),
      ipv4Host,
    )
    .filter((host) => !host.startsWith('127.'))
    .map((host) => `http://${host}`),
  'another scheme': fc
    .tuple(
      fc.constantFrom('wss', 'ws', 'ftp', 'HTTPS', 'Http', '', 'xhttps', 'web+http'),
      originParts,
    )
    .map(([scheme, { host }]) => `${scheme}://${host}`),
  'an uppercase letter in the host': fc
    .tuple(
      originParts.filter(({ host }) => /[a-z]/.test(host)),
      fc.nat(),
    )
    .map(([parts, at]) => formatOrigin({ ...parts, host: upcaseOneLetter(parts.host, at) })),
  'a last label that starts with 0x': fc
    .tuple(dnsHost, fc.stringMatching(/^[0-9a-z]{0,8}$/))
    .map(([host, rest]) => `https://${host}.0x${rest}`),
  'an IPv4 octet with a leading zero': fc
    .tuple(ipv4Host, fc.nat(3))
    .map(([host, at]) =>
      host
        .split('.')
        .map((o, i) => (i === at ? `0${o}` : o))
        .join('.'),
    )
    .map((host) => `https://${host}`),
  'another IPv6 literal': fc
    .constantFrom('[::]', '[::2]', '[0:0:0:0:0:0:0:1]', '[::ffff:127.0.0.1]', '[::1%25lo]')
    .map((host) => `https://${host}`),
  'a label that is too long or badly hyphenated': fc
    .constantFrom(
      `${'a'.repeat(64)}.example`,
      '-a.example',
      'a-.example',
      'a..example',
      'a_b.example',
    )
    .map((host) => `https://${host}`),
};

function upcaseOneLetter(host: string, at: number): string {
  const letters = [...host.matchAll(/[a-z]/g)].map((match) => match.index);
  const index = letters[at % letters.length] ?? 0;
  return `${host.slice(0, index)}${host.charAt(index).toUpperCase()}${host.slice(index + 1)}`;
}

describe('isOrigin (identity spec §2)', () => {
  test.prop([origin])('accepts every origin the spec allows', (text) => {
    expect(isOrigin(text)).toBe(true);
  });

  // A check of the generator above, not of `isOrigin`: what it calls an origin is one.
  test.prop([originParts])('is tested with text already in WHATWG serialized form', (parts) => {
    // Hosts with an `xn--` label need valid Punycode, which the spec does not check.
    fc.pre(!/(^|\.)xn--/.test(parts.host));
    const text = formatOrigin(parts);
    expect(new URL(text).origin).toBe(text);
  });

  for (const [rule, arbitrary] of Object.entries(brokenOrigins)) {
    test.prop([arbitrary])(`rejects ${rule}`, (text) => {
      expect(isOrigin(text)).toBe(false);
    });
  }

  test.prop([fc.string({ unit: 'binary' })])('never throws on arbitrary text', (text) => {
    expect(typeof isOrigin(text)).toBe('boolean');
  });

  test('accepts DNS names of up to 253 characters', () => {
    const name = (length: number) =>
      `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(length - 192)}`;
    expect(name(253)).toHaveLength(253);
    expect(isOrigin(`https://${name(253)}`)).toBe(true);
    expect(isOrigin(`https://${name(254)}`)).toBe(false);
  });
});
