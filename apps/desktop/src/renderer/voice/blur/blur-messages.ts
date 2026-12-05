// What the renderer and the blur worker (blur-worker.ts) send each other (ADR 0037).

import type { BlurBeat } from './blur-health';

/** The camera's frames to blur, and where the blurred ones go. */
export interface BlurStart {
  readonly type: 'start';
  readonly frames: ReadableStream<VideoFrame>;
  readonly blurred: WritableStream<VideoFrame>;
}

export type BlurReport =
  /** The first blurred frame is out: the blurred track may be published. */
  | { readonly type: 'ready' }
  /** Every second while running: what it did since the last one. */
  | ({ readonly type: 'beat' } & BlurBeat)
  /** It could not start, or stopped: nothing more will come out of it. */
  | { readonly type: 'failed'; readonly reason: string };
