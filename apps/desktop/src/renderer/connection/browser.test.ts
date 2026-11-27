import { describe, expect, it, vi } from 'vitest';

import { fakeBridge } from '../test-support/bridge';
import { browserClock, browserNetwork, browserPorts, openBrowserSocket } from './browser';
import type { Wake } from './realtime-status';

class StubWebSocket extends EventTarget {
  static last: StubWebSocket | undefined;
  readonly sent: string[] = [];
  closed: [number, string] | undefined;

  constructor(readonly url: string) {
    super();
    StubWebSocket.last = this;
  }

  send(text: string) {
    this.sent.push(text);
  }

  close(code: number, reason: string) {
    this.closed = [code, reason];
  }
}

describe('openBrowserSocket', () => {
  it('reports open, text messages and close, and passes sends and closes through', () => {
    vi.stubGlobal('WebSocket', StubWebSocket);
    const events = { open: vi.fn(), message: vi.fn(), close: vi.fn() };
    const socket = openBrowserSocket('wss://amigos.example.com/api/v1/realtime', events);
    const stub = StubWebSocket.last as StubWebSocket;
    stub.dispatchEvent(new Event('open'));
    stub.dispatchEvent(new MessageEvent('message', { data: '{"type":"ready"}' }));
    stub.dispatchEvent(new MessageEvent('message', { data: new ArrayBuffer(2) }));
    stub.dispatchEvent(new CloseEvent('close', { code: 4001 }));
    socket.send('hello');
    socket.close(1000, 'bye');
    expect(events.open).toHaveBeenCalledOnce();
    expect(events.message).toHaveBeenCalledExactlyOnceWith('{"type":"ready"}');
    expect(events.close).toHaveBeenCalledExactlyOnceWith(4001);
    expect(stub.sent).toEqual(['hello']);
    expect(stub.closed).toEqual([1000, 'bye']);
  });
});

describe('browserPorts', () => {
  it('wires fetch, timers and the bridge', async () => {
    const fetch = vi.fn(() => Promise.resolve(new Response('[]')));
    vi.stubGlobal('fetch', fetch);
    const bridge = fakeBridge();
    bridge.servers.signIn.mockResolvedValue({ ok: false, reason: 'not_joined' });
    const ports = browserPorts(bridge);
    await ports.fetch('https://amigos.example.com/api/v1/me', { method: 'GET', headers: {} });
    expect(fetch).toHaveBeenCalledOnce();
    expect(await ports.signIn('https://amigos.example.com')).toEqual({
      ok: false,
      reason: 'not_joined',
    });
    expect(bridge.servers.signIn).toHaveBeenCalledWith('https://amigos.example.com');
    bridge.servers.probe.mockResolvedValue({ ok: false, reason: 'server_down' });
    expect(await ports.probe('https://amigos.example.com')).toEqual({
      ok: false,
      reason: 'server_down',
    });
    const callback = vi.fn();
    vi.useFakeTimers();
    try {
      const handle = browserClock.setTimeout(callback, 10);
      browserClock.clearTimeout(handle);
      browserClock.setTimeout(callback, 20);
      vi.advanceTimersByTime(20);
      expect(callback).toHaveBeenCalledOnce();
      expect(browserClock.now()).toBe(Date.now());
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('browserNetwork', () => {
  it('reports online, offline, focus and wake until unsubscribed', () => {
    const bridge = fakeBridge();
    const network = browserNetwork(bridge);
    const wakes: Wake[] = [];
    const stop = network.onWake((reason) => wakes.push(reason));
    for (const type of ['online', 'offline', 'focus']) {
      window.dispatchEvent(new Event(type));
    }
    bridge.resume();
    stop();
    window.dispatchEvent(new Event('online'));
    bridge.resume();
    expect(wakes).toEqual(['online', 'offline', 'focus', 'resume']);
    expect(network.online()).toBe(navigator.onLine);
  });
});
