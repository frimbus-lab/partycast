import type { WebContents } from 'electron';
import { describe, expect, it, vi } from 'vitest';

import { awaited, type Contract, call, event, taking, windowCall } from '../shared/bridge-contract';
import { answerCalls, type CallEvent, type CallPort, mainWindowSender } from './bridge';

const TRUSTED = 'app://renderer';

const contract = {
  links: {
    open: call<[link: string, label?: string], boolean>(),
    take: call<[], string | null>(),
    resize: windowCall<[width: number]>(),
    onLink: taking('take'),
    onChange: event(),
    onLeaving: awaited(),
  },
  other: { ping: call() },
} satisfies Contract;

/** Handlers for every call of `contract`, each a spy. */
function handlers() {
  return {
    links: {
      open: vi.fn((_link: unknown, _label?: unknown) => true),
      take: vi.fn(() => null),
      resize: vi.fn((_sender: WebContents, _width: unknown) => undefined),
      onLeaving: vi.fn(() => undefined),
    },
    other: { ping: vi.fn(() => undefined) },
  };
}

/** `ipcMain`, as far as answering goes: `ask` plays a frame at `url` invoking a channel. */
function fakeIpc() {
  const answering = new Map<string, Parameters<CallPort['handle']>[1]>();
  const ipc: CallPort = { handle: (channel, listener) => answering.set(channel, listener) };
  const sender = {} as WebContents;
  const ask = (channel: string, url: string | null, ...args: unknown[]) => {
    const event: CallEvent = { sender, senderFrame: url === null ? null : { url } };
    return answering.get(channel)?.(event, ...args);
  };
  return { ipc, sender, ask, channels: () => [...answering.keys()] };
}

describe('answering the calls of a bridge contract', () => {
  it('answers every call and awaited event, and no other event, on its channel', () => {
    const { ipc, channels } = fakeIpc();
    answerCalls(contract, handlers(), { ipc, trustedOrigin: TRUSTED });
    expect(channels()).toEqual([
      'links:open',
      'links:take',
      'links:resize',
      'links:onLeaving',
      'other:ping',
    ]);
  });

  it('gives the handler the arguments as they came, and answers with what it returns', () => {
    const { ipc, ask } = fakeIpc();
    const all = handlers();
    answerCalls(contract, all, { ipc, trustedOrigin: TRUSTED });
    expect(ask('links:open', `${TRUSTED}/index.html`, 7, { not: 'a label' })).toBe(true);
    expect(all.links.open).toHaveBeenCalledExactlyOnceWith(7, { not: 'a label' });
    expect(ask('links:take', `${TRUSTED}/index.html`)).toBeNull();
  });

  it('tells the handler of a window call which window asks', () => {
    const { ipc, ask, sender } = fakeIpc();
    const all = handlers();
    answerCalls(contract, all, { ipc, trustedOrigin: TRUSTED });
    ask('links:resize', `${TRUSTED}/index.html`, 900);
    expect(all.links.resize).toHaveBeenCalledExactlyOnceWith(sender, 900);
    expect(all.links.resize.mock.calls[0]?.[0]).toBe(sender);
  });

  it('runs the handler of an awaited event when the page answers it', () => {
    const { ipc, ask } = fakeIpc();
    const all = handlers();
    answerCalls(contract, all, { ipc, trustedOrigin: TRUSTED });
    ask('links:onLeaving', `${TRUSTED}/index.html`);
    expect(all.links.onLeaving).toHaveBeenCalledExactlyOnceWith();
  });

  it('refuses a frame from another origin, or none, before the handler runs', () => {
    const { ipc, ask } = fakeIpc();
    const all = handlers();
    answerCalls(contract, all, { ipc, trustedOrigin: TRUSTED });
    for (const url of ['https://evil.example/index.html', 'app://renderer.evil/', '', null]) {
      expect(() => ask('links:open', url, 'a link')).toThrow('IPC from an untrusted frame');
      expect(() => ask('links:resize', url, 900)).toThrow('IPC from an untrusted frame');
    }
    expect(all.links.open).not.toHaveBeenCalled();
    expect(all.links.resize).not.toHaveBeenCalled();
  });

  it('calls a handler as a method of its group', () => {
    const { ipc, ask } = fakeIpc();
    const asked: unknown[] = [];
    const other = {
      ping() {
        asked.push(this);
      },
    };
    answerCalls({ other: { ping: call() } }, { other }, { ipc, trustedOrigin: TRUSTED });
    ask('other:ping', `${TRUSTED}/index.html`);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toBe(other);
  });

  it('does not compile, and throws at once, when a call has no handler', () => {
    const { ipc } = fakeIpc();
    const { other } = handlers();
    const { open, take, resize } = handlers().links;
    const port = { ipc, trustedOrigin: TRUSTED };
    expect(() => {
      // @ts-expect-error -- the handler of `links.onLeaving` is missing
      answerCalls(contract, { links: { open, take, resize }, other }, port);
    }).toThrow('No handler for links:onLeaving');
    expect(() => {
      // @ts-expect-error -- the handlers of the group `other` are missing
      answerCalls(contract, { links: handlers().links }, port);
    }).toThrow('No handler for other:ping');
  });

  it('does not compile when a handler has no call, or is given checked arguments', () => {
    const { ipc } = fakeIpc();
    const port = { ipc, trustedOrigin: TRUSTED };
    const { links, other } = handlers();
    const stray = { ...other, pong: () => undefined };
    // @ts-expect-error -- the contract has no `other.pong`
    answerCalls(contract, { links, other: stray }, port);
    // @ts-expect-error -- `links.onChange` is an event, which the page does not answer
    answerCalls(contract, { links: { ...links, onChange: () => undefined }, other }, port);
    // @ts-expect-error -- the contract has no group `more`
    answerCalls(contract, { links, other, more: {} }, port);
    const trusting = { ...links, open: (link: string) => link.length > 0 };
    // @ts-expect-error -- a handler must take its arguments as `unknown`
    answerCalls(contract, { links: trusting, other }, port);
    expect(() => answerCalls(contract, { links, other }, port)).not.toThrow();
  });
});

describe('sending the main window its events', () => {
  it('sends the event and what it carries to the window there is now', () => {
    const send = vi.fn();
    let window: { webContents: { send: typeof send } } | undefined;
    const toMainWindow = mainWindowSender(() => window);
    toMainWindow('devices:onChange');
    expect(send).not.toHaveBeenCalled();
    window = { webContents: { send } };
    toMainWindow('devices:onChange');
    toMainWindow('presence:onChange', 'idle');
    expect(send.mock.calls).toEqual([['devices:onChange'], ['presence:onChange', 'idle']]);
  });

  it('does not compile for a call, an unknown event, or a payload of another type', () => {
    const toMainWindow = mainWindowSender(() => undefined);
    // @ts-expect-error -- a call is not an event
    toMainWindow('devices:list');
    // @ts-expect-error -- no such event
    toMainWindow('devices:onRename');
    // @ts-expect-error -- presence is `online` or `idle`
    toMainWindow('presence:onChange', 'away');
    // @ts-expect-error -- the event carries a status
    toMainWindow('presence:onChange');
    // @ts-expect-error -- the event carries nothing
    toMainWindow('devices:onChange', 'now');
    expect(toMainWindow('app:onResume')).toBeUndefined();
  });
});
