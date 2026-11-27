// Reconnect delays: exponential and capped, with "full jitter" (a uniform delay up to the
// ceiling), so clients that lost the same server spread out instead of coming back in
// waves. A small floor keeps a run of instant failures from spinning.

export const BACKOFF_BASE_MS = 1_000;
export const BACKOFF_CAP_MS = 30_000;
export const BACKOFF_FLOOR_MS = 250;

/** The delay before reconnect attempt `attempt` (0 is the first), given `random` in [0, 1). */
export function backoffDelay(attempt: number, random: number): number {
  const ceiling = Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** Math.min(attempt, 16));
  return Math.max(BACKOFF_FLOOR_MS, Math.round(ceiling * random));
}
