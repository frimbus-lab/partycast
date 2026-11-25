// Adapters from the browser's own `fetch`, `WebSocket`, timers and the preload bridge to
// the connection ports. The composition root (App) builds these once.

import type { DesktopApi } from '../../shared/api';
import type { Clock, ConnectionPorts, OpenSocket } from './ports';

export const browserClock: Clock = {
  now: () => Date.now(),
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

export function browserPorts(bridge: DesktopApi): ConnectionPorts {
  return {
    fetch: (url, init) => window.fetch(url, init),
    openSocket: openBrowserSocket,
    clock: browserClock,
    random: Math.random,
    signIn: (origin) => bridge.servers.signIn(origin),
  };
}
