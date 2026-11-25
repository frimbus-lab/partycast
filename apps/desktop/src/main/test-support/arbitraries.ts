// fast-check arbitraries for invitation links and server origins, written from
// docs/spec/identity.md §2 and docs/spec/joining.md §1 rather than from the parser.

import { fc } from '@fast-check/vitest';
import type { AuthContext } from '@partycast/identity';

const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567';
const ALPHANUMERIC = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

export const fingerprintText = fc
  .string({ unit: fc.constantFrom(...BASE32), minLength: 32, maxLength: 32 })
  .map((body) => `pc1-${body}`);

export const invitationCode = fc.string({
  unit: fc.constantFrom(...ALPHANUMERIC),
  minLength: 1,
  maxLength: 64,
});

// Punycode labels (`xn--`) must also decode, which a WHATWG parser checks; leave them out.
const label = fc
  .stringMatching(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/)
  .filter((text) => !text.startsWith('xn--'));

/** A DNS name that is not `localhost`, whose last label is not numeric. */
export const dnsHost = fc
  .array(label, { minLength: 1, maxLength: 4 })
  .filter((labels) => {
    const last = labels.at(-1) ?? '';
    return !/^[0-9]*$/.test(last) && !last.startsWith('0x');
  })
  .map((labels) => labels.join('.'))
  .filter((host) => host.length <= 253 && host !== 'localhost');

const octet = fc.nat(255).map(String);
const publicIpv4 = fc
  .tuple(octet, octet, octet, octet)
  .map((parts) => parts.join('.'))
  .filter((host) => !host.startsWith('127.'));
const loopbackIpv4 = fc.tuple(octet, octet, octet).map((parts) => ['127', ...parts].join('.'));
export const loopbackHost = fc.oneof(fc.constant('localhost'), fc.constant('[::1]'), loopbackIpv4);
export const remoteHost = fc.oneof(dnsHost, publicIpv4);

/** `:port`, or nothing, never the default port of `scheme`. */
const portSuffix = (scheme: 'http' | 'https') =>
  fc.option(
    fc
      .integer({ min: 1, max: 65535 })
      .filter((port) => port !== (scheme === 'https' ? 443 : 80))
      .map((port) => `:${port}`),
    { nil: '' },
  );

/** `host[:port]` as an app link writes it, with the origin it stands for. */
export const appLinkAuthority = fc.oneof(
  fc
    .tuple(remoteHost, portSuffix('https'))
    .map(([host, port]) => ({ authority: `${host}${port}`, origin: `https://${host}${port}` })),
  fc
    .tuple(loopbackHost, portSuffix('http'))
    .map(([host, port]) => ({ authority: `${host}${port}`, origin: `http://${host}${port}` })),
);

/** Any canonical server origin (identity spec §2). */
export const serverOrigin = fc.oneof(
  fc
    .tuple(fc.oneof(remoteHost, loopbackHost), portSuffix('https'))
    .map(([host, port]) => `https://${host}${port}`),
  appLinkAuthority.map(({ origin }) => origin),
);

export const seed = fc.uint8Array({ minLength: 32, maxLength: 32 });
export const nonce = seed.map((bytes) => Buffer.from(bytes).toString('base64url'));

export const authContext: fc.Arbitrary<AuthContext> = fc.record({
  origin: serverOrigin,
  server: fingerprintText,
  serverNonce: nonce,
  clientNonce: nonce,
  issuedAt: fc.maxSafeNat(),
});
