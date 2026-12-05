// The blur worker's entry point (ADR 0037): it loads MediaPipe's segmenter from the app's
// own files (the WebAssembly, its loader and the model, which Vite emits beside the
// bundle), then turns each camera frame into a blurred one (compose.ts). A frame is
// written out only once blurred; before the segmenter is ready none is, and the first
// error ends the stream and says so. Every second it says what it did, which is also how
// the renderer knows it is alive. Workers do not exist under jsdom: the voice end-to-end
// test runs this.

import { ImageSegmenter } from '@mediapipe/tasks-vision';
import loaderUrl from '@mediapipe/tasks-vision/vision_wasm_module_internal.js?url';
import wasmUrl from '@mediapipe/tasks-vision/vision_wasm_module_internal.wasm?url';

import type { BlurReport, BlurStart } from './blur-messages';
import { Compositor } from './compose';
import modelUrl from './model/selfie_segmenter_landscape.tflite?url';

const BEAT_MS = 1_000;

/** The worker's global scope; the renderer's TypeScript library describes a window. */
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<BlurStart>) => void) | null;
  postMessage(message: BlurReport): void;
  readonly location: { readonly href: string };
  /**
   * How MediaPipe loads its loader in a module worker, where `importScripts` throws: the
   * module build of the loader sets `globalThis.ModuleFactory` when imported.
   */
  import?: (url: string) => Promise<unknown>;
};

scope.import = (url) => import(/* @vite-ignore */ url);

const asset = (url: string) => new URL(url, scope.location.href).href;

function load(): Promise<ImageSegmenter> {
  return ImageSegmenter.createFromOptions(
    { wasmLoaderPath: asset(loaderUrl), wasmBinaryPath: asset(wasmUrl) },
    {
      // The processor, not the graphics card a game is short of (ADR 0037).
      baseOptions: { modelAssetPath: asset(modelUrl), delegate: 'CPU' },
      runningMode: 'VIDEO',
      outputCategoryMask: false,
      outputConfidenceMasks: true,
    },
  );
}

interface Beat {
  frames: number;
  busyMs: number;
}

/** Blurs each frame, counting it in `beat`; `first` runs once the first one is out. */
function blurring(compositor: Compositor, beat: Beat, first: () => void) {
  let ready = false;
  return (frame: VideoFrame, out: TransformStreamDefaultController<VideoFrame>) => {
    const start = performance.now();
    try {
      out.enqueue(compositor.blur(frame));
    } finally {
      frame.close();
    }
    beat.frames += 1;
    beat.busyMs += performance.now() - start;
    if (!ready) {
      ready = true;
      first();
    }
  };
}

/** Blurs every frame of `frames` into `blurred` until either ends or a frame fails. */
async function run({ frames, blurred }: BlurStart): Promise<void> {
  const compositor = new Compositor(await load());
  const beat: Beat = { frames: 0, busyMs: 0 };
  const beating = setInterval(() => {
    scope.postMessage({ type: 'beat', ...beat });
    beat.frames = 0;
    beat.busyMs = 0;
  }, BEAT_MS);
  const transform = blurring(compositor, beat, () => scope.postMessage({ type: 'ready' }));
  try {
    await frames.pipeThrough(new TransformStream({ transform })).pipeTo(blurred);
  } finally {
    clearInterval(beating);
  }
}

scope.onmessage = ({ data }) => {
  run(data).then(
    () => scope.postMessage({ type: 'failed', reason: 'The camera’s frames ended' }),
    (error: unknown) => scope.postMessage({ type: 'failed', reason: String(error) }),
  );
};
