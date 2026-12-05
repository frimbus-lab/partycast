// Background blur for the member's camera, behind a port (ADR 0037): `worker-blur.ts`
// runs MediaPipe's segmenter in a worker, and tests pass a fake. Whatever implements it
// keeps one rule: its track carries only frames the segmenter processed, so a raw frame
// of the camera never reaches LiveKit through it.

/** A camera track turned into one that carries only blurred frames. */
export interface BlurredTrack {
  /** The track to publish: every frame on it was segmented and blurred. */
  readonly track: MediaStreamTrack;
  /** Stops the blur and its track; the camera's own track is the caller's to stop. */
  stop(): void;
}

/** What a running blur reports after it started. */
export interface BlurWatch {
  /** It stopped working: an error, a crash, or no sign of life for too long. */
  failed(): void;
  /** It has fallen behind the camera for a while (`true`), or caught up again (`false`). */
  slow(slow: boolean): void;
}

/**
 * Starts blurring `camera`. Resolves once the first blurred frame is out, so nothing is
 * published before blur works; rejects with `BlurUnavailable` when it cannot start.
 */
export type CameraBlur = (camera: MediaStreamTrack, watch: BlurWatch) => Promise<BlurredTrack>;

/** Blur could not start: the segmenter did not load, or was not ready in time. */
export class BlurUnavailable extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'BlurUnavailable';
  }
}

/** With blur on, the camera is captured and published at 640 × 360, 24 frames a second. */
export const BLUR_FRAME_RATE = 24;
export const BLUR_WIDTH = 640;
export const BLUR_HEIGHT = 360;
