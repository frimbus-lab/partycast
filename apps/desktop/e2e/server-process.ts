// The release partycast-server that scripts/desktop-server-e2e.sh started, as a process a
// test may kill and start again on the same port and data, to model a crash and a restart.

import { type ChildProcess, spawn } from 'node:child_process';
import { openSync } from 'node:fs';

const env = process.env;

/** Whether the script passed what a restart needs. */
export const restartable = Boolean(
  env.PARTYCAST_E2E_SERVER_PID && env.PARTYCAST_E2E_SERVER_BIN && env.PARTYCAST_ORIGIN,
);

let child: ChildProcess | undefined;

/** Kills the server at once, as a crash would: no close frames, connections just drop. */
export async function crash(): Promise<void> {
  if (child) {
    child.kill('SIGKILL');
    child = undefined;
  } else {
    process.kill(Number(env.PARTYCAST_E2E_SERVER_PID), 'SIGKILL');
  }
  await until(async () => !(await healthy()));
}

/** Starts the server again on the same address and data, and waits until it is healthy. */
export async function restart(): Promise<void> {
  // The server reads every PARTYCAST_* variable as configuration; the test's own are not.
  const serverEnv = Object.fromEntries(
    Object.entries(env).filter(([name]) => !name.startsWith('PARTYCAST_E2E_')),
  );
  const log = env.PARTYCAST_E2E_SERVER_LOG ? openSync(env.PARTYCAST_E2E_SERVER_LOG, 'a') : 'ignore';
  child = spawn(env.PARTYCAST_E2E_SERVER_BIN ?? '', ['serve'], {
    env: serverEnv,
    stdio: ['ignore', log, log],
  });
  await until(healthy);
}

/** Stops a server this module started, so it does not outlive the test file. */
export function stopRestarted(): void {
  child?.kill('SIGTERM');
  child = undefined;
}

async function healthy(): Promise<boolean> {
  try {
    return (await fetch(`${env.PARTYCAST_ORIGIN}/healthz`)).ok;
  } catch {
    return false;
  }
}

async function until(check: () => Promise<boolean>): Promise<void> {
  for (let tries = 0; tries < 200; tries += 1) {
    if (await check()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('the server did not change state within 5 seconds');
}
