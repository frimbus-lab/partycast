// The jitter buffer between the capture helper's clock and the AudioContext's (ADR 0027).
// It runs on the audio thread, inside the AudioWorklet (worklet.ts), and holds stereo
// samples in a fixed ring of one second. Playback starts once `TARGET_FRAMES` (60 ms) are
// buffered, which also bounds how far sound trails the picture.
//
// The two clocks drift apart by a few frames a second: while more than 20 ms above the
// target, each render quantum drops one frame; while more than 20 ms below, it repeats
// one, so latency stays near 60 ms without audible jumps. An empty buffer (the
// application fell silent, or the helper stalled) plays silence and primes again. Gaps
// the helper reports in its positions (docs/spec/capture.md) play as silence while
// playing; a discontinuity, a position going back, or a gap of more than half a second
// starts over. Nothing ever holds more than the ring: the oldest sound gives way.

import {
  APP_AUDIO_SAMPLE_RATE,
  type AppAudioChunk,
  FLAG_DISCONTINUITY,
} from '../../../shared/app-audio';

export const CAPACITY_FRAMES = APP_AUDIO_SAMPLE_RATE;
export const TARGET_FRAMES = (APP_AUDIO_SAMPLE_RATE * 60) / 1000;
/** How far the fill may wander from the target before the clocks are corrected. */
export const DRIFT_FRAMES = (APP_AUDIO_SAMPLE_RATE * 20) / 1000;
/** The longest gap played as silence rather than starting over. */
export const MAX_GAP_FRAMES = APP_AUDIO_SAMPLE_RATE / 2;
/** The most a buffer holds before the oldest sound gives way: 200 ms. */
export const MAX_FILL_FRAMES = (APP_AUDIO_SAMPLE_RATE * 200) / 1000;

/** What the player has done, for the log. */
export interface PlayerStats {
  underruns: number;
  dropped: number;
  repeated: number;
  restarts: number;
}

export class PcmPlayer {
  private readonly left = new Float32Array(CAPACITY_FRAMES);
  private readonly right = new Float32Array(CAPACITY_FRAMES);
  private start = 0;
  private fill = 0;
  private primed = false;
  private expected: number | undefined;
  readonly stats: PlayerStats = { underruns: 0, dropped: 0, repeated: 0, restarts: 0 };

  /** Frames buffered now. */
  get buffered(): number {
    return this.fill;
  }

  get playing(): boolean {
    return this.primed;
  }

  /** Adds a chunk of 16-bit stereo samples at its position on the capture's clock. */
  push({ position, flags, pcm }: AppAudioChunk): void {
    const frames = Math.floor(pcm.byteLength / 4);
    const gap = this.expected === undefined ? 0 : position - this.expected;
    const restart =
      this.expected === undefined ||
      (flags & FLAG_DISCONTINUITY) !== 0 ||
      gap < 0 ||
      gap > MAX_GAP_FRAMES ||
      (gap > 0 && !this.primed);
    if (restart) {
      this.restartAt();
    } else if (gap > 0) {
      this.write(gap, () => 0);
    }
    const view = new DataView(pcm.buffer, pcm.byteOffset, frames * 4);
    this.write(frames, (frame, channel) => view.getInt16(frame * 4 + channel * 2, true) / 32_768);
    this.expected = position + frames;
    if (this.fill > MAX_FILL_FRAMES) {
      this.discard(this.fill - TARGET_FRAMES);
    }
  }

  /** Fills one render quantum of each channel; silence where there is no sound. */
  pull(left: Float32Array, right: Float32Array): void {
    if (!this.primed && this.fill >= TARGET_FRAMES) {
      this.primed = true;
    }
    const wanted = left.length;
    if (!this.primed) {
      this.play(left, right, 0, 0);
      return;
    }
    const take = wanted + this.correction();
    if (this.fill < take) {
      // Run dry: what is left, then silence, until primed again.
      this.stats.underruns += 1;
      this.primed = false;
      this.play(left, right, this.fill, this.fill);
      return;
    }
    // One frame short is held at the end; one over is skipped.
    this.play(left, right, Math.min(take, wanted), take);
    if (take < wanted && wanted > 1) {
      left[wanted - 1] = left[wanted - 2] ?? 0;
      right[wanted - 1] = right[wanted - 2] ?? 0;
    }
  }

  /** +1 frame to skip while too full, -1 to repeat while too empty, else 0. */
  private correction(): number {
    if (this.fill > TARGET_FRAMES + DRIFT_FRAMES) {
      this.stats.dropped += 1;
      return 1;
    }
    if (this.fill < TARGET_FRAMES - DRIFT_FRAMES) {
      this.stats.repeated += 1;
      return -1;
    }
    return 0;
  }

  /** Copies `frames` buffered frames out, silence after them, and consumes `consumed`. */
  private play(left: Float32Array, right: Float32Array, frames: number, consumed: number): void {
    for (let frame = 0; frame < left.length; frame += 1) {
      const at = (this.start + frame) % CAPACITY_FRAMES;
      left[frame] = frame < frames ? (this.left[at] ?? 0) : 0;
      right[frame] = frame < frames ? (this.right[at] ?? 0) : 0;
    }
    this.discard(consumed);
  }

  private restartAt(): void {
    this.stats.restarts += this.expected === undefined ? 0 : 1;
    this.start = 0;
    this.fill = 0;
    this.primed = false;
  }

  /** Appends `frames` frames, each channel's sample from `sample`; the oldest give way. */
  private write(frames: number, sample: (frame: number, channel: 0 | 1) => number): void {
    const overflow = this.fill + frames - CAPACITY_FRAMES;
    if (overflow > 0) {
      this.discard(Math.min(overflow, this.fill));
    }
    const skipped = Math.max(0, frames - CAPACITY_FRAMES);
    for (let frame = skipped; frame < frames; frame += 1) {
      const at = (this.start + this.fill) % CAPACITY_FRAMES;
      this.left[at] = sample(frame, 0);
      this.right[at] = sample(frame, 1);
      this.fill += 1;
    }
  }

  private discard(frames: number): void {
    this.start = (this.start + frames) % CAPACITY_FRAMES;
    this.fill -= frames;
  }
}
