// The main process's warnings and errors, also kept in `main.log` in the logs folder,
// which Settings > Advanced opens, so a person can attach it to a bug report. Lines are
// appended in order; past a size limit the log moves to `main.old.log` and starts over.
// Nothing logged here may carry secrets (AGENTS.md); key material is redacted at its
// source.

import { appendFile, mkdir, rename, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { format } from 'node:util';

export interface LogFile {
  readonly file: string;
  readonly maxBytes: number;
  readonly now: () => Date;
}

export const MAIN_LOG = 'main.log';
export const OLD_LOG = 'main.old.log';

type Writer = Pick<Console, 'warn' | 'error'>;

/** Makes `target.warn` and `target.error` also append to the log; resolves each write. */
export function teeToLog(target: Writer, log: LogFile): () => Promise<void> {
  let queue = Promise.resolve();
  for (const level of ['warn', 'error'] as const) {
    const original = target[level].bind(target);
    target[level] = (...args: unknown[]) => {
      original(...args);
      const line = `${log.now().toISOString()} ${level.toUpperCase()} ${format(...args)}\n`;
      queue = queue.then(() => append(log, line)).catch(() => undefined);
    };
  }
  return () => queue;
}

async function append(log: LogFile, line: string): Promise<void> {
  const directory = dirname(log.file);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const size = await stat(log.file).then(
    (info) => info.size,
    () => 0,
  );
  if (size + Buffer.byteLength(line) > log.maxBytes && size > 0) {
    await rename(log.file, join(directory, OLD_LOG));
  }
  await appendFile(log.file, line, { mode: 0o600 });
}
