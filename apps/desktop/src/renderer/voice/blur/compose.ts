// One blurred frame (ADR 0037), in the blur worker: the frame scaled to the model's
// 256 × 144 and segmented on the processor, the person's confidence turned into a mask,
// the frame drawn blurred at a quarter of its size and scaled back up, and the person
// drawn over it through the mask, scaled up so its edge is soft. Every frame this returns
// was made from a mask of that same frame; a segmentation that fails throws, so the
// caller sends nothing. OffscreenCanvas and WebCodecs do not exist under jsdom: the voice
// end-to-end test runs this.

import type { ImageSegmenter, ImageSegmenterResult } from '@mediapipe/tasks-vision';

/** The landscape selfie model's input and mask. */
const MODEL_WIDTH = 256;
const MODEL_HEIGHT = 144;
/** The background is blurred at 1/SHRINK of the frame's size, then scaled back up. */
const SHRINK = 4;
const BLUR = 'blur(5px)';

/** A 2D canvas the compositor draws on. */
function canvas(width: number, height: number) {
  const surface = new OffscreenCanvas(width, height);
  const context = surface.getContext('2d');
  if (!context) {
    throw new Error('No 2D canvas in the blur worker');
  }
  return { surface, context };
}

type Canvas = ReturnType<typeof canvas>;

export class Compositor {
  private readonly input = canvas(MODEL_WIDTH, MODEL_HEIGHT);
  private readonly mask = canvas(MODEL_WIDTH, MODEL_HEIGHT);
  private readonly alpha = new ImageData(MODEL_WIDTH, MODEL_HEIGHT);
  private frameCanvases: { small: Canvas; person: Canvas; out: Canvas } | undefined;
  /**
   * MediaPipe wants each timestamp later than the last, in milliseconds that fit 32 bits:
   * the worker's own clock, not the camera's, whose timestamps overflow it.
   */
  private lastTime = 0;

  constructor(private readonly segmenter: ImageSegmenter) {}

  /** `frame` with its background blurred; the caller closes `frame`. */
  blur(frame: VideoFrame): VideoFrame {
    const { small, person, out } = this.canvasesFor(frame.displayWidth, frame.displayHeight);
    this.input.context.drawImage(frame, 0, 0, MODEL_WIDTH, MODEL_HEIGHT);
    this.lastTime = Math.max(this.lastTime + 1, Math.round(performance.now()));
    const result = this.segmenter.segmentForVideo(this.input.surface, this.lastTime);
    try {
      this.drawMask(result);
    } finally {
      result.close();
    }
    const { width, height } = out.surface;
    small.context.drawImage(frame, 0, 0, small.surface.width, small.surface.height);
    out.context.drawImage(small.surface, 0, 0, width, height);
    person.context.globalCompositeOperation = 'copy';
    person.context.drawImage(this.mask.surface, 0, 0, width, height);
    person.context.globalCompositeOperation = 'source-in';
    person.context.drawImage(frame, 0, 0, width, height);
    out.context.drawImage(person.surface, 0, 0);
    return new VideoFrame(out.surface, { timestamp: frame.timestamp });
  }

  /** The person's confidence, 0 to 1, as the mask's alpha. */
  private drawMask(result: ImageSegmenterResult): void {
    const confidence = result.confidenceMasks?.[0]?.getAsFloat32Array();
    if (confidence?.length !== MODEL_WIDTH * MODEL_HEIGHT) {
      throw new Error('The segmenter gave no mask');
    }
    const pixels = this.alpha.data;
    for (let i = 0; i < confidence.length; i += 1) {
      pixels[i * 4 + 3] = (confidence[i] ?? 0) * 255;
    }
    this.mask.context.putImageData(this.alpha, 0, 0);
  }

  /** The canvases for frames of this size, made again when the size changes. */
  private canvasesFor(width: number, height: number) {
    const current = this.frameCanvases;
    if (current?.out.surface.width === width && current.out.surface.height === height) {
      return current;
    }
    const small = canvas(Math.ceil(width / SHRINK), Math.ceil(height / SHRINK));
    small.context.filter = BLUR;
    this.frameCanvases = { small, person: canvas(width, height), out: canvas(width, height) };
    return this.frameCanvases;
  }
}
