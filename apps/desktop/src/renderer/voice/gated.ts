// Room events that stop counting once their room is no longer the session's: each join
// and leave starts a new generation, and a room's late events must change nothing.

type Handler = (...args: never[]) => unknown;

/** `events`, each doing nothing once `current` is false. */
export function gated<T extends { [K in keyof T]: Handler }>(current: () => boolean, events: T): T {
  const entries = Object.entries<Handler>(events).map(([name, handler]) => [
    name,
    (...args: never[]) => (current() ? handler(...args) : undefined),
  ]);
  return Object.fromEntries(entries) as T;
}
