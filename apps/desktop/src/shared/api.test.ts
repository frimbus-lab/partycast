import type { ClientStatus } from '@partycast/protocol';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';

import { type AppEvent, type AppEventPayload, contract, type DesktopApi } from './api';
import { type PagePort, pageApi } from './bridge-page';
import type { Result, ServerSession } from './servers';

/** The main process as the page reaches it: `answers` by channel, and events it sends. */
function fakeMain(answers: Readonly<Record<string, unknown>> = {}) {
  const listening = new Map<string, (event: unknown, ...payload: unknown[]) => void>();
  const invoke = vi.fn((channel: string, ..._args: unknown[]) => Promise.resolve(answers[channel]));
  const port: PagePort = { invoke, on: (channel, listener) => listening.set(channel, listener) };
  return {
    api: pageApi(contract, port),
    invoke,
    send: (channel: AppEvent, ...payload: unknown[]) => listening.get(channel)?.({}, ...payload),
  };
}

describe("the app's bridge contract", () => {
  it('builds `window.partycast`, with a channel named after each call', async () => {
    const { api, invoke } = fakeMain({ 'servers:copyWatchLink': { ok: true, value: null } });
    expect(Object.keys(api)).toEqual(Object.keys(contract));
    const copied = await api.servers.copyWatchLink('https://party.example', 'a link');
    expect(copied).toEqual({ ok: true, value: null });
    expect(invoke).toHaveBeenCalledExactlyOnceWith(
      'servers:copyWatchLink',
      'https://party.example',
      'a link',
    );
  });

  it('keeps the types the page is offered', () => {
    type Api = DesktopApi;
    expectTypeOf<Api['updates']['update']>().toEqualTypeOf<() => Promise<void>>();
    expectTypeOf<Api['servers']['join']>().toEqualTypeOf<
      (link: string, nickname: string) => Promise<Result<ServerSession>>
    >();
    expectTypeOf<Api['profile']['picture']>().toEqualTypeOf<
      (digest?: string) => Promise<Uint8Array | null>
    >();
    expectTypeOf<Api['devices']['onChange']>().toEqualTypeOf<
      (listener: () => void) => () => void
    >();
    expectTypeOf<Api['presence']['onChange']>().toEqualTypeOf<
      (listener: (status: ClientStatus) => void) => () => void
    >();
    expectTypeOf<Api['recovery']['onLink']>().toEqualTypeOf<
      (listener: (handle: string) => void) => () => void
    >();
    expectTypeOf<Api['app']['onBeforeQuit']>().toEqualTypeOf<
      (listener: () => Promise<void>) => () => void
    >();
    expectTypeOf<AppEventPayload<'presence:onChange'>>().toEqualTypeOf<[status: ClientStatus]>();
    expectTypeOf<AppEventPayload<'themes:onChange' | 'servers:onInvitation'>>().toEqualTypeOf<[]>();
  });

  it('allows test hooks only when the main process answers exactly `true`', async () => {
    expect(await fakeMain({ 'app:testHooks': true }).api.app.testHooks()).toBe(true);
    expect(await fakeMain({ 'app:testHooks': 'true' }).api.app.testHooks()).toBe(false);
    expect(await fakeMain().api.app.testHooks()).toBe(false);
  });

  it('reads a presence status the protocol lacks as online', async () => {
    expect(await fakeMain({ 'presence:status': 'idle' }).api.presence.status()).toBe('idle');
    expect(await fakeMain({ 'presence:status': 'away' }).api.presence.status()).toBe('online');
  });

  it('passes on only the events that carry what the main process sends', () => {
    const { api, send } = fakeMain();
    const heard = vi.fn();
    api.presence.onChange((status) => heard('presence', status));
    api.app.onTrayCommand((command) => heard('tray', command));
    api.capture.onAbandoned((reason) => heard('abandoned', reason));
    api.appAudio.onStatus((status) => heard('sound', status));
    api.notifications.onOpen((target) => heard('open', target));
    send('presence:onChange', 'away');
    send('app:onTrayCommand', 'quit');
    send('capture:onAbandoned', 'bored');
    send('appAudio:onStatus', { state: 'paused' });
    send('notifications:onOpen', { origin: 'https://party.example' });
    expect(heard).not.toHaveBeenCalled();
    const target = { origin: 'https://party.example', channelId: 3, messageId: 9 };
    send('presence:onChange', 'idle');
    send('app:onTrayCommand', 'toggleMute');
    send('capture:onAbandoned', 'timeout');
    send('appAudio:onStatus', { state: 'running' });
    send('notifications:onOpen', target);
    expect(heard.mock.calls).toEqual([
      ['presence', 'idle'],
      ['tray', 'toggleMute'],
      ['abandoned', 'timeout'],
      ['sound', { state: 'running' }],
      ['open', target],
    ]);
  });

  it('takes an invitation, a pairing link and a recovery link when each is announced', async () => {
    const { api, invoke, send } = fakeMain({
      'servers:takeInvitation': 'an invitation',
      'linking:takeLink': 'a pairing link',
      'recovery:take': 'a handle',
    });
    const taken = Promise.all([
      new Promise<string>((resolve) => api.servers.onInvitation(resolve)),
      new Promise<string>((resolve) => api.linking.onLink(resolve)),
      new Promise<string>((resolve) => api.recovery.onLink(resolve)),
    ]);
    send('servers:onInvitation');
    send('linking:onLink');
    send('recovery:onLink');
    expect(await taken).toEqual(['an invitation', 'a pairing link', 'a handle']);
    expect(invoke.mock.calls).toEqual([
      ['servers:takeInvitation'],
      ['linking:takeLink'],
      ['recovery:take'],
    ]);
  });
});
