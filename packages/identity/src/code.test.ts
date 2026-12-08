import { createHash } from 'node:crypto';

import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import {
  enrollmentCode,
  enrollmentCodeHash,
  formatRecoveryAppLink,
  formatRecoveryLink,
  parseEnrollmentCode,
  parseRecoveryLink,
} from './code';
import {
  BASE32_ALPHABET,
  bytes,
  fingerprintText,
  nearly,
  originParts,
  referenceBase32,
} from './test-support/arbitraries';

const code = bytes(16).map(enrollmentCode);
const fingerprint = fingerprintText;
/** Origins an app link can name: every origin but `https` on a loopback host. */
const loopback = (host: string) =>
  host === 'localhost' || host === '[::1]' || host.startsWith('127.');
const appOrigin = originParts.filter(({ scheme, host }) => scheme === 'http' || !loopback(host));
const format = ({
  scheme,
  host,
  port,
}: {
  scheme: string;
  host: string;
  port: number | undefined;
}) => `${scheme}://${host}${port === undefined ? '' : `:${port}`}`;

describe('codes (identity §13)', () => {
  test.prop([bytes(16)])('are b32l of 16 bytes, hashed in lowercase', (b) => {
    const text = enrollmentCode(b);
    expect(text).toBe(referenceBase32(b));
    expect(text).toHaveLength(26);
    expect(parseEnrollmentCode(text.toUpperCase())).toBe(text);
    const digest = createHash('sha256').update(text).digest();
    expect(enrollmentCodeHash(text.toUpperCase())).toEqual(new Uint8Array(digest));
  });

  test.prop([
    fc.string({ unit: fc.constantFrom(...BASE32_ALPHABET), minLength: 24, maxLength: 28 }),
  ])('parse 26 characters whose last two bits are zero, and nothing else', (text) => {
    // 16 bytes are 128 bits; 26 characters carry 130, so the last character's low two bits are unused.
    const canonical = text.length === 26 && BASE32_ALPHABET.indexOf(text.at(-1) ?? '') % 4 === 0;
    expect(parseEnrollmentCode(text)).toBe(canonical ? text : undefined);
  });

  it('refuse to make or hash a code from anything else', () => {
    expect(() => enrollmentCode(new Uint8Array(15))).toThrow(
      new RangeError('A code is made from exactly 16 bytes'),
    );
    expect(() => enrollmentCodeHash('abc')).toThrow(
      new TypeError('A code must be b32l of 16 bytes'),
    );
  });
});

describe('recovery links (identity §13)', () => {
  test.prop([originParts, code, fingerprint])('round-trip their web form', (parts, c, f) => {
    const link = { origin: format(parts), code: c, fingerprint: f };
    const text = formatRecoveryLink(link);
    expect(text).toBe(`${link.origin}/r/${c}#${f}`);
    expect(parseRecoveryLink(text)).toEqual(link);
    expect(parseRecoveryLink(text.replace(`/r/${c}`, `/r/${c.toUpperCase()}`))).toEqual(link);
  });

  test.prop([appOrigin, code, fingerprint])('round-trip their app form', (parts, c, f) => {
    const link = { origin: format(parts), code: c, fingerprint: f };
    const authority = `${parts.host}${parts.port === undefined ? '' : `:${parts.port}`}`;
    const text = formatRecoveryAppLink(link);
    expect(text).toBe(`partycast://${authority}/r/${c}#${f}`);
    expect(parseRecoveryLink(text ?? '')).toEqual(link);
  });

  test.prop([code, fingerprint, fc.constantFrom('localhost', '[::1]', '127.0.0.1')])(
    'have no app form for https on a loopback host',
    (c, f, host) => {
      expect(
        formatRecoveryAppLink({ origin: `https://${host}:8443`, code: c, fingerprint: f }),
      ).toBeUndefined();
    },
  );

  test.prop([code, fingerprint])('refuse to format malformed parts', (c, f) => {
    const origin = 'https://amigos.example.com';
    for (const bad of [
      { origin: `${origin}/`, code: c, fingerprint: f },
      { origin, code: c.toUpperCase(), fingerprint: f },
      { origin, code: c, fingerprint: f.toUpperCase() },
    ]) {
      expect(() => formatRecoveryLink(bad)).toThrow(new TypeError('Invalid recovery link'));
      expect(() => formatRecoveryAppLink(bad)).toThrow(TypeError);
    }
  });

  const links = fc.tuple(appOrigin, code, fingerprint, fc.boolean()).map(
    ([parts, c, f, app]) =>
      (app ? formatRecoveryAppLink : formatRecoveryLink)({
        origin: format(parts),
        code: c,
        fingerprint: f,
      }) ?? '',
  );

  test.prop([fc.oneof(fc.string(), nearly(links))])(
    'parse nothing that does not format back',
    (text) => {
      const link = parseRecoveryLink(text);
      if (link) {
        expect([formatRecoveryLink(link), formatRecoveryAppLink(link)]).toContain(
          text.replace(/\/r\/[^#]*/, `/r/${link.code}`),
        );
      }
    },
  );

  it('refuses links without a scheme, a path or a single fragment', () => {
    const tail = `/r/${'a'.repeat(26)}#pc1-${'a'.repeat(32)}`;
    for (const text of [
      `amigos.example.com${tail}`,
      `https://amigos.example.com#pc1-${'a'.repeat(32)}`,
      `https://amigos.example.com${tail}#x`,
      `://amigos.example.com${tail}`,
    ]) {
      expect(parseRecoveryLink(text), text).toBeUndefined();
    }
  });
});
