// The main process's side of a bridge contract (shared/bridge-contract.ts): answering its
// calls, and sending its events to the app's main window. The renderer is untrusted
// (ADR 0008): a call is answered only for a frame loaded from the trusted origin, and its
// handler gets every argument as `unknown`. `ipc.ts` gives this Electron's `ipcMain`; the
// port keeps it free of Electron, so it runs in tests.

import type { WebContents } from 'electron';

import type { AppEvent, AppEventPayload } from '../shared/api';
import { type Contract, channelOf, type HandlersOf } from '../shared/bridge-contract';
import { originOf } from './policy';

/** A handler for every call of the contract `C`, grouped as it is. */
export type ContractHandlers<C> = { readonly [Name in keyof C]: HandlersOf<C[Name], WebContents> };

/** `never` for each handler of `H` the contract has no call for, so a stray one is an error. */
type NoStrays<C, H> = {
  readonly [Name in keyof H]: Name extends keyof C
    ? { readonly [Stray in Exclude<keyof H[Name], keyof HandlersOf<C[Name]>>]: never }
    : never;
};

/** What a call arrives with: the window that asks, and the frame in it. */
export interface CallEvent {
  readonly sender: WebContents;
  readonly senderFrame: { readonly url: string } | null;
}

/** What answering calls needs of `ipcMain`. */
export interface CallPort {
  handle(channel: string, listener: (event: CallEvent, ...args: unknown[]) => unknown): void;
}

type Answer = (...args: unknown[]) => unknown;

/**
 * Answers every call of `contract` with its handler, but only from frames loaded from
 * `trustedOrigin`. It does not compile unless `handlers` has exactly one handler for each
 * call, and it throws at once if one is missing all the same.
 */
export function answerCalls<C extends Contract, H extends ContractHandlers<C>>(
  contract: C,
  handlers: H & NoStrays<C, H>,
  { ipc, trustedOrigin }: { readonly ipc: CallPort; readonly trustedOrigin: string },
): void {
  for (const [group, entries] of Object.entries(contract)) {
    for (const [name, entry] of Object.entries(entries)) {
      if (entry.kind === 'call' || entry.kind === 'awaited') {
        const answer = handlerOf(handlers, group, name);
        const fromWindow = entry.kind === 'call' && entry.fromWindow;
        ipc.handle(channelOf(group, name), (event, ...args) => {
          assertTrusted(event, trustedOrigin);
          return fromWindow ? answer(event.sender, ...args) : answer(...args);
        });
      }
    }
  }
}

function handlerOf(handlers: object, group: string, name: string): Answer {
  const owner: unknown = Reflect.get(handlers, group);
  const handler: unknown =
    typeof owner === 'object' && owner !== null ? Reflect.get(owner, name) : undefined;
  if (typeof handler !== 'function') {
    throw new Error(`No handler for ${channelOf(group, name)}`);
  }
  return (...args) => Reflect.apply(handler, owner, args);
}

function assertTrusted(event: CallEvent, trustedOrigin: string): void {
  const url = event.senderFrame?.url;
  if (!url || originOf(url) !== trustedOrigin) {
    throw new Error('IPC from an untrusted frame');
  }
}

/**
 * Sends the main window one of the contract's events, with what it carries. Only the main
 * window's preload script listens to them, so no other window is sent any.
 */
export type ToMainWindow = <Channel extends AppEvent>(
  channel: Channel,
  ...payload: AppEventPayload<Channel>
) => void;

interface EventWindow {
  readonly webContents: { send(channel: string, ...args: unknown[]): void };
}

/** A sender to the window `mainWindow` answers with; while there is none, nothing is sent. */
export function mainWindowSender(mainWindow: () => EventWindow | undefined): ToMainWindow {
  return (channel, ...payload) => mainWindow()?.webContents.send(channel, ...payload);
}
