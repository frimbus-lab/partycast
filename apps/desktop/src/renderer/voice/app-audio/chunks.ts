// What the AudioWorklet accepts on its port (ADR 0027): the main process's sound chunks
// (`AppAudioChunk`), checked again here, since a page must not trust what reaches its
// audio thread either; anything else is dropped.

import type { AppAudioChunk } from '../../../shared/app-audio';

/** The worklet's processor, as `registerProcessor` names it. */
export const PROCESSOR = 'partycast-app-audio';

/** The most sample bytes one chunk carries: the helper's frame limit (docs/spec/capture.md). */
export const MAX_CHUNK_BYTES = 64 * 1024;

export function isAppAudioChunk(value: unknown): value is AppAudioChunk {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const { position, flags, pcm } = value as Record<string, unknown>;
  return (
    Number.isSafeInteger(position) &&
    (position as number) >= 0 &&
    Number.isInteger(flags) &&
    pcm instanceof Uint8Array &&
    pcm.byteLength % 4 === 0 &&
    pcm.byteLength <= MAX_CHUNK_BYTES
  );
}
