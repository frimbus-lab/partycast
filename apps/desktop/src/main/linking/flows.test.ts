import { describe, expect, it } from 'vitest';

import { FakeServer } from '../test-support/fake-server';
import { guestDevice, hostDevice, openPairing, recordedProgress } from '../test-support/linking';
import { runGuest } from './guest';
import { runHost } from './host';

const servers = (): [FakeServer, FakeServer] => [
  new FakeServer('https://a.example'),
  new FakeServer('https://b.example'),
];

type Guest = Awaited<ReturnType<typeof guestDevice>>;

/** Links a guest to a host across the fake servers' relays; both runs settled. */
async function link(fakes: FakeServer[], prepare?: (guest: Guest) => void) {
  const host = await hostDevice(fakes);
  const guest = await guestDevice(fakes);
  prepare?.(guest);
  const { slot, target } = await openPairing(host);
  const hostSide = recordedProgress('host');
  const guestSide = recordedProgress('guest');
  const signal = new AbortController().signal;
  const results = await Promise.allSettled([
    runHost(host.ports, { slot, progress: hostSide.progress, signal }),
    runGuest(guest.ports, { target, label: 'Laptop', progress: guestSide.progress, signal }),
  ]);
  return { host, guest, slot, results, hostSide, guestSide };
}

