// The WebSocket to a pairing relay as the relay client sees it, so tests drive the client
// without opening a socket. The production adapter is Node.js's own `WebSocket` in the
// main process; the renderer's allowlist does not apply to it, and nothing of the
// renderer reaches it.

/** What the socket reports. */
export interface RelaySocketEvents {
  open(): void;
  /** A text message. */
  text(text: string): void;
  /** A binary message, which the relay never sends. */
  binary(): void;
  /** The socket closed, or failed to open; `code` is the close code (1006 when none). */
  closed(code: number): void;
}

export interface RelaySocket {
  send(text: string): void;
  /** Closes the connection normally; idempotent. */
  close(): void;
}

/** Opens a socket to `url`, reporting to `events`. */
export type ConnectRelay = (url: string, events: RelaySocketEvents) => RelaySocket;

/** Node.js's WebSocket client. */
export const connectWebSocket: ConnectRelay = (url, events) => {
  const socket = new WebSocket(url);
  socket.binaryType = 'arraybuffer';
  socket.addEventListener('open', () => events.open());
  socket.addEventListener('message', (event: MessageEvent) => {
    if (typeof event.data === 'string') {
      events.text(event.data);
    } else {
      events.binary();
    }
  });
  socket.addEventListener('close', (event: CloseEvent) => events.closed(event.code));
  return {
    send: (text) => socket.send(text),
    close: () => {
      if (socket.readyState === WebSocket.CONNECTING || socket.readyState === WebSocket.OPEN) {
        socket.close(1000);
      }
    },
  };
};
