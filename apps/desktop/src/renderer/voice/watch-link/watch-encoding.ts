// How the share is encoded a second time for browser guests (voice.md §8: modest by
// default, since the member's computer encodes and uploads the share twice).
//
// The default is 720p at 30 frames a second, at most 3 Mbps: a quarter of the pixels a
// second of the share in voice (1080p at 60, 124 million against 28 million), and 3 Mbps
// against its 8, 12 or 20. Below it is one layer of 360p at 30, at most 600 kbps, for
// guests on weak connections, phones among them: LiveKit forwards one copy to each guest
// and never re-encodes, so without it one guest's weak connection could only stall. That
// layer costs a sixteenth of the share's pixels a second more. Dynacast pauses each layer
// that no guest receives, so the second encode costs nothing while nobody watches, and the
// lower layer nothing while every guest takes the upper one.
//
// "Full quality" sends guests the share's own size, rate and bitrate, with the same layer
// below, for a member whose computer and connection have room for it.
//
// The capture is shared, not opened twice: the watch room publishes a copy of the share's
// track, scaled down on its own, so the share in voice keeps its size, its encoder and its
// bitrate whatever guests get.

import type { SharePreset } from '../../../shared/capture';

/** What the watch room asks of the copy of the capture and of its encoder. */
export interface WatchVideo {
  /** The most the upper layer's picture holds; the shape of the share is kept. */
  readonly width: number;
  readonly height: number;
  readonly frameRate: number;
  /** Bits per second, the upper layer's most. */
  readonly bitrate: number;
}

/** The default upper layer: 720p at 30 frames a second, at most 3 Mbps. */
export const MODEST_VIDEO: WatchVideo = {
  width: 1280,
  height: 720,
  frameRate: 30,
  bitrate: 3_000_000,
};

/** The layer below, for guests on weak connections. */
export const LOWER_LAYER = { width: 640, height: 360, frameRate: 30, bitrate: 600_000 } as const;

/** The video guests get: modest, or the share's own `preset` when `full`. */
export function watchVideo(full: boolean, preset: SharePreset): WatchVideo {
  if (!full) {
    return MODEST_VIDEO;
  }
  const { width, height, frameRate, bitrate } = preset;
  return { width, height, frameRate, bitrate };
}
