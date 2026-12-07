// A second release partycast-server, for tests about more than one community: the binary
// the script built, on another loopback port, with a data directory of its own that is
// removed when it stops. It can also be halted and started again on the same address and
// data, as a host does for maintenance. Only `PARTYCAST_E2E_SERVER_BIN` is read from the
// script; the second server gets its configuration from this file, never the first one's.

import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface SecondServer {
  readonly origin: string;
  /** A web invitation link to it. */
  invite(role: 'owner' | 'member', uses?: number): string;
  /** Stops it and keeps its data; resolves once it no longer answers. */
  halt(): Promise<void>;
  /** Starts it again after `halt`, on the same address and data; resolves once healthy. */
  resume(): Promise<void>;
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
  let child = await serve(env, origin);
  return {
    origin,
    invite: (role, uses) => {
      const args = ['invite', 'create', '--role', role, ...(uses ? ['--uses', String(uses)] : [])];
      const output = execFileSync(binary(), args, { env, encoding: 'utf8' });
      return output.trim().split('\n').at(-1) ?? '';
    },
    halt: () => halt(child, origin),
    resume: async () => {
      child = await serve(env, origin);
    },
    stop: async () => {
      await halt(child, origin);
      await rm(data, { recursive: true, force: true });
    },
  };
}

/**
 * Starts the server and waits until it answers. A server halted a moment ago may still
 * hold its port, which a moment later is free: the start is tried again then.
 */
async function serve(env: NodeJS.ProcessEnv, origin: string): Promise<ChildProcess> {
  for (let tries = 1; ; tries += 1) {
    const child = spawn(binary(), ['serve'], { env, stdio: 'ignore' });
    const exited = ended(child);
    let gone = false;
    void exited.then(() => {
      gone = true;
    });
    await until(async () => gone || (await healthy(origin)));
    if (!gone) {
      return child;
    }
    if (tries === 3) {
      throw new Error('the second server exited on starting, three times');
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

/**
 * Stops `child` and waits until its process has ended, so its port and data are free. It
 * closes realtime connections first and gives clients 3 seconds; one that takes far longer
 * is killed.
 */
async function halt(child: ChildProcess, origin: string): Promise<void> {
  const exited = ended(child);
  child.kill('SIGTERM');
  const stuck = setTimeout(() => child.kill('SIGKILL'), 20_000);
  await exited;
  clearTimeout(stuck);
  await until(async () => !(await healthy(origin)));
}

function ended(child: ChildProcess): Promise<void> {
  return child.exitCode !== null || child.signalCode !== null
    ? Promise.resolve()
    : new Promise((resolve) => child.once('exit', () => resolve()));
}

function withoutPartycast(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !key.startsWith('PARTYCAST_')));
}

/**
 * The Fetch standard's one bad port from 10000 to 30000: Node's fetch and Chromium refuse
 * to connect to it, so neither this file nor the app could reach a server there (#83).
 */
const BAD_PORT = 10_080;

/**
 * A loopback port from 10000 to 30000 that nothing listens on and that fetch may reach,
 * as the scripts pick one (scripts/lib/release-server.sh).
 */
async function freePort(): Promise<number> {
  for (let tries = 0; tries < 50; tries += 1) {
    const port = 10_000 + Math.floor(Math.random() * 20_000);
    if (port === BAD_PORT) {
      continue;
    }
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
