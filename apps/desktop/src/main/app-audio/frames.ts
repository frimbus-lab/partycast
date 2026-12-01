// Reading the capture helper's output (docs/spec/capture.md), which is untrusted: frames
// of an 8-byte header and at most 64 KiB of payload. A header is judged as soon as it is
// whole, so an oversized length fails before its payload arrives, and the reader never
// holds more than one frame's bytes. The helper writes the same frames
// (crates/capture-sidecar/src/frame.rs); both are checked against the shared vectors.

import type { AppAudioFailure } from '../../shared/app-audio';

export const HEADER_LEN = 8;
export const MAX_PAYLOAD = 64 * 1024;
const VERSION = 1;
const AUDIO_PREFIX = 12;
const BLOCK_ALIGN = 4;

/** The helper's failure codes, in order from 1. */
const FAILURE_CODES: readonly AppAudioFailure[] = [
  'unsupported',
  // `badArguments` is the app's own mistake; the person can only try again.
  'crashed',
  'windowNotFound',
  'ownProcess',
  'accessDenied',
  'activationFailed',
  'streamFailed',
  'targetExited',
];

export type HelperFrame =
  | {
      readonly kind: 'hello';
      readonly sampleRate: number;
      readonly channels: number;
      readonly format: number;
      readonly pid: number;
    }
  | {
      readonly kind: 'audio';
      readonly position: number;
      readonly flags: number;
      readonly pcm: Uint8Array;
    }
  | { readonly kind: 'heartbeat' }
  | { readonly kind: 'failure'; readonly failure: AppAudioFailure };

export type FrameErrorCode = 'badMagic' | 'badVersion' | 'badKind' | 'tooLong' | 'badPayload';

export class FrameError extends Error {
  constructor(readonly code: FrameErrorCode) {
    super(`Malformed capture helper output: ${code}`);
    this.name = 'FrameError';
  }
}

/** Reads frames from chunks of the helper's output as they arrive. */
export class FrameReader {
  private pending: Uint8Array = new Uint8Array(0);

  /** The frames `chunk` completes; throws a `FrameError` on the first malformed one. */
  push(chunk: Uint8Array): HelperFrame[] {
    let bytes = this.pending.length === 0 ? chunk : concat(this.pending, chunk);
    const frames: HelperFrame[] = [];
    for (;;) {
      const decoded = decode(bytes);
      if (!decoded) {
        break;
      }
      frames.push(decoded.frame);
      bytes = bytes.subarray(decoded.length);
    }
    // Less than one frame stays: at most a header and its payload.
    this.pending = copy(bytes);
    return frames;
  }

  /** Bytes held for the next frame. */
  get held(): number {
    return this.pending.length;
  }
}

/** One frame from the start of `bytes`, `undefined` while incomplete; throws if malformed. */
export function decode(bytes: Uint8Array): { frame: HelperFrame; length: number } | undefined {
  if (bytes.length >= 2 && (bytes[0] !== 0x50 || bytes[1] !== 0x43)) {
    throw new FrameError('badMagic');
  }
  if (bytes.length < HEADER_LEN) {
    return undefined;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint8(2) !== VERSION) {
    throw new FrameError('badVersion');
  }
  const kind = view.getUint8(3);
  const length = view.getUint32(4, true);
  if (length > MAX_PAYLOAD) {
    throw new FrameError('tooLong');
  }
  if (bytes.length < HEADER_LEN + length) {
    return undefined;
  }
  const payload = bytes.subarray(HEADER_LEN, HEADER_LEN + length);
  return { frame: payloadFrame(kind, payload), length: HEADER_LEN + length };
}

function payloadFrame(kind: number, payload: Uint8Array): HelperFrame {
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  switch (kind) {
    case 1:
      return hello(view);
    case 2:
      return audio(view, payload);
    case 3:
      if (payload.length !== 0) {
        throw new FrameError('badPayload');
      }
      return { kind: 'heartbeat' };
    case 4:
      return failure(view);
    default:
      throw new FrameError('badKind');
  }
}

function hello(view: DataView): HelperFrame {
  if (view.byteLength !== 12) {
    throw new FrameError('badPayload');
  }
  return {
    kind: 'hello',
    sampleRate: view.getUint32(0, true),
    channels: view.getUint16(4, true),
    format: view.getUint16(6, true),
    pid: view.getUint32(8, true),
  };
}

function audio(view: DataView, payload: Uint8Array): HelperFrame {
  const samples = payload.length - AUDIO_PREFIX;
  const position = view.byteLength >= AUDIO_PREFIX ? view.getBigUint64(0, true) : 0n;
  if (samples < 0 || samples % BLOCK_ALIGN !== 0 || position > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new FrameError('badPayload');
  }
  // A copy: the chunk it came in is reused for the next read.
  const pcm = copy(payload.subarray(AUDIO_PREFIX));
  return { kind: 'audio', position: Number(position), flags: view.getUint32(8, true), pcm };
}

function failure(view: DataView): HelperFrame {
  const reason = view.byteLength === 2 ? FAILURE_CODES[view.getUint16(0, true) - 1] : undefined;
  if (!reason) {
    throw new FrameError('badPayload');
  }
  return { kind: 'failure', failure: reason };
}

/** A copy: `slice` on a Node.js `Buffer`, which child output is, only makes a view. */
function copy(bytes: Uint8Array): Uint8Array {
  return new Uint8Array(bytes);
}

function concat(first: Uint8Array, second: Uint8Array): Uint8Array {
  const joined = new Uint8Array(first.length + second.length);
  joined.set(first);
  joined.set(second, first.length);
  return joined;
}
