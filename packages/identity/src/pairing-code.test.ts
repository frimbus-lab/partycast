import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import {
  formatPairingLink,
  formatShortCode,
  pairingSlot,
  parsePairingInvite,
  parsePairingSlot,
} from './pairing-code';
import { bytes, fingerprintText, nearly, originParts } from './test-support/arbitraries';

const loopback = (host: string) =>
  host === 'localhost' || host === '[::1]' || host.startsWith('127.');
const linkable = originParts.filter(({ scheme, host }) => scheme === 'http' || !loopback(host));
const authority = ({ host, port }: { host: string; port: number | undefined }) =>
  `${host}${port === undefined ? '' : `:${port}`}`;

describe('pairing slots (identity §15.1)', () => {
  test.prop([bytes(5)])('are 8 c32 characters that parse back', (b) => {
    const slot = pairingSlot(b);
    expect(slot).toMatch(/^[0-9A-HJKMNP-TV-Z]{8}$/);
    expect(parsePairingSlot(slot.toLowerCase())).toBe(slot);
  });

  it('are made from exactly 5 bytes', () => {
    expect(() => pairingSlot(new Uint8Array(4))).toThrow(
      new RangeError('A pairing slot is made from exactly 5 bytes'),
    );
  });
});

describe('short codes and app links', () => {
  test.prop([linkable, bytes(5), fingerprintText])('round-trip', (parts, b, fingerprint) => {
    const relay = `${parts.scheme}://${authority(parts)}`;
    const slot = pairingSlot(b);
    const short = formatShortCode({ relay, slot });
    expect(short).toBe(`${slot.slice(0, 4)}-${slot.slice(4)}@${authority(parts)}`);
    expect(parsePairingInvite(short ?? '')).toEqual({ relay, slot });
    const link = formatPairingLink({ relay, slot }, fingerprint);
    expect(link).toBe(`partycast://${authority(parts)}/link/${slot}#${fingerprint}`);
    expect(parsePairingInvite(link ?? '')).toEqual({ relay, slot, fingerprint });
  });

  test.prop([bytes(5), fc.constantFrom('localhost', '[::1]', '127.0.0.1')])(
    'cannot name an https origin on a loopback host',
    (b, host) => {
      const invite = { relay: `https://${host}:8443`, slot: pairingSlot(b) };
      expect(formatShortCode(invite)).toBeUndefined();
      expect(formatPairingLink(invite, `pc1-${'a'.repeat(32)}`)).toBeUndefined();
    },
  );

  const invites = fc
    .tuple(linkable, bytes(5), fingerprintText, fc.boolean())
    .map(([parts, b, fingerprint, short]) => {
      const invite = { relay: `${parts.scheme}://${authority(parts)}`, slot: pairingSlot(b) };
      return (short ? formatShortCode(invite) : formatPairingLink(invite, fingerprint)) ?? '';
    });

  test.prop([fc.oneof(fc.string(), nearly(invites))])(
    'parse nothing that does not name a canonical relay and slot',
    (text) => {
      const invite = parsePairingInvite(text);
      if (invite) {
        expect(parsePairingSlot(invite.slot)).toBe(invite.slot);
        expect(invite.relay).toMatch(/^https?:\/\//);
      }
    },
  );

  it('refuses an app link with anything before it', () => {
    const link = `partycast://amigos.example.com/link/1T0R7K9M#pc1-${'a'.repeat(32)}`;
    expect(parsePairingInvite(link)).toBeDefined();
    for (const text of [` ${link}`, `x${link}`]) {
      expect(parsePairingInvite(text), text).toBeUndefined();
    }
  });
});
