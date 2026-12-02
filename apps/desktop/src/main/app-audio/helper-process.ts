// The capture helper as a child process (helper-run.ts's `HelperChild`): its output read
// as raw bytes, its errors kept out of the app's log, its window hidden. Tested against a
// fake helper executable.

import { spawn } from 'node:child_process';

import type { HelperChild } from './helper-run';

/** Starts `command` with `args`; a command that cannot start counts as exited. */
export function spawnHelper(command: string, args: readonly string[]): HelperChild {
  const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  let exited = false;
  const exitListeners: (() => void)[] = [];
  const exit = () => {
    if (!exited) {
      exited = true;
      for (const listener of exitListeners.splice(0)) {
        listener();
      }
    }
  };
  // `close`, not `exit`: only then has everything it wrote been read.
  child.once('close', exit);
  child.once('error', (error) => {
    console.error('The capture helper could not run', error);
    exit();
  });
  // Writing to a helper that already exited is no error of the app's.
  child.stdin.on('error', () => undefined);
  return {
    onOutput: (listener) => child.stdout.on('data', (chunk: Buffer) => listener(chunk)),
    onExit: (listener) => (exited ? listener() : exitListeners.push(listener)),
    closeInput: () => child.stdin.end(),
    kill: () => child.kill(),
  };
}
