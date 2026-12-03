// A device facing another that breaks the linking messages of identity §15.4: the other
// side is scripted here, with the real handshake and channel, and sends what a correct
// device never would. Each case must end the pairing as malformed or too large.

import { describe, expect, it } from 'vitest';
import type { DirectoryDevice } from '../devices/directory-file';
import { FakeServer } from '../test-support/fake-server';
import {
  guestDevice,
  hostDevice,
  ManualTimers,
  openPairing,
  recordedProgress,
  relaysOf,
} from '../test-support/linking';
import { type Fields, guestHandshake, hostHandshake, SecureChannel } from './channel';
import { runGuest } from './guest';
import { runHost } from './host';
import { deviceFields } from './messages';
import { PairingEnded, RelayClient, relayUrl } from './relay';

const signal = new AbortController().signal;
const fakes = (): [FakeServer] => [new FakeServer('https://a.example')];

/** One side's relay connection to `slot` on `server`. */
function connect(
  servers: [FakeServer],
  slot: string,
  hello: { type: 'host'; token: string } | { type: 'guest' },
) {
  return new RelayClient({
    connect: relaysOf(servers),
    url: relayUrl(servers[0].origin, slot),
    hello,
    timers: new ManualTimers(),
    lifetimeMs: 60_000,
    signal,
  });
}

async function endOf(run: Promise<unknown>) {
  try {
    await run;
    return 'done';
  } catch (error) {
    return error instanceof PairingEnded ? error.reason : error;
  }
}

/** The real host against a guest that `script` plays once the digits are confirmed. */
async function againstGuest(
  script: (
    channel: SecureChannel,
    host: { self: DirectoryDevice; fingerprint: string },
  ) => Promise<void>,
) {
  const servers = fakes();
  const host = await hostDevice(servers);
  const { slot } = await openPairing(host);
  const run = runHost(host.ports, { slot, progress: recordedProgress('host').progress, signal });
  const relay = connect(servers, slot.slot, { type: 'guest' });
  const handshake = await guestHandshake(relay, { slot: slot.slot, relay: servers[0].origin });
  const channel = new SecureChannel(relay, handshake.confirm());
  await script(channel, { self: host.directory.self, fingerprint: servers[0].fingerprint });
  const end = await endOf(run);
  relay.close();
  return end;
}

/** The real guest against a host that `script` plays once the digits are confirmed. */
async function againstHost(
  script: (
    channel: SecureChannel,
    devices: { self: DirectoryDevice; host: DirectoryDevice },
  ) => Promise<void>,
) {
  const servers = fakes();
  const host = await hostDevice(servers);
  const guest = await guestDevice(servers);
  const { slot, target } = await openPairing(host);
  const progress = recordedProgress('guest').progress;
  const run = runGuest(guest.ports, { target, label: null, progress, signal });
  const relay = connect(servers, slot.slot, { type: 'host', token: slot.token });
  const context = { slot: slot.slot, relay: servers[0].origin };
  const handshake = await hostHandshake(relay, context, () => undefined);
  const channel = new SecureChannel(relay, handshake.confirm());
  await channel.receive();
  await script(channel, { self: guest.directory.self, host: host.directory.self });
  const end = await endOf(run);
  relay.close();
  return { end, guest };
}

const bundleFrom = (from: Fields, extra: Fields = {}) => ({
  t: 'bundle',
  from: { ...from, keys: {} },
  devices: [],
  servers: [],
  profile: { nickname: null, custom: {} },
  settings: {},
  ...extra,
});

describe('a host facing a guest that breaks the messages', () => {
  it('ends on a first message that is not its description', async () => {
    expect(await againstGuest(async (channel) => channel.send({ t: 'done' }))).toBe('malformed');
  });

  it('ends on a guest that claims to be the host', async () => {
    const end = await againstGuest(async (channel, { self }) =>
      channel.send({ t: 'confirmed', device: deviceFields(self) }),
    );
    expect(end).toBe('malformed');
  });

  it('ends on a report for a server it was not invited to, or reported twice', async () => {
    const guest = await guestDevice(fakes());
    const device = deviceFields({ ...guest.self, label: null });
    const unknown = await againstGuest(async (channel) => {
      channel.send({ t: 'confirmed', device });
      channel.send({
        t: 'enrolled',
        fingerprint: 'pc1-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        keyId: 1,
      });
    });
    expect(unknown).toBe('malformed');
    const twice = await againstGuest(async (channel, { fingerprint }) => {
      channel.send({ t: 'confirmed', device });
      channel.send({ t: 'failed', fingerprint, error: 'unreachable' });
      channel.send({ t: 'failed', fingerprint, error: 'unreachable' });
    });
    expect(twice).toBe('malformed');
  });

  it('ends on a message of another version', async () => {
    const end = await againstGuest(async (channel) => {
      const sealed = channel as unknown as { channel: { seal(p: Uint8Array): Uint8Array } };
      const relay = channel as unknown as { relay: RelayClient };
      relay.relay.send(sealed.channel.seal(new TextEncoder().encode('{"t":"confirmed","v":2}')));
    });
    expect(end).toBe('malformed');
  });

  it('ends on a handshake message that is too long or malformed', async () => {
    const servers = fakes();
    const host = await hostDevice(servers);
    const { slot } = await openPairing(host);
    const run = runHost(host.ports, { slot, progress: recordedProgress('host').progress, signal });
    const relay = connect(servers, slot.slot, { type: 'guest' });
    relay.send(new TextEncoder().encode(JSON.stringify({ t: 'commit', commit: 'x'.repeat(2000) })));
    expect(await endOf(run)).toBe('malformed');
    relay.close();
  });
});

describe('a guest facing a host that breaks the messages', () => {
  it('ends on a bundle that names the guest as the host', async () => {
    const { end, guest } = await againstHost(async (channel, { self }) =>
      channel.send(bundleFrom(deviceFields({ ...self, label: null }))),
    );
    expect(end).toBe('malformed');
    expect(guest.directory.siblings).toEqual([]);
  });

  it('ends when a picture it announced does not follow', async () => {
    const { end } = await againstHost(async (channel, { host }) => {
      const from = deviceFields({ ...host, label: null });
      channel.send(bundleFrom(from, { profile: { nickname: null, custom: {}, picture: 10 } }));
      channel.send({ t: 'picture', data: Buffer.alloc(11).toString('base64url') });
    });
    expect(end).toBe('malformed');
  });

  it('keeps the host’s other devices, and drops key ids for servers it does not name', async () => {
    const other = await guestDevice(fakes());
    const sibling = deviceFields({ ...other.self, label: 'Phone' });
    const { end, guest } = await againstHost(async (channel, { host }) => {
      const from = { ...deviceFields({ ...host, label: null }) };
      const stray = { 'pc1-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa': 4 };
      const devices = [{ ...sibling, linkedBy: null, linkedAt: 2, keys: stray }];
      channel.send({ ...bundleFrom(from, { devices }), from: { ...from, keys: stray } });
    });
    expect(end).toBe('done');
    expect(guest.directory.siblings.map((s) => [s.label, s.keyIds])).toEqual([
      [null, {}],
      ['Phone', {}],
    ]);
  });

  it('refuses to send a message larger than a plaintext may be', async () => {
    const { end } = await againstHost(async (channel) => {
      expect(() => channel.send({ t: 'bundle', pad: 'x'.repeat(200 * 1024) })).toThrow(
        new PairingEnded('tooLarge'),
      );
    });
    expect(end).toBe('peerLeft');
  });
});
