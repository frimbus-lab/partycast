import { afterEach, describe, expect, it, vi } from 'vitest';

import { cropToSquare } from './crop';

/** A decoded picture of `width` × `height`, and a canvas that records what is drawn. */
function stubBrowser(width: number, height: number, context: object | null = {}) {
  const bitmap = { width, height, close: vi.fn() };
  const drawImage = vi.fn();
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(() => Promise.resolve(bitmap)),
  );
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      constructor(
        readonly width: number,
        readonly height: number,
      ) {}
      getContext() {
        return context && Object.assign(context, { drawImage });
      }
      convertToBlob() {
        return Promise.resolve(new Blob([new Uint8Array([7, 7])], { type: 'image/png' }));
      }
    },
  );
  return { bitmap, drawImage };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('cropToSquare', () => {
  it('scales the centre square into a 512-pixel PNG', async () => {
    const { bitmap, drawImage } = stubBrowser(1000, 600);
    expect(await cropToSquare(new Uint8Array([1]), 'image/jpeg')).toEqual(new Uint8Array([7, 7]));
    expect(drawImage).toHaveBeenCalledWith(bitmap, 200, 0, 600, 600, 0, 0, 512, 512);
    expect(bitmap.close).toHaveBeenCalled();
  });

  it('refuses pictures beyond the limits, or without a canvas, and frees the bitmap', async () => {
    for (const [width, height] of [
      [4097, 10],
      [10, 4097],
      [0, 10],
    ] as const) {
      const { bitmap } = stubBrowser(width, height);
      await expect(cropToSquare(new Uint8Array([1]), 'image/png')).rejects.toThrow(RangeError);
      expect(bitmap.close).toHaveBeenCalled();
    }
    stubBrowser(10, 10, null);
    await expect(cropToSquare(new Uint8Array([1]), 'image/png')).rejects.toThrow('No 2D canvas');
  });
});
