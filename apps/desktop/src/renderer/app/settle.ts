// Bridge calls return failures as values, but the IPC itself can still reject (for
// example while the app quits). This turns a rejection into an `unexpected` failure.

import type { Result } from '../../shared/servers';

export async function settle<T>(call: Promise<Result<T>>, action: string): Promise<Result<T>> {
  try {
    return await call;
  } catch (error) {
    console.error(`Could not ${action}`, error);
    return { ok: false, reason: 'unexpected' };
  }
}
