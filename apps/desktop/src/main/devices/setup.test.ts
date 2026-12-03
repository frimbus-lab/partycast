import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { siblingPublicKeys } from '@partycast/identity';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { proveStepUp, signMemberContext } from '../member-keys';
import { ServerRegistry } from '../servers/registry';
import { FakeServer } from '../test-support/fake-server';
import { MemoryStorage } from '../test-support/servers';
import { openDevices } from './setup';

let profile: string;

beforeEach(async () => {
  profile = await mkdtemp(join(tmpdir(), 'partycast-devices-'));
});

afterEach(async () => {
  await rm(profile, { recursive: true, force: true });
});

async function open() {
  const seed = new Uint8Array(32).fill(7);
  const registry = await ServerRegistry.load(new MemoryStorage());
  const opened = await openDevices({
    profile,
    identity: {
      siblings: siblingPublicKeys(seed),
      signAuth: (context) => signMemberContext(seed, context),
      proveStepUp: (context, stepUp) => proveStepUp(seed, context, stepUp),
    },
    registry,
    confirm: () => Promise.resolve(false),
    forget: () => Promise.resolve(),
    changed: vi.fn(),
    network: new FakeServer('https://amigos.example.com'),
  });
  opened.queue.stop();
  return { ...opened, seed };
}

describe('openDevices', () => {
  it('keeps the directory in a private file in the profile', async () => {
    const { service, seed } = await open();
    const { devices } = await service.list();
    expect(devices).toHaveLength(1);
    const text = await readFile(join(profile, 'devices.json'), 'utf8');
    expect(JSON.parse(text)).toMatchObject({ version: 1, self: siblingPublicKeys(seed) });
    if (process.platform !== 'win32') {
      expect((await stat(join(profile, 'devices.json'))).mode & 0o777).toBe(0o600);
    }
  });

  it('moves a damaged directory and queue aside, and keeps going', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await writeFile(join(profile, 'devices.json'), '{');
    await writeFile(join(profile, 'revocations.json'), '{');
    const { queue } = await open();
    expect(queue.list()).toEqual([]);
    const files = await readdir(profile);
    expect(files.filter((name) => name.includes('.corrupt-'))).toHaveLength(2);
    expect(files).toContain('devices.json');
  });
});
