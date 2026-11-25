// Reconnect delays: exponential, capped, with "equal jitter" (half fixed, half random),
// so clients that lost the same server do not all come back in the same instant.

export const BACKOFF_BASE_MS = 1_000;
export const BACKOFF_CAP_MS = 30_000;

/** The delay before reconnect attempt `attempt` (0 is the first), given `random` in [0, 1). */
export function backoffDelay(attempt: number, random: number): number {
  const ceiling = Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** Math.min(attempt, 16));
  return Math.round(ceiling / 2 + (ceiling / 2) * random);
}
