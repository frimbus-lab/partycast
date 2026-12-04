// A second release partycast-server, for tests about more than one community: the binary
// the script built, on another loopback port, with a data directory of its own that is
// removed when it stops. Only `PARTYCAST_E2E_SERVER_BIN` is read from the script; the
// second server gets its configuration from this file, never the first one's.

import { execFileSync, spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface SecondServer {
  readonly origin: string;
  /** A web invitation link to it. */
  invite(role: 'owner' | 'member', uses?: number): string;
  stop(): Promise<void>;
}

const binary = () => process.env.PARTYCAST_E2E_SERVER_BIN ?? '';

/** Starts the second server, named `name`, and waits until it is healthy. */
export async function startSecondServer(name: string): Promise<SecondServer> {
  const port = await freePort();
  const origin = `http://localhost:${port}`;
  const data = await mkdtemp(join(tmpdir(), 'partycast-e2e-second-'));
  const env = {
    ...withoutPartycast(process.env),
    PARTYCAST_LISTEN: `127.0.0.1:${port}`,
    PARTYCAST_ORIGIN: origin,
    PARTYCAST_DATA_DIR: join(data, 'data'),
    PARTYCAST_SERVER_NAME: name,
    PARTYCAST_UPDATE_CHECK: 'false',
  };
  const child = spawn(binary(), ['serve'], { env, stdio: 'ignore' });
  await until(() => healthy(origin));
  return {
    origin,
    invite: (role, uses) => {
      const args = ['invite', 'create', '--role', role, ...(uses ? ['--uses', String(uses)] : [])];
      const output = execFileSync(binary(), args, { env, encoding: 'utf8' });
      return output.trim().split('\n').at(-1) ?? '';
    },
    stop: async () => {
      child.kill('SIGTERM');
      await until(async () => !(await healthy(origin)));
      await rm(data, { recursive: true, force: true });
    },
  };
}

function withoutPartycast(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !key.startsWith('PARTYCAST_')));
}

/** A loopback port from 10000 to 30000 that nothing listens on, as the scripts pick one. */
async function freePort(): Promise<number> {
  for (let tries = 0; tries < 50; tries += 1) {
    const port = 10_000 + Math.floor(Math.random() * 20_000);
    const taken = await new Promise<boolean>((resolve) => {
      const socket = connect(port, '127.0.0.1');
      socket.once('connect', () => {
        socket.destroy();
        resolve(true);
      });
      socket.once('error', () => resolve(false));
    });
    if (!taken) {
      return port;
    }
  }
  throw new Error('no free loopback port found');
}

async function healthy(origin: string): Promise<boolean> {
  try {
    return (await fetch(`${origin}/healthz`)).ok;
  } catch {
    return false;
  }
}

async function until(check: () => Promise<boolean>): Promise<void> {
  for (let tries = 0; tries < 400; tries += 1) {
    if (await check()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('the second server did not change state within 10 seconds');
}
