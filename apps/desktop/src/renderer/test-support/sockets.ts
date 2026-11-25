// A test double of the `OpenSocket` port: records every socket the client opens, and
// lets the test play the server's side.

import type { ClientFrame, ServerFrame } from '@partycast/protocol';

import type { OpenSocket, Socket, SocketEvents } from '../connection/ports';

export class FakeSocket implements Socket {
  readonly sent: ClientFrame[] = [];
  closedByClient: { code: number; reason: string } | undefined;

  constructor(
    readonly url: string,
    private readonly events: SocketEvents,
  ) {}

  send(text: string): void {
    this.sent.push(JSON.parse(text) as ClientFrame);
  }

  close(code: number, reason: string): void {
    this.closedByClient = { code, reason };
  }

  /** The server accepts the connection. */
  open(): void {
    this.events.open();
  }

  /** The server sends `frame`, or raw text. */
  receive(frame: ServerFrame | Record<string, unknown> | string): void {
    this.events.message(typeof frame === 'string' ? frame : JSON.stringify(frame));
  }

  /** The server (or the network) closes the connection. */
  closeWith(code: number): void {
    this.events.close(code);
  }
}

export class FakeSockets {
  readonly opened: FakeSocket[] = [];

  readonly open: OpenSocket = (url, events) => {
    const socket = new FakeSocket(url, events);
    this.opened.push(socket);
    return socket;
  };

  get last(): FakeSocket {
    const socket = this.opened.at(-1);
    if (!socket) {
      throw new Error('No socket was opened');
    }
    return socket;
  }
}
