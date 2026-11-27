// Turns a picked picture into the 512-pixel square the profile keeps: the centre square,
// scaled. The browser decodes it here, in the sandboxed renderer, never in the main
// process; a picture whose decoded size is beyond the limits is refused.

import { MAX_SOURCE_SIDE, PICTURE_SIZE } from '../../shared/profile';

/** Crops and scales `bytes` (of media `type`) into a PNG; rejects what does not decode. */
export async function cropToSquare(bytes: Uint8Array, type: string): Promise<Uint8Array> {
  const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type }));
  try {
    const { width, height } = bitmap;
    if (width > MAX_SOURCE_SIDE || height > MAX_SOURCE_SIDE || width === 0 || height === 0) {
      throw new RangeError('The picture is too large');
    }
    const side = Math.min(width, height);
    const canvas = new OffscreenCanvas(PICTURE_SIZE, PICTURE_SIZE);
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('No 2D canvas');
    }
    context.imageSmoothingQuality = 'high';
    const [x, y] = [(width - side) / 2, (height - side) / 2];
    context.drawImage(bitmap, x, y, side, side, 0, 0, PICTURE_SIZE, PICTURE_SIZE);
    const png = await canvas.convertToBlob({ type: 'image/png' });
    return new Uint8Array(await png.arrayBuffer());
  } finally {
    bitmap.close();
  }
}
