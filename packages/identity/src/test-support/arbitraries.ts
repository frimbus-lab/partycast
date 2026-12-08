// fast-check arbitraries for identity property tests, written from identity spec §2
// rather than from the implementation, so the tests check the code against the spec.

import { fc } from '@fast-check/vitest';

import type { AuthContext } from '../auth';
import { base64url } from '../encoding';

export const BASE32_ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';

/** Independent RFC 4648 base32 reference: bits are written out as text, five at a time. */
export function referenceBase32(bytes: Uint8Array): string {
  const bits = [...bytes].map((byte) => byte.toString(2).padStart(8, '0')).join('');
  const chunks = bits.match(/.{1,5}/g) ?? [];
  return chunks.map((chunk) => BASE32_ALPHABET[Number.parseInt(chunk.padEnd(5, '0'), 2)]).join('');
}

export const bytes = (length: number) => fc.uint8Array({ minLength: length, maxLength: length });
export const seed = bytes(32);
export const nonce = bytes(32).map(base64url);

/** Any string in fingerprint format; the spec checks format only, not that a key exists. */
export const fingerprintText = fc
  .string({ unit: fc.constantFrom(...BASE32_ALPHABET), minLength: 32, maxLength: 32 })
  .map((body) => `pc1-${body}`);

/** The parts of a spec-valid origin, kept apart so tests can break exactly one rule. */
export interface OriginParts {
  readonly scheme: 'http' | 'https';
  readonly host: string;
  readonly port: number | undefined;
}

export const formatOrigin = ({ scheme, host, port }: OriginParts): string =>
  `${scheme}://${host}${port === undefined ? '' : `:${port}`}`;

export const defaultPort = (scheme: OriginParts['scheme']): number =>
  scheme === 'https' ? 443 : 80;

const label = fc.stringMatching(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/);
const lastLabelAllowed = (last: string) => !/^[0-9]*$/.test(last) && !last.startsWith('0x');

export const dnsHost = fc
  .array(label, { minLength: 1, maxLength: 4 })
  .filter((labels) => lastLabelAllowed(labels.at(-1) ?? ''))
  .map((labels) => labels.join('.'))
  .filter((host) => host.length <= 253);

const octet = fc.nat(255).map(String);
export const ipv4Host = fc.tuple(octet, octet, octet, octet).map((parts) => parts.join('.'));
const loopbackIpv4 = fc.tuple(octet, octet, octet).map((parts) => ['127', ...parts].join('.'));
export const loopbackHost = fc.oneof(fc.constant('localhost'), fc.constant('[::1]'), loopbackIpv4);

const portFor = (scheme: OriginParts['scheme']) =>
  fc.option(
    fc.integer({ min: 1, max: 65535 }).filter((port) => port !== defaultPort(scheme)),
    { nil: undefined },
  );

const httpsParts = fc.record({
  scheme: fc.constant('https' as const),
  host: fc.oneof(dnsHost, ipv4Host, loopbackHost),
  port: portFor('https'),
});
const httpParts = fc.record({
  scheme: fc.constant('http' as const),
  host: loopbackHost,
  port: portFor('http'),
});

export const originParts: fc.Arbitrary<OriginParts> = fc.oneof(httpsParts, httpParts);
export const origin = originParts.map(formatOrigin);

export const authContext: fc.Arbitrary<AuthContext> = fc.record({
  origin,
  server: fingerprintText,
  serverNonce: nonce,
  clientNonce: nonce,
  issuedAt: fc.maxSafeNat(),
});

/**
 * `text` as it is, or with one character replaced, inserted or removed: input next to a
 * valid one, which random strings all but never are. For properties of what a parser
 * accepts.
 */
export const nearly = (text: fc.Arbitrary<string>): fc.Arbitrary<string> =>
  fc
    .tuple(
      text,
      fc.nat(),
      fc.constantFrom('same', 'replace', 'insert', 'remove'),
      fc.constantFrom(...'aZ9/#:.-_%@? '),
    )
    .map(([value, index, change, char]) => {
      const at = index % (value.length + 1);
      if (change === 'same') {
        return value;
      }
      const rest = value.slice(change === 'insert' ? at : at + 1);
      return `${value.slice(0, at)}${change === 'remove' ? '' : char}${rest}`;
    });

/** Two values, equal half the time: two independent draws all but never are. */
export const pair = <T>(one: fc.Arbitrary<T>): fc.Arbitrary<[T, T]> =>
  fc.oneof(
    fc.tuple(one, one),
    one.map((value): [T, T] => [value, value]),
  );
