// Background blur in a worker (ADR 0037): Chromium's insertable streams turn the camera
// track into frames, which the blur worker (blur-worker.ts) segments and composites, and
// a generator turns the blurred frames back into the track LiveKit publishes. The main
// thread, where React and LiveKit run, never waits on a segmentation. The generator only
// ever receives frames the worker blurred, so it carries nothing else. Insertable streams
// and workers do not exist under jsdom: the voice end-to-end test runs this, and
// blur-health.ts holds the logic worth unit testing.

import { browserClock } from '../../connection/browser';
import type { Clock } from '../../connection/ports';
import { type BlurredTrack, BlurUnavailable, type BlurWatch, type CameraBlur } from './blur';
import { BlurHealth } from './blur-health';
import type { BlurReport, BlurStart } from './blur-messages';

/** Loading the WebAssembly and the model, and blurring a first frame, takes at most this. */
export const READY_TIMEOUT_MS = 15_000;

/** Chromium's insertable streams, which the DOM library does not describe. */
interface InsertableStreams {
  readonly MediaStreamTrackProcessor?: new (init: {
    track: MediaStreamTrack;
    maxBufferSize?: number;
  }) => { readonly readable: ReadableStream<VideoFrame> };
  readonly MediaStreamTrackGenerator?: new (init: {
    kind: 'video';
  }) => MediaStreamTrack & { readonly writable: WritableStream<VideoFrame> };
}

export const workerBlur: CameraBlur = (camera, watch) => startBlur(camera, watch, browserClock);

/** The camera's frames, and a track to write blurred ones into. */
function streamsOf(camera: MediaStreamTrack) {
  const { MediaStreamTrackProcessor, MediaStreamTrackGenerator } =
    globalThis as unknown as InsertableStreams;
  if (!MediaStreamTrackProcessor || !MediaStreamTrackGenerator) {
    throw new BlurUnavailable('This Chromium has no insertable streams');
  }
  // One frame waits at most: a blur behind drops the older ones, never passes them on.
  const { readable } = new MediaStreamTrackProcessor({ track: camera, maxBufferSize: 1 });
  return { readable, generator: new MediaStreamTrackGenerator({ kind: 'video' }) };
}

async function startBlur(camera: MediaStreamTrack, watch: BlurWatch, clock: Clock) {
  const { readable, generator } = streamsOf(camera);
  const worker = new Worker(new URL('./blur-worker.ts', import.meta.url), {
    type: 'module',
    name: 'blur',
  });
  const health = new BlurHealth(clock, watch);
  const stop = () => {
    health.stop();
    worker.terminate();
    generator.stop();
  };
  const started = whenReady({ worker, clock, health, stop });
  const start: BlurStart = { type: 'start', frames: readable, blurred: generator.writable };
  worker.postMessage(start, [readable, generator.writable]);
  await started;
  const blurred: BlurredTrack = { track: generator, stop };
  return blurred;
}

interface Running {
  readonly worker: Worker;
  readonly clock: Clock;
  readonly health: BlurHealth;
  readonly stop: () => void;
}

/**
 * Resolves on the worker's first blurred frame, and watches it from then on; rejects, and
 * stops everything, when it fails or is not ready in time. A failure later is the health's
 * to report, once.
 */
function whenReady({ worker, clock, health, stop }: Running): Promise<void> {
  return new Promise((resolve, reject) => {
    let ready = false;
    const timer = clock.setTimeout(() => failed('not ready in time'), READY_TIMEOUT_MS);
    const failed = (reason: string) => {
      console.error('Background blur failed', reason);
      clock.clearTimeout(timer);
      if (ready) {
        health.fail();
      } else {
        reject(new BlurUnavailable(`Background blur failed: ${reason}`));
      }
      stop();
    };
    worker.onmessage = ({ data }: MessageEvent<BlurReport>) => {
      if (data.type === 'failed') {
        failed(data.reason);
      } else if (data.type === 'beat') {
        if (ready) {
          health.beat(data);
        }
      } else if (!ready) {
        ready = true;
        clock.clearTimeout(timer);
        health.start();
        resolve();
      }
    };
    worker.onerror = (event) => failed(event.message || 'the worker crashed');
  });
}
