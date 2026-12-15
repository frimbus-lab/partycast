import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FakeServer } from '../test-support/fake-server';
import { deviceSigner } from '../test-support/servers';
import { ScriptedConfirmations } from '../test-support/service';
import { NetworkAllowlist } from './allowlist';
import { formatInvitation } from './invitation';
import { openServers } from './setup';

const ORIGIN = 'http://localhost:8480';
let profile: string;

beforeEach(async () => {
  profile = await mkdtemp(join(tmpdir(), 'partycast-profile-'));
});

afterEach(async () => {
  await rm(profile, { recursive: true, force: true });
});

const options = (allowlist: NetworkAllowlist, network?: FakeServer) => ({
  profile,
  sign: deviceSigner(),
  allowlist,
  confirm: new ScriptedConfirmations(),
  openedByUser: () => false,
  ...(network && { network }),
});

describe('openServers', () => {
  it('keeps joined servers in the profile and allows them again on the next start', async () => {
    const server = new FakeServer(ORIGIN);
    const sign = deviceSigner();
    const first = new NetworkAllowlist([]);
    const service = await openServers({ ...options(first, server), sign });
    const link = formatInvitation({
      origin: ORIGIN,
      code: 'welcome',
      fingerprint: server.fingerprint,
    });
    expect(await service.join(link, 'Ana')).toMatchObject({ ok: true });
    expect(first.allows(`${ORIGIN}/api/v1/me`)).toBe(true);

    const second = new NetworkAllowlist([]);
    const restarted = await openServers({ ...options(second, server), sign });
    expect(restarted.list()).toMatchObject([{ origin: ORIGIN, name: server.name }]);
    expect(second.allows('ws://localhost:8480/api/v1/realtime')).toBe(true);
    expect(await restarted.signIn(ORIGIN)).toMatchObject({ ok: true });
  });

  it('moves an unrecognized registry aside and starts with no servers', async () => {
    const file = join(profile, 'servers.json');
    await writeFile(file, '{"version":2}');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const service = await openServers(options(new NetworkAllowlist([])));
    expect(service.list()).toEqual([]);
    const [aside, ...others] = await readdir(profile);
    expect(others).toEqual([]);
    expect(aside).toMatch(/^servers\.json\.corrupt-\d+$/);
    expect(await readFile(join(profile, aside ?? ''), 'utf8')).toBe('{"version":2}');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Unrecognized server registry file'));
  });

  it('stops when the registry cannot be read at all', async () => {
    const file = join(profile, 'servers.json');
    await mkdir(file);
    const opened = openServers(options(new NetworkAllowlist([])));
    await expect(opened).rejects.toThrow(`Could not load the server registry ${file}`);
    expect(await readdir(profile)).toEqual(['servers.json']);
  });
});
