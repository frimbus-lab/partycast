import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DeviceAction, LinkedDevice } from '../../shared/linked-devices';
import { memberPublicKey } from '../member-keys';
import { FIRST_DELAY_MS } from '../retry-queue';
import type { ApiRequest } from '../servers/network';
import { deviceServiceFor, NOW_MS } from '../test-support/device-service';
import { FakeServer } from '../test-support/fake-server';

const AMIGOS = 'https://amigos.example.com';
const GAMES = 'https://games.example.com';

beforeEach(() => {
  vi.useFakeTimers({ now: NOW_MS, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(() => {
  vi.useRealTimers();
});

const sent = (server: FakeServer, method: ApiRequest['method']) =>
  (server.received.devices as ApiRequest[]).filter((request) => request.method === method);

const standings = (device: LinkedDevice | undefined) =>
  device?.servers.map((server) => [server.name, server.standing]);

const outcomes = (action: DeviceAction) =>
  action.outcome === 'done' ? action.servers.map((server) => [server.origin, server.outcome]) : [];

async function twoServers() {
  const servers = [new FakeServer(AMIGOS), new FakeServer(GAMES)] as const;
  return { servers, ...(await deviceServiceFor(servers)) };
}

describe('DeviceService.list', () => {
  it('merges this device across servers, lists other keys per server, and learns key ids', async () => {
    const { servers, service, registry, enrollOther } = await twoServers();
    const otherId = enrollOther(servers[0]);
    const { devices } = await service.list();
    const [me, other] = devices;
    expect(me).toMatchObject({ current: true, known: true, label: null, linkedAt: 5 });
    expect(standings(me)).toEqual([
      [servers[0].name, 'enrolled'],
      [servers[1].name, 'enrolled'],
    ]);
    expect(other).toMatchObject({ current: false, known: false });
    expect(standings(other)).toEqual([[servers[0].name, 'enrolled']]);
    expect(devices).toHaveLength(2);
    expect(registry.get(AMIGOS)?.keyId).toBe(1);
    expect(otherId).toBe(2);
  });

  it('says which servers cannot be reached or predate devices', async () => {
    const { servers, service } = await twoServers();
    servers[0].answers.discovery = () => Promise.reject(new Error('offline'));
    servers[1].devicesFeature = false;
    const [me] = (await service.list()).devices;
    expect(standings(me)).toEqual([
      [servers[0].name, 'unreachable'],
      [servers[1].name, 'unsupported'],
    ]);
  });

  it('marks a server that revoked this device as signed out', async () => {
    const { servers, service, registry } = await twoServers();
    servers[0].devices.clear();
    servers[0].devices.revoked.set('x', { id: 1, member: 1 });
    servers[0].answers.session = async () => ({
      status: 403,
      body: { error: 'device_revoked', message: 'revoked' },
    });
    const [me] = (await service.list()).devices;
    expect(standings(me)?.[0]).toEqual([servers[0].name, 'revoked']);
    expect(registry.get(AMIGOS)?.signedOut).toBe(true);
  });
});

describe('DeviceService.revoke', () => {
  it('asks once, naming the device and servers, then revokes it with a step-up proof', async () => {
    const { servers, service, asked, enrollOther } = await twoServers();
    enrollOther(servers[0]);
    const other = (await service.list()).devices[1];
    const action = await service.revoke(other?.ref ?? '');
    expect(asked).toEqual([
      { action: 'revokeDevice', device: null, current: false, servers: [servers[0].name] },
    ]);
    expect(outcomes(action)).toEqual([[AMIGOS, 'done']]);
    expect(sent(servers[0], 'DELETE')).toHaveLength(1);
    expect((await service.list()).devices).toHaveLength(1);
  });

  it('signs and sends nothing when the person declines', async () => {
    const { servers, service, confirm, enrollOther } = await twoServers();
    enrollOther(servers[0]);
    const other = (await service.list()).devices[1];
    confirm.answer = false;
    const challenges = servers[0].received.challenge.length;
    expect(await service.revoke(other?.ref ?? '')).toEqual({ outcome: 'declined' });
    expect(sent(servers[0], 'DELETE')).toEqual([]);
    expect(servers[0].received.challenge).toHaveLength(challenges);
  });

  it('queues a server that cannot be reached, lists it as pending, and delivers it later', async () => {
    const { servers, service, enrollOther, queue } = await twoServers();
    enrollOther(servers[0]);
    const other = (await service.list()).devices[1];
    servers[0].answers.devices = async (normal) =>
      normal.status === 204 ? Promise.reject(new Error('dropped')) : normal;
    expect(outcomes(await service.revoke(other?.ref ?? ''))).toEqual([[AMIGOS, 'pending']]);
    expect(queue.list()).toMatchObject([{ origin: AMIGOS, keyId: 2, self: false }]);
    servers[0].answers.discovery = () => Promise.reject(new Error('offline'));
    const listed = (await service.list()).devices.find((d) => !d.current);
    expect(standings(listed)).toEqual([[servers[0].name, 'pending']]);
    delete servers[0].answers.devices;
    delete servers[0].answers.discovery;
    await vi.advanceTimersByTimeAsync(FIRST_DELAY_MS);
    expect(queue.list()).toEqual([]);
  });

  it('refuses a ref it did not give, and a device no server lists any more', async () => {
    const { servers, service, enrollOther } = await twoServers();
    expect(await service.revoke('nope')).toEqual({ outcome: 'invalid' });
    enrollOther(servers[0]);
    const other = (await service.list()).devices[1];
    await service.revoke(other?.ref ?? '');
    expect(await service.revoke(other?.ref ?? '')).toEqual({ outcome: 'invalid' });
  });
});

describe('DeviceService.signOut', () => {
  it('revokes this device where another remains, keeps a server where it is the last', async () => {
    const { servers, service, asked, enrollOther, forget, registry } = await twoServers();
    enrollOther(servers[1]);
    const [me] = (await service.list()).devices;
    const action = await service.revoke(me?.ref ?? '');
    expect(asked[0]).toMatchObject({ action: 'revokeDevice', current: true });
    expect(outcomes(action)).toEqual([
      [AMIGOS, 'lastDevice'],
      [GAMES, 'done'],
    ]);
    expect(forget).toHaveBeenCalledWith(GAMES);
    expect(registry.list().map((entry) => entry.origin)).toEqual([AMIGOS]);
  });
});

describe('DeviceService.rename', () => {
  it('renames this device everywhere and in the directory, after asking', async () => {
    const { servers, service, asked, directory } = await twoServers();
    const [me] = (await service.list()).devices;
    const action = await service.rename(me?.ref ?? '', '  Desk  ');
    expect(asked).toEqual([
      {
        action: 'renameDevice',
        device: null,
        current: true,
        servers: [servers[0].name, servers[1].name],
        label: 'Desk',
      },
    ]);
    expect(outcomes(action)).toEqual([
      [AMIGOS, 'done'],
      [GAMES, 'done'],
    ]);
    expect(directory.self.label).toBe('Desk');
    expect(sent(servers[0], 'PATCH')[0]?.body).toEqual({ label: 'Desk' });
  });

  it('refuses a label the nickname rules refuse, and says a server failed', async () => {
    const { servers, service } = await twoServers();
    const [me] = (await service.list()).devices;
    expect(await service.rename(me?.ref ?? '', '   ')).toEqual({ outcome: 'invalid' });
    servers[1].answers.devices = async (normal) =>
      normal.status === 200 && !Array.isArray(normal.body)
        ? { status: 400, body: { error: 'bad_request', message: 'no' } }
        : normal;
    const action = await service.rename(me?.ref ?? '', 'Desk');
    expect(action).toMatchObject({
      servers: [
        { origin: AMIGOS, outcome: 'done' },
        { origin: GAMES, outcome: 'failed', reason: 'bad_request' },
      ],
    });
  });
});

describe('DeviceService signals', () => {
  it('confirms a revocation with the server before marking it signed out', async () => {
    const { servers, service, registry, changed } = await twoServers();
    expect(await service.revoked(AMIGOS)).toBe(false);
    servers[0].answers.session = async () => ({
      status: 403,
      body: { error: 'device_revoked', message: 'revoked' },
    });
    expect(await service.revoked(AMIGOS)).toBe(true);
    expect(registry.get(AMIGOS)?.signedOut).toBe(true);
    expect(changed).toHaveBeenCalled();
    expect(await service.revoked(AMIGOS)).toBe(true);
    expect(await service.revoked('https://unknown.example')).toBe(false);
  });

  it('passes devicesUpdated on for joined servers only, and learns key ids from a token', async () => {
    const { servers, service, changed, registry, seed } = await twoServers();
    service.updated('https://unknown.example');
    expect(changed).not.toHaveBeenCalled();
    service.updated(AMIGOS);
    expect(changed).toHaveBeenCalledTimes(1);
    await service.learnKeyId(GAMES, 'not-a-token');
    expect(registry.get(GAMES)?.keyId).toBeUndefined();
    const token = servers[1].devices.issue(memberPublicKey(seed, servers[1].fingerprint));
    await service.learnKeyId(GAMES, token);
    expect(registry.get(GAMES)?.keyId).toBe(1);
  });
});

describe('DeviceService and siblings', () => {
  async function withLaptop() {
    const servers = [new FakeServer(AMIGOS), new FakeServer(GAMES)] as const;
    return { servers, ...(await deviceServiceFor(servers, { withLaptop: true })) };
  }

  it('lists a sibling by its key ids: enrolled on one server, not told on the other', async () => {
    const { servers, service } = await withLaptop();
    const { devices } = await service.list();
    expect(devices).toHaveLength(2);
    expect(devices[1]).toMatchObject({ known: true, current: false, label: 'Laptop', linkedAt: 7 });
    expect(standings(devices[1])).toEqual([
      [servers[0].name, 'enrolled'],
      [servers[1].name, 'notTold'],
    ]);
  });

  it('revokes a sibling where it is enrolled, naming it, and queues it when unreachable', async () => {
    const { servers, service, asked, changed, queue, laptop } = await withLaptop();
    const sibling = (await service.list()).devices[1];
    servers[0].answers.devices = async (normal) =>
      normal.status === 204 ? Promise.reject(new Error('dropped')) : normal;
    changed.mockClear();
    const action = await service.revoke(sibling?.ref ?? '');
    expect(asked).toEqual([
      { action: 'revokeDevice', device: 'Laptop', current: false, servers: [servers[0].name] },
    ]);
    expect(outcomes(action)).toEqual([[AMIGOS, 'pending']]);
    expect(queue.list()).toMatchObject([
      { origin: AMIGOS, label: 'Laptop', deviceId: laptop?.deviceId, self: false },
    ]);
    expect(changed).toHaveBeenCalled();
  });

  it('renames a sibling on its servers and in the directory', async () => {
    const { servers, service, directory, laptop, changed } = await withLaptop();
    const sibling = (await service.list()).devices[1];
    changed.mockClear();
    const action = await service.rename(sibling?.ref ?? '', 'Old laptop');
    expect(outcomes(action)).toEqual([[AMIGOS, 'done']]);
    expect(directory.find(laptop?.deviceId ?? '')?.label).toBe('Old laptop');
    expect(directory.self.label).toBeNull();
    expect(sent(servers[1], 'PATCH')).toEqual([]);
    expect(changed).toHaveBeenCalled();
  });

  it('tells the siblings of a device renamed or revoked here, and survives failing to', async () => {
    const { service, laptop } = await withLaptop();
    const hooks = {
      renamed: vi.fn(() => Promise.resolve()),
      revoked: vi.fn(() => Promise.resolve()),
    };
    service.observe(hooks);
    const sibling = (await service.list()).devices[1];
    await service.rename(sibling?.ref ?? '', 'Old laptop');
    expect(hooks.renamed).toHaveBeenCalledWith(laptop?.deviceId, 'Old laptop');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    hooks.revoked.mockRejectedValue(new Error('offline'));
    expect(await service.revoke(sibling?.ref ?? '')).toMatchObject({ outcome: 'done' });
    expect(hooks.revoked).toHaveBeenCalledWith(laptop?.deviceId);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('tells nobody of a revocation no server took', async () => {
    const { servers, service } = await withLaptop();
    const hooks = { renamed: vi.fn(), revoked: vi.fn(() => Promise.resolve()) };
    service.observe(hooks);
    servers[0].answers.devices = async (normal) =>
      normal.status === 204 ? { status: 403, body: { error: 'forbidden', message: '' } } : normal;
    const sibling = (await service.list()).devices[1];
    await service.revoke(sibling?.ref ?? '');
    expect(hooks.revoked).not.toHaveBeenCalled();
  });
});

describe('DeviceService, more outcomes', () => {
  it('renames nothing when the person declines', async () => {
    const { servers, service, confirm, directory } = await twoServers();
    const [me] = (await service.list()).devices;
    confirm.answer = false;
    expect(await service.rename(me?.ref ?? '', 'Desk')).toEqual({ outcome: 'declined' });
    expect(sent(servers[0], 'PATCH')).toEqual([]);
    expect(directory.self.label).toBeNull();
  });

  it('names a device the server lists by its label there, and renames it there only', async () => {
    const { servers, service, asked, directory, enrollOther } = await twoServers();
    enrollOther(servers[0]);
    const other = (await service.list()).devices[1];
    await service.rename(other?.ref ?? '', 'Phone');
    const renamed = (await service.list()).devices[1];
    expect(renamed?.label).toBe('Phone');
    await service.revoke(renamed?.ref ?? '');
    expect(asked.map((question) => ('device' in question ? question.device : undefined))).toEqual([
      null,
      'Phone',
    ]);
    expect(directory.self.label).toBeNull();
  });

  it('signs out nowhere it is already signed out, and says so', async () => {
    const { servers, service, registry, confirm, changed } = await twoServers();
    await registry.patch(AMIGOS, { signedOut: true });
    {
      const [me] = (await service.list()).devices;
      confirm.answer = false;
      expect(await service.revoke(me?.ref ?? '')).toEqual({ outcome: 'declined' });
    }
    await registry.patch(GAMES, { signedOut: true });
    expect(await service.signOut()).toEqual({ outcome: 'invalid' });
    expect(sent(servers[0], 'DELETE')).toEqual([]);
    expect(changed).not.toHaveBeenCalled();
  });
});
