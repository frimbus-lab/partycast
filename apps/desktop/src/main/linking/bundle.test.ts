import { randomBytes } from 'node:crypto';

import { fc, test } from '@fast-check/vitest';
import {
  enrollmentCode,
  fingerprint,
  publicKeyString,
  siblingPublicKeys,
  signingKeyFromSeed,
} from '@partycast/identity';
import { describe, expect, it } from 'vitest';

import type { SiblingDevice } from '../devices/directory-file';
import { seed } from '../test-support/arbitraries';
import { sibling } from '../test-support/devices';
import { serverEntries } from '../test-support/servers';
import {
  type Bundle,
  bundleMessage,
  MAX_BUNDLE_DEVICES,
  MAX_BUNDLE_SERVERS,
  MAX_LINKED_PICTURE,
  parseBundle,
} from './bundle';
import type { Fields } from './channel';
import { hostBundle } from './host-bundle';
import type { Invited } from './invitations';

const code = fc.uint8Array({ minLength: 16, maxLength: 16 }).map(enrollmentCode);

/** A bundle as a host builds it, from its directory, its servers and invitations. */
const bundles = fc
  .record({
    self: seed.map(siblingPublicKeys),
    guest: seed.map(siblingPublicKeys),
    siblings: fc.array(sibling, { maxLength: 3 }),
    entries: serverEntries,
    codes: fc.array(fc.option(code, { nil: undefined }), { minLength: 5, maxLength: 5 }),
    label: fc.option(fc.constantFrom('Laptop', 'Celular'), { nil: null }),
  })
  .map(({ self, guest, siblings, entries, codes, label }) => {
    const invited: Invited[] = entries.map((entry, index) => {
      const invitation = codes[index];
      return invitation
        ? { entry, status: 'pending', invitation }
        : { entry, status: 'unreachable' };
    });
    const directory = {
      self: { ...self, label, linkedBy: null, linkedAt: 1 },
      siblings: siblings as SiblingDevice[],
    };
    const shared = { profile: { nickname: 'Ana', custom: {} }, settings: { locale: 'en' } };
    return hostBundle({ directory }, { guest: { ...guest, label: null }, invited, shared });
  });

/** `count` servers a bundle may carry, each with its own origin and key. */
const distinctServers = (count: number) =>
  Array.from({ length: count }, (_, index) => {
    const seedOf = new Uint8Array(32);
    new DataView(seedOf.buffer).setUint32(0, index + 1);
    const key = publicKeyString(signingKeyFromSeed(seedOf));
    return {
      origin: `https://s${index}.example.com`,
      fingerprint: fingerprint(key),
      key,
      name: 'S',
    };
  });

/** The bundle as the guest receives it: JSON, through the wire. */
const received = (bundle: Bundle): Fields => JSON.parse(JSON.stringify(bundleMessage(bundle)));

describe('the bundle', () => {
  test.prop([bundles])('reads back as the host built it', (bundle) => {
    expect(parseBundle(received(bundle))).toEqual(bundle);
  });

  test.prop([bundles, fc.constantFrom('from', 'devices', 'servers', 'profile', 'settings')])(
    'is refused with any part missing',
    (bundle, part) => {
      const { [part]: _, ...rest } = received(bundle);
      expect(parseBundle(rest)).toBeUndefined();
    },
  );

  test.prop([bundles])('is refused when a server key does not match its fingerprint', (bundle) => {
    fc.pre(bundle.servers.length >= 2);
    const [first, second] = bundle.servers as [Bundle['servers'][0], Bundle['servers'][0]];
    const servers = [{ ...first, key: second.key }, ...bundle.servers.slice(1)];
    expect(parseBundle({ ...received(bundle), servers })).toBeUndefined();
  });

  test.prop([bundles])('is refused when a server is listed twice', (bundle) => {
    fc.pre(bundle.servers.length >= 1);
    const servers = [...bundle.servers, bundle.servers[0]];
    expect(parseBundle({ ...received(bundle), servers })).toBeUndefined();
  });

  test.prop([bundles, fc.constantFrom('', 'not a code', 'ucq2fi5euwtkpkfjvkv2zlnov5', 42)])(
    'is refused with a malformed invitation',
    (bundle, invitation) => {
      fc.pre(bundle.servers.length >= 1);
      const servers = bundle.servers.map((server) => ({ ...server, invitation }));
      expect(parseBundle({ ...received(bundle), servers })).toBeUndefined();
    },
  );

  test.prop([bundles, seed])(
    'is refused when a device id is not that of its key',
    (bundle, other) => {
      const from = { ...bundle.from, deviceId: siblingPublicKeys(other).deviceId };
      expect(parseBundle({ ...received(bundle), from })).toBeUndefined();
    },
  );

  test.prop([bundles])('is refused with a label that breaks the nickname rules', (bundle) => {
    const from = { ...bundle.from, label: ' padded ' };
    expect(parseBundle({ ...received(bundle), from })).toBeUndefined();
  });

  it('is refused with too many servers or devices', () => {
    const bundle = fc.sample(bundles, 1)[0] as Bundle;
    // As many as allowed are read, so it is the count alone that refuses one more.
    const servers = distinctServers(MAX_BUNDLE_SERVERS + 1);
    const allowed = parseBundle({ ...received(bundle), servers: servers.slice(1) });
    expect(allowed?.servers).toHaveLength(MAX_BUNDLE_SERVERS);
    expect(parseBundle({ ...received(bundle), servers })).toBeUndefined();
    const device = { ...bundle.from, linkedBy: null, linkedAt: 0 };
    const devices = Array.from({ length: MAX_BUNDLE_DEVICES + 1 }, () => device);
    const few = parseBundle({ ...received(bundle), devices: devices.slice(1) });
    expect(few?.devices).toHaveLength(MAX_BUNDLE_DEVICES);
    expect(parseBundle({ ...received(bundle), devices })).toBeUndefined();
  });

  test.prop([bundles, fc.constantFrom(0, -1, 1.5, MAX_LINKED_PICTURE + 1, '12')])(
    'is refused with a picture size out of range',
    (bundle, picture) => {
      const profile = { ...bundle.profile, picture };
      expect(parseBundle({ ...received(bundle), profile })).toBeUndefined();
    },
  );

  test.prop([bundles, fc.constantFrom(['avatar'], ['nickname', 'nickname'], 'nickname')])(
    'is refused with custom fields it does not know',
    (bundle, fields) => {
      const profile = { ...bundle.profile, custom: { 'pc1-x': fields } };
      expect(parseBundle({ ...received(bundle), profile })).toBeUndefined();
    },
  );

  test.prop([bundles, seed])('carries the recovery phrase’s public keys', (bundle, bytes) => {
    const { signKey: key, boxKey } = siblingPublicKeys(bytes);
    expect(parseBundle({ ...received(bundle), recovery: { key, boxKey } })).toEqual({
      ...bundle,
      recovery: { key, boxKey },
    });
    expect(parseBundle({ ...received(bundle), recovery: { key: boxKey, boxKey } })).toBeUndefined();
  });

  it('is refused unless it is a bundle', () => {
    const bundle = fc.sample(bundles, 1)[0] as Bundle;
    expect(parseBundle({ ...received(bundle), t: 'confirmed' })).toBeUndefined();
    expect(parseBundle({ ...received(bundle), settings: [] })).toBeUndefined();
  });

  it('ignores fields it does not define', () => {
    const bundle = fc.sample(bundles, 1)[0] as Bundle;
    expect(parseBundle({ ...received(bundle), later: randomBytes(4).toString('hex') })).toEqual(
      bundle,
    );
  });
});
