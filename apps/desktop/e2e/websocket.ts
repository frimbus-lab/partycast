// Just enough of RFC 6455 for a test server: the upgrade handshake, unmasked text frames
// out, and masked text frames in (small ones: `hello`, `typing`, `status` and `ping`,
// possibly several in one packet).

import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const TEXT = 0x1;
const CLOSE = 0x8;

export interface TestSocket {
  send(text: string): void;
}

/** Completes the upgrade and calls `onText` for each text frame the client sends. */
export function acceptWebSocket(
  request: IncomingMessage,
  socket: Duplex,
  onText: (text: string, peer: TestSocket) => void,
): TestSocket {
  const key = String(request.headers['sec-websocket-key'] ?? '');
  const accept = createHash('sha1').update(`${key}${GUID}`).digest('base64');
  socket.write(
    `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
  );
  const peer: TestSocket = {
    send: (text) => socket.write(frame(TEXT, Buffer.from(text))),
  };
  socket.on('data', (data: Buffer) => {
    for (const message of parseAll(data)) {
      if (message.opcode === TEXT) {
        onText(message.payload.toString('utf8'), peer);
      } else if (message.opcode === CLOSE) {
        socket.end(frame(CLOSE, message.payload));
      }
    }
  });
  socket.on('error', () => socket.destroy());
  return peer;
}

function frame(opcode: number, payload: Buffer): Buffer {
  const header =
    payload.length < 126
      ? Buffer.from([0x80 | opcode, payload.length])
      : Buffer.from([0x80 | opcode, 126, payload.length >> 8, payload.length & 0xff]);
  return Buffer.concat([header, payload]);
}

interface Frame {
  readonly opcode: number;
  readonly payload: Buffer;
  /** Bytes the frame took. */
  readonly size: number;
}

/** Every complete masked client frame in `data`; a packet never splits one. */
function parseAll(data: Buffer): Frame[] {
  const frames: Frame[] = [];
  for (let rest = data, next = parse(rest); next; next = parse(rest)) {
    frames.push(next);
    rest = rest.subarray(next.size);
  }
  return frames;
}

/** The masked client frame at the start of `data`. */
function parse(data: Buffer): Frame | undefined {
  if (data.length < 6) {
    return undefined;
  }
  const opcode = (data[0] ?? 0) & 0x0f;
  let length = (data[1] ?? 0) & 0x7f;
  let offset = 2;
  if (length === 126) {
    length = data.readUInt16BE(2);
    offset = 4;
  }
  const size = offset + 4 + length;
  if (data.length < size) {
    return undefined;
  }
  const mask = data.subarray(offset, offset + 4);
  const payload = Buffer.from(data.subarray(offset + 4, size));
  for (let index = 0; index < payload.length; index += 1) {
    payload[index] = (payload[index] ?? 0) ^ (mask[index % 4] ?? 0);
  }
  return { opcode, payload, size };
}
