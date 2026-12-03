// The release partycast-server that scripts/desktop-server-e2e.sh or
// scripts/desktop-voice-e2e.sh started, as a process a test may kill and start again on the
// same port and data, to model a crash and a restart; or start afresh with no data, so each
// attempt at a test begins on a server of its own; and that makes invitations with its own
// command line. The file `PARTYCAST_E2E_SERVER_PIDFILE` names the server running now, so the
// script stops whichever one is running when it ends.

import { execFileSync, spawn } from 'node:child_process';
import { existsSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';

const env = process.env;

/** Whether the script passed what a restart needs. */
export const restartable = Boolean(
  env.PARTYCAST_E2E_SERVER_PIDFILE && env.PARTYCAST_E2E_SERVER_BIN && env.PARTYCAST_ORIGIN,
);

/** The server's own environment: it reads every PARTYCAST_* variable as configuration. */
const serverEnv = () =>
  Object.fromEntries(Object.entries(env).filter(([name]) => !name.startsWith('PARTYCAST_E2E_')));

const pidFile = () => env.PARTYCAST_E2E_SERVER_PIDFILE ?? '';
const dataDir = () => env.PARTYCAST_DATA_DIR ?? '';

/** Kills the server at once, as a crash would: no close frames, connections just drop. */
export async function crash(): Promise<void> {
  const pid = Number(readFileSync(pidFile(), 'utf8'));
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // Already gone.
  }
  await until(async () => !(await healthy()));
}

/** Starts the server again on the same address and data, and waits until it is healthy. */
export async function restart(): Promise<void> {
  for (let tries = 1; ; tries += 1) {
    const log = env.PARTYCAST_E2E_SERVER_LOG
      ? openSync(env.PARTYCAST_E2E_SERVER_LOG, 'a')
      : 'ignore';
    // Detached, so it outlives the Playwright worker that started it: the script stops it.
    const child = spawn(env.PARTYCAST_E2E_SERVER_BIN ?? '', ['serve'], {
      env: serverEnv(),
      stdio: ['ignore', log, log],
      detached: true,
    });
    child.unref();
    writeFileSync(pidFile(), String(child.pid));
    let exited = false;
    child.once('exit', () => {
      exited = true;
    });
    try {
      await until(async () => exited || (await healthy()));
    } catch (error) {
      child.kill('SIGKILL');
      throw error;
    }
    if (!exited) {
      return;
    }
    // The port of the server just killed may not be free yet: a moment later it is.
    if (tries === 3) {
      throw new Error('the server exited on starting, three times; see its log');
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

/**
 * Makes sure this attempt at a test starts on a server nothing has used: the first attempt
 * on a server takes it as it is; a later one, such as a retry, kills it and starts it again
 * with no data. A new data directory is a new server identity, so even the LiveKit rooms
 * are new (their names carry the server's fingerprint).
 */
export async function freshServer(): Promise<void> {
  const marker = join(dataDir(), 'e2e-attempt-started');
  if (existsSync(marker)) {
    await crash();
    await rm(dataDir(), { recursive: true, force: true });
    await restart();
  }
  writeFileSync(marker, '');
}

/** An invitation to the server, made with its command line: a web invitation link. */
export function invite(role: 'owner' | 'admin' | 'moderator' | 'member', uses?: number): string {
  const args = ['invite', 'create', '--role', role, ...(uses ? ['--uses', String(uses)] : [])];
  const output = execFileSync(env.PARTYCAST_E2E_SERVER_BIN ?? '', args, {
    env: serverEnv(),
    encoding: 'utf8',
  });
  return output.trim().split('\n').at(-1) ?? '';
}

/**
 * A recovery link for member `member`, made by the host with the server's command line
 * (chat.md §12): the web link it prints.
 */
export function hostRecoveryLink(member: number): string {
  const args = ['recovery-link', 'create', '--member', String(member)];
  const output = execFileSync(env.PARTYCAST_E2E_SERVER_BIN ?? '', args, {
    env: serverEnv(),
    encoding: 'utf8',
  });
  return output.trim().split('\n').at(-1) ?? '';
}

async function healthy(): Promise<boolean> {
  try {
    return (await fetch(`${env.PARTYCAST_ORIGIN}/healthz`)).ok;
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
  throw new Error('the server did not change state within 10 seconds');
}
