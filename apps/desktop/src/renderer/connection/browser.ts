// Adapters from the browser's own `fetch`, `WebSocket`, timers and the preload bridge to
// the connection ports. The composition root (App) builds these once.

import type { DesktopApi } from '../../shared/api';
import type { Clock, ConnectionPorts, NetworkSignals, OpenSocket } from './ports';
import type { Wake } from './realtime-status';
import { xhrUpload } from './upload';

export const browserClock: Clock = {
  now: () => Date.now(),
  monotonic: () => performance.now(),
  setTimeout: (callback, ms) => window.setTimeout(callback, ms),
  clearTimeout: (handle) => window.clearTimeout(handle),
};

/** A WebSocket reporting each event once; a socket that fails to open closes with 1006. */
export const openBrowserSocket: OpenSocket = (url, events) => {
  const socket = new WebSocket(url);
  socket.addEventListener('open', () => events.open());
  socket.addEventListener('message', (event: MessageEvent<unknown>) => {
    if (typeof event.data === 'string') {
      events.message(event.data);
    }
  });
  socket.addEventListener('close', (event) => events.close(event.code));
  return {
    send: (text) => socket.send(text),
    close: (code, reason) => socket.close(code, reason),
  };
};

const WINDOW_SIGNALS = ['online', 'offline', 'focus'] as const satisfies readonly Wake[];

/** `navigator.onLine`, the window's online, offline and focus events, and system wake. */
export function browserNetwork(bridge: DesktopApi): NetworkSignals {
  return {
    online: () => navigator.onLine,
    onWake: (listener) => {
      const handlers = WINDOW_SIGNALS.map((type) => {
        const handler = () => listener(type);
        window.addEventListener(type, handler);
        return () => window.removeEventListener(type, handler);
      });
      handlers.push(bridge.app.onResume(() => listener('resume')));
      return () => {
        for (const remove of handlers) {
          remove();
        }
      };
    },
  };
}

export function browserPorts(bridge: DesktopApi): ConnectionPorts {
  return {
    fetch: (url, init) => window.fetch(url, init),
    upload: xhrUpload(() => new XMLHttpRequest()),
    openSocket: openBrowserSocket,
    clock: browserClock,
    random: Math.random,
    signIn: (origin) => bridge.servers.signIn(origin),
    probe: (origin) => bridge.servers.probe(origin),
    network: browserNetwork(bridge),
  };
}
