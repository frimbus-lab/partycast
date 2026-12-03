import { describe, expect, it, vi } from 'vitest';

import type { LinkingState } from '../../shared/device-linking';
import { memberPublicKey } from '../member-keys';
import { FakeServer } from '../test-support/fake-server';
import { guestDevice, hostDevice } from '../test-support/linking';
import { LinkingService } from './service';

/** A host's and a guest's linking services over `fakes`, with what each told the windows. */
async function services(fakes: FakeServer[]) {
  const host = await hostDevice(fakes);
  const guest = await guestDevice(fakes);
  const hostStates: LinkingState[] = [];
  const guestStates: LinkingState[] = [];
  const hostService = new LinkingService({
    host: host.ports,
    guest: guest.ports,
    notify: (state) => hostStates.push(state),
  });
  const guestService = new LinkingService({
    host: host.ports,
    guest: guest.ports,
    notify: (state) => guestStates.push(state),
  });
  return { host, guest, hostService, guestService, hostStates, guestStates };
}

/** Resolves once `states` holds a state of `phase`. */
async function until(states: LinkingState[], phase: LinkingState['phase']) {
  await vi.waitFor(() => expect(states.at(-1)?.phase).toBe(phase), { timeout: 5_000 });
}

const fakes = (): [FakeServer, FakeServer] => [
  new FakeServer('https://a.example'),
  new FakeServer('https://b.example'),
];

describe('LinkingService as host', () => {
  it('shows the app link and short code of a slot on the first server that relays', async () => {
    const servers = fakes();
    servers[0].pairingFeature = false;
    const { hostService } = await services(servers);
    const started = await hostService.start();
    const slot = servers[1].linking.slots[0] ?? '';
    const authority = new URL(servers[1].origin).host;
    expect(started).toEqual({
      outcome: 'started',
      invite: {
        relay: { origin: servers[1].origin, name: servers[1].name },
        link: `partycast://${authority}/link/${slot}#${servers[1].fingerprint}`,
        code: `${slot.slice(0, 4)}-${slot.slice(4)}@${authority}`,
        expiresAt: expect.any(Number),
      },
    });
    expect(hostService.state()).toMatchObject({ role: 'host', phase: 'waiting' });
  });

  it('says so when no server relays pairing', async () => {
    const servers = fakes();
    for (const server of servers) {
      server.pairingFeature = false;
    }
    const { hostService, hostStates } = await services(servers);
    expect(await hostService.start()).toEqual({ outcome: 'noRelay' });
    expect(hostStates).toEqual([]);
  });

  it('runs one pairing at a time, and cancels it', async () => {
    const { hostService, hostStates } = await services(fakes());
    await hostService.start();
    expect(await hostService.start()).toEqual({ outcome: 'busy' });
    expect(await hostService.join('K7QM-4XRT@a.example', '')).toEqual({ outcome: 'busy' });
    hostService.cancel();
    await until(hostStates, 'ended');
    expect(hostService.state()).toMatchObject({ phase: 'ended', end: 'cancelled' });
    expect(await hostService.start()).toMatchObject({ outcome: 'started' });
  });
});

describe('LinkingService as guest', () => {
  it('links with the short code the host shows, after asking', async () => {
    const { hostService, guestService, guest, hostStates, guestStates } = await services(fakes());
    const started = await hostService.start();
    const code = started.outcome === 'started' ? started.invite.code : '';
    const joined = await guestService.join(` ${code.toLowerCase()} `, 'Laptop');
    expect(joined).toMatchObject({ outcome: 'connecting' });
    expect(guest.confirmJoin).toHaveBeenCalledOnce();
    await until(guestStates, 'done');
    await until(hostStates, 'done');
    expect(hostStates.at(-1)).toMatchObject({ peer: 'Laptop' });
  });

  it('does not ask again for a link the operating system delivered', async () => {
    const { hostService, guestService, guest } = await services(fakes());
    const started = await hostService.start();
    const link = started.outcome === 'started' ? started.invite.link : '';
    Object.assign(guest.ports, { openedByUser: (text: string) => text === link });
    expect(await guestService.join(link, 'Laptop')).toMatchObject({ outcome: 'connecting' });
    expect(guest.confirmJoin).not.toHaveBeenCalled();
  });

  it.each([
    ['not a code', 'hello', 'invalidCode'],
    ['a code for an origin no URL can name', 'K7QM-4XRT@exa mple', 'invalidCode'],
  ])('refuses %s', async (_case, code, outcome) => {
    const { guestService } = await services(fakes());
    expect(await guestService.join(code, '')).toEqual({ outcome });
  });

  it('refuses a label that breaks the nickname rules', async () => {
    const { guestService } = await services(fakes());
    expect(await guestService.join('K7QM-4XRT@a.example', 'x'.repeat(33))).toEqual({
      outcome: 'invalidLabel',
    });
  });

  it('checks the link’s fingerprint against the relay', async () => {
    const servers = fakes();
    const { guestService } = await services(servers);
    const link = `partycast://a.example/link/K7QM4XRT#${servers[1].fingerprint}`;
    expect(await guestService.join(link, '')).toEqual({ outcome: 'relayMismatch' });
  });

  it('says when the relay does not relay pairing, or cannot be reached', async () => {
    const servers = fakes();
    servers[0].pairingFeature = false;
    servers[1].answers.discovery = () => Promise.reject(new Error('offline'));
    const { guestService } = await services(servers);
    expect(await guestService.join('K7QM-4XRT@a.example', '')).toEqual({ outcome: 'unsupported' });
    expect(await guestService.join('K7QM-4XRT@b.example', '')).toEqual({ outcome: 'unreachable' });
  });

  it('connects to nothing when the person says no', async () => {
    const { guestService, guest } = await services(fakes());
    guest.confirmJoin.mockResolvedValue(false);
    expect(await guestService.join('K7QM-4XRT@a.example', '')).toEqual({ outcome: 'cancelled' });
    expect(guestService.state()).toBeNull();
  });

  it('tries a keyInUse server again once the other membership is gone', async () => {
    const servers = fakes();
    const { hostService, guestService, guest, guestStates } = await services(servers);
    const second = servers[1];
    second.invitations.add('alone');
    await guest.service.join(`${second.origin}/i/alone#${second.fingerprint}`, 'Bia');
    const started = await hostService.start();
    await guestService.join(started.outcome === 'started' ? started.invite.code : '', '');
    await until(guestStates, 'done');
    expect(await guestService.retry(second.origin)).toBe('keyInUse');
    second.devices.remove(memberPublicKey(guest.seed, second.fingerprint));
    expect(await guestService.retry(second.origin)).toBe('joined');
    expect(guestStates.at(-1)?.servers.map((s) => s.status)).toEqual(['joined', 'joined']);
    expect(await guestService.retry(second.origin)).toBe('failed');
  });
});