describe('linking a device', () => {
  it('shows the same digits on both devices and links on every server', async () => {
    const fakes = servers();
    const { host, guest, results, hostSide, guestSide } = await link(fakes);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
    const hostDigits = host.compare.mock.calls[0]?.[0].digits;
    expect(hostDigits).toMatch(/^\d{3} \d{3}$/);
    expect(guest.compare.mock.calls[0]?.[0].digits).toBe(hostDigits);
    expect(host.asked).toEqual([
      { action: 'deviceInvitation', device: 'Laptop', servers: fakes.map((s) => s.name) },
    ]);
    expect(hostSide.progress.state).toMatchObject({ phase: 'done', peer: 'Laptop' });
    expect(hostSide.progress.state.servers.map((s) => s.status)).toEqual(['joined', 'joined']);
    expect(guestSide.progress.state).toMatchObject({ phase: 'done', peer: null });
    expect(guest.registry.list().map((entry) => entry.origin)).toEqual(fakes.map((s) => s.origin));
  });

  it('tells the window of each server the new device joined, once it is listed', async () => {
    const fakes = servers();
    const listed: number[] = [];
    await link(fakes, (guest) =>
      guest.changed.mockImplementation(() => listed.push(guest.registry.list().length)),
    );
    // First its siblings, with no server yet; the last notice comes with every server.
    expect(listed[0]).toBe(0);
    expect(listed.at(-1)).toBe(fakes.length);
  });

  it('records each device in the other one’s directory, with its key ids', async () => {
    const fakes = servers();
    const { host, guest } = await link(fakes);
    const [sibling] = host.directory.siblings;
    expect(sibling).toMatchObject({
      deviceId: guest.self.deviceId,
      label: 'Laptop',
      linkedBy: host.directory.self.deviceId,
    });
    expect(Object.keys(sibling?.keyIds ?? {})).toEqual(fakes.map((s) => s.origin));
    expect(guest.directory.siblings.map((s) => s.deviceId)).toEqual([host.directory.self.deviceId]);
    expect(guest.directory.self).toMatchObject({
      label: 'Laptop',
      linkedBy: host.directory.self.deviceId,
    });
  });

  it('tells the host’s other devices of the new one, with its key ids by fingerprint', async () => {
    const fakes = servers();
    const { host, guest } = await link(fakes);
    const keyIds = host.directory.siblings[0]?.keyIds ?? {};
    expect(host.announce).toHaveBeenCalledWith({
      deviceId: guest.self.deviceId,
      label: 'Laptop',
      signKey: guest.self.signKey,
      boxKey: guest.self.boxKey,
      linkedBy: host.directory.self.deviceId,
      linkedAt: expect.any(Number),
      keys: Object.fromEntries(fakes.map((s) => [s.fingerprint, keyIds[s.origin]])),
    });
  });

  it('carries the recovery phrase’s keys, which the new device keeps', async () => {
    const fakes = servers();
    const host = await hostDevice(fakes);
    const { signKey: key, boxKey } = host.directory.self;
    const recovery = { key, boxKey };
    await host.directory.setRecovery(recovery);
    const guest = await guestDevice(fakes);
    const { slot, target } = await openPairing(host);
    const signal = new AbortController().signal;
    await Promise.allSettled([
      runHost(host.ports, { slot, progress: recordedProgress('host').progress, signal }),
      runGuest(guest.ports, {
        target,
        label: null,
        progress: recordedProgress('guest').progress,
        signal,
      }),
    ]);
    expect(guest.directory.recovery).toEqual(recovery);
  });

  it('applies the profile and settings the host shared', async () => {
    const { guest } = await link(servers());
    const [bundle, picture] = guest.apply.mock.calls[0] ?? [];
    expect(bundle?.settings).toEqual({ locale: 'pt-BR' });
    expect(bundle?.profile.nickname).toBe('Ana');
    expect(picture).toBeUndefined();
  });

  it('carries the default picture in pieces', async () => {
    const fakes = servers();
    const host = await hostDevice(fakes);
    const picture = new Uint8Array(300 * 1024).fill(7);
    host.share.mockResolvedValue({
      profile: { nickname: null, custom: {} },
      settings: {},
      picture,
    });
    const guest = await guestDevice(fakes);
    const { slot, target } = await openPairing(host);
    const signal = new AbortController().signal;
    await Promise.all([
      runHost(host.ports, { slot, progress: recordedProgress('host').progress, signal }),
      runGuest(guest.ports, {
        target,
        label: null,
        progress: recordedProgress('guest').progress,
        signal,
      }),
    ]);
    expect(guest.apply.mock.calls[0]?.[1]).toEqual(picture);
  });

  it('reports a server the host could not reach, and links the others', async () => {
    const fakes = servers();
    const host = await hostDevice(fakes);
    fakes[1].answers.challenge = () => Promise.reject(new Error('offline'));
    const guest = await guestDevice(fakes);
    const { slot, target } = await openPairing(host);
    const hostSide = recordedProgress('host');
    const guestSide = recordedProgress('guest');
    const signal = new AbortController().signal;
    await Promise.all([
      runHost(host.ports, { slot, progress: hostSide.progress, signal }),
      runGuest(guest.ports, { target, label: 'Laptop', progress: guestSide.progress, signal }),
    ]);
    expect(host.asked[0]).toMatchObject({ servers: [fakes[0].name] });
    expect(hostSide.progress.state.servers.map((s) => s.status)).toEqual(['joined', 'unreachable']);
    expect(guestSide.progress.state.servers.map((s) => s.status)).toEqual(['joined', 'notInvited']);
    expect(guest.registry.list()).toHaveLength(1);
  });

  it('reports a server without devices as one that needs an update', async () => {
    const fakes = servers();
    fakes[1].devicesFeature = false;
    const { host, hostSide } = await link(fakes);
    expect(host.asked[0]).toMatchObject({ servers: [fakes[0].name] });
    expect(hostSide.progress.state.servers.map((s) => s.status)).toEqual(['joined', 'unsupported']);
  });

  it('keeps a server where this device is another member as keyInUse, and the rest proceed', async () => {
    const fakes = servers();
    const host = await hostDevice(fakes);
    const guest = await guestDevice(fakes);
    // The guest joined the second server on its own before linking existed.
    fakes[1].invitations.add('alone');
    await guest.service.join(`${fakes[1].origin}/i/alone#${fakes[1].fingerprint}`, 'Bia');
    const { slot, target } = await openPairing(host);
    const hostSide = recordedProgress('host');
    const guestSide = recordedProgress('guest');
    const signal = new AbortController().signal;
    const [, refused] = await Promise.all([
      runHost(host.ports, { slot, progress: hostSide.progress, signal }),
      runGuest(guest.ports, { target, label: 'Laptop', progress: guestSide.progress, signal }),
    ]);
    expect(hostSide.progress.state.servers.map((s) => s.status)).toEqual(['joined', 'keyInUse']);
    expect(guestSide.progress.state.servers.map((s) => s.status)).toEqual(['joined', 'keyInUse']);
    expect(refused.map((r) => r.server.origin)).toEqual([fakes[1].origin]);
  });
});
