// The page's side of a bridge contract (`bridge-contract.ts`), built by walking it: each
// call invokes its channel, each event keeps its listeners. The preload script hands it
// Electron's `ipcRenderer` and exposes the result as `window.partycast`; the port keeps
// this free of Electron, so it runs in tests.

import {
  type BridgeApi,
  type CallEntry,
  type Contract,
  channelOf,
  type Entry,
  type EventEntry,
  type Group,
} from './bridge-contract';

/** What the page's side needs of `ipcRenderer`. */
export interface PagePort {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>;
  on(channel: string, listener: (event: unknown, ...payload: unknown[]) => void): unknown;
}

type Invoke = (...args: unknown[]) => Promise<unknown>;
type Subscribe<Listener> = (listener: Listener) => () => void;

export function pageApi<C extends Contract>(contract: C, port: PagePort): BridgeApi<C> {
  const api = Object.fromEntries(
    Object.entries(contract).map(([group, entries]) => [
      group,
      Object.fromEntries(
        Object.entries(entries).map(([name, entry]) => [
          name,
          member(port, entry, { entries, group, channel: channelOf(group, name) }),
        ]),
      ),
    ]),
  );
  // The one place the built object is taken for its type; `bridge-page.test.ts` checks it.
  return api as BridgeApi<C>;
}

interface Place {
  readonly entries: Group;
  readonly group: string;
  readonly channel: string;
}

function member(port: PagePort, entry: Entry, { entries, group, channel }: Place): unknown {
  switch (entry.kind) {
    case 'call':
      return invoker(port, channel, entry);
    case 'event':
      return eventListeners(port, channel, entry);
    case 'taking':
      return takingListeners(port, channel, invokerNamed(port, entries, group, entry.call));
    case 'awaited':
      return awaitedListeners(port, channel);
  }
}

/** The one way a call reaches the main process; its answer is checked if the entry says how. */
function invoker(
  port: PagePort,
  channel: string,
  { read }: CallEntry<readonly unknown[], unknown, boolean>,
): Invoke {
  return read
    ? (...args) => port.invoke(channel, ...args).then(read)
    : (...args) => port.invoke(channel, ...args);
}

function invokerNamed(port: PagePort, entries: Group, group: string, name: string): Invoke {
  const entry = entries[name];
  if (entry?.kind !== 'call') {
    throw new Error(`${channelOf(group, name)} is not a call`);
  }
  return invoker(port, channelOf(group, name), entry);
}

/**
 * The one way the page subscribes: keeps the listeners of `channel`, runs `arrived` with
 * them on each event, and returns how to add a listener, which returns how to remove it.
 */
function listenersOn<Listener>(
  port: PagePort,
  channel: string,
  arrived: (listeners: ReadonlySet<Listener>, payload: readonly unknown[]) => void,
): Subscribe<Listener> {
  const listeners = new Set<Listener>();
  port.on(channel, (_event, ...payload) => arrived(listeners, payload));
  return (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
}

/** Each event goes to every listener, unless it carries a value that fails the check. */
function eventListeners(
  port: PagePort,
  channel: string,
  { check }: EventEntry<readonly unknown[]>,
): Subscribe<(...payload: unknown[]) => void> {
  return listenersOn(port, channel, (listeners, payload) => {
    if (check && !check(payload[0])) {
      return;
    }
    for (const listener of listeners) {
      listener(...payload.slice(0, 1));
    }
  });
}

/** Each event takes what waits in the main process, once, and hands it to every listener. */
function takingListeners(
  port: PagePort,
  channel: string,
  take: Invoke,
): Subscribe<(taken: unknown) => void> {
  return listenersOn(port, channel, (listeners) => {
    if (listeners.size === 0) {
      return;
    }
    take().then(
      (taken) => {
        if (taken !== null) {
          for (const listener of listeners) {
            listener(taken);
          }
        }
      },
      (error: unknown) => console.error(`Could not take what ${channel} announced`, error),
    );
  });
}

/** Each event runs every listener; once their promises settle, the main process hears so. */
function awaitedListeners(port: PagePort, channel: string): Subscribe<() => Promise<void>> {
  const answer = async (listeners: ReadonlySet<() => Promise<void>>) => {
    await Promise.allSettled([...listeners].map((listener) => listener()));
    await port.invoke(channel);
  };
  return listenersOn(port, channel, (listeners) => {
    answer(listeners).catch((error: unknown) =>
      console.error(`Could not answer ${channel}`, error),
    );
  });
}
